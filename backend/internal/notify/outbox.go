package notify

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
)

// Delivery statuses in the outbox.
const (
	StatusPending   = "pending"   // waiting for its first try
	StatusRetrying  = "retrying"  // failed, will try again at next_attempt_at
	StatusSent      = "sent"      // delivered
	StatusDead      = "dead"      // failed every retry; an admin may resend
	StatusCancelled = "cancelled" // nothing to send any more (channel off, recipient gone, restore)
)

// retryDelays is the wait after each failed try. After the last one fails
// the delivery is dead.
var retryDelays = []time.Duration{time.Minute, 5 * time.Minute, 30 * time.Minute, 2 * time.Hour, 12 * time.Hour}

// retention is how long sent, cancelled and dead deliveries are kept.
const retention = 90 * 24 * time.Hour

// batchSize caps the deliveries one worker run attempts.
const batchSize = 200

type outboxRow struct {
	ID, EventID, EventType, Channel, Kind, Recipient, Locale, Payload, Status string
	Attempts                                                                  int
	SOPID, VersionID                                                          string
}

// auditRecipient is safe for the audit chain, which can never be edited: a
// user ID or channel name, and for the ops address only the word
// "ops_address", never the address itself.
// auditEntity keys an email to a user by the user's ID, like every other
// email in the audit log; anything else is keyed by its channel.
func (r outboxRow) auditEntity() (entityType, entityID string) {
	if r.Kind == KindUser {
		return audit.EntityUser, r.Recipient
	}
	return audit.EntityNotification, r.Channel
}

func (r outboxRow) auditRecipient() string {
	if r.Kind == KindAddress {
		return ReasonOpsAddress
	}
	return r.Recipient
}

// cancelError marks a delivery that should stop rather than retry.
type cancelError struct{ reason string }

func (e cancelError) Error() string { return "cancelled: " + e.reason }

func nowText() string { return time.Now().UTC().Format(time.RFC3339Nano) }

func (s *Service) enqueue(p Plan) error {
	payload, err := json.Marshal(p.Event)
	if err != nil {
		return err
	}
	tx, err := s.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	eventID, now := newID(), nowText()
	for _, d := range p.Deliveries {
		if _, err := tx.Exec(`
			INSERT INTO notification_outbox (
				id, event_id, event_type, channel, recipient_kind, recipient, locale, payload,
				status, attempts, next_attempt_at, sop_id, version_id, created_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
		`, newID(), eventID, p.Event.Type, d.Channel, d.RecipientKind, d.Recipient, d.Locale, string(payload),
			StatusPending, now, p.Event.SOPID, p.Event.VersionID, now); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// RecordHistory writes p's deliveries as finished rows dated at, without
// sending anything. status is StatusSent (delivered at at) or StatusDead
// (failed every retry, the last time at at, with lastError). The public demo's
// seeder uses it so the delivery log and each channel's status have a history
// to show; nothing else should, because the rows claim deliveries that never
// happened.
func (s *Service) RecordHistory(p Plan, status string, at time.Time, lastError string) error {
	attempts, delivered := 1, at.UTC().Format(time.RFC3339Nano)
	switch status {
	case StatusSent:
		lastError = ""
	case StatusDead:
		attempts, delivered = len(retryDelays)+1, ""
	default:
		return fmt.Errorf("history status must be %s or %s, not %q", StatusSent, StatusDead, status)
	}
	if p.Event.OccurredAt.IsZero() {
		p.Event.OccurredAt = at.UTC()
	}
	payload, err := json.Marshal(p.Event)
	if err != nil {
		return err
	}
	tx, err := s.store.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	eventID, when := newID(), at.UTC().Format(time.RFC3339Nano)
	for _, d := range p.Deliveries {
		if _, err := tx.Exec(`
			INSERT INTO notification_outbox (
				id, event_id, event_type, channel, recipient_kind, recipient, locale, payload,
				status, attempts, next_attempt_at, last_error, last_attempt_at, sop_id, version_id,
				created_at, delivered_at
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		`, newID(), eventID, p.Event.Type, d.Channel, d.RecipientKind, d.Recipient, d.Locale, string(payload),
			status, attempts, when, lastError, when, p.Event.SOPID, p.Event.VersionID, when, delivered); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// DeliverDue sends every delivery that is due, records the outcome, and
// prunes old rows. It returns how many were delivered. Only a database
// failure makes it return an error; a failed send is the delivery's
// business.
func (s *Service) DeliverDue(ctx context.Context) (int, error) {
	if s == nil || s.store == nil || s.silent {
		return 0, nil
	}
	s.deliverMu.Lock()
	defer s.deliverMu.Unlock()

	rows, err := s.store.db.QueryContext(ctx, `
		SELECT id, event_id, event_type, channel, recipient_kind, recipient, locale, payload, status, attempts, sop_id, version_id
		FROM notification_outbox
		WHERE status IN (?, ?) AND next_attempt_at <= ?
		ORDER BY created_at LIMIT ?
	`, StatusPending, StatusRetrying, nowText(), batchSize)
	if err != nil {
		return 0, err
	}
	var due []outboxRow
	for rows.Next() {
		var r outboxRow
		if err := rows.Scan(&r.ID, &r.EventID, &r.EventType, &r.Channel, &r.Kind, &r.Recipient, &r.Locale,
			&r.Payload, &r.Status, &r.Attempts, &r.SOPID, &r.VersionID); err != nil {
			rows.Close()
			return 0, err
		}
		due = append(due, r)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}

	people := map[string]Recipient{}
	if len(due) > 0 && s.dir != nil {
		list, err := s.dir.Recipients()
		if err != nil {
			return 0, err
		}
		for _, p := range list {
			people[p.ID] = p
		}
	}

	delivered := 0
	for _, r := range due {
		if ctx.Err() != nil {
			break
		}
		// The server's worker and a CLI command (recover-admin) may drain the
		// same database at once; only the one that claims a row sends it.
		claimed, err := s.claim(ctx, r)
		if err != nil {
			return delivered, err
		}
		if !claimed {
			continue
		}
		sendErr := s.deliver(ctx, r, people)
		if err := s.record(r, sendErr); err != nil {
			return delivered, err
		}
		if sendErr == nil {
			delivered++
		}
	}
	cutoff := time.Now().UTC().Add(-retention).Format(time.RFC3339Nano)
	if _, err := s.store.db.ExecContext(ctx, `
		DELETE FROM notification_outbox WHERE status IN (?, ?, ?) AND created_at < ?
	`, StatusSent, StatusCancelled, StatusDead, cutoff); err != nil {
		return delivered, err
	}
	return delivered, nil
}

// claimLease is how long a claimed row is left alone. A process that dies
// mid-send leaves the row to be tried again once the lease runs out.
const claimLease = 10 * time.Minute

// claim moves a due row's next attempt past the lease, if no one else did
// first, and reports whether this process now owns the try.
func (s *Service) claim(ctx context.Context, r outboxRow) (bool, error) {
	now := time.Now().UTC()
	res, err := s.store.db.ExecContext(ctx, `
		UPDATE notification_outbox SET next_attempt_at = ?
		WHERE id = ? AND status = ? AND attempts = ? AND next_attempt_at <= ?
	`, now.Add(claimLease).Format(time.RFC3339Nano), r.ID, r.Status, r.Attempts, now.Format(time.RFC3339Nano))
	if err != nil {
		return false, err
	}
	n, err := res.RowsAffected()
	return n == 1, err
}

func (s *Service) deliver(ctx context.Context, r outboxRow, people map[string]Recipient) error {
	var ev Event
	if err := json.Unmarshal([]byte(r.Payload), &ev); err != nil {
		return cancelError{"unreadable payload"}
	}
	if r.Channel == ChannelEmail {
		ok, err := s.mailAvailable()
		if err != nil {
			return err
		}
		if !ok {
			return cancelError{ReasonMailOff}
		}
		addr, name := r.Recipient, ""
		if r.Kind == KindUser {
			p, found := people[r.Recipient]
			switch {
			case !found || !p.Active:
				return cancelError{ReasonInactive}
			case p.Email == "":
				return cancelError{ReasonNoEmail}
			}
			if spec, ok := Spec(r.EventType); ok && !spec.EmailMandatory {
				optOuts, err := s.store.emailOptOuts(p.ID)
				if err != nil {
					return err
				}
				if optOuts[r.EventType] {
					return cancelError{ReasonOptedOut}
				}
			}
			addr, name = p.Email, p.DisplayName
		}
		em := RenderEmail(ev, r.Locale, name)
		return s.mailer.Send([]string{addr}, em.Subject, em.Body)
	}
	snd, enabled, err := s.store.sender(r.Channel)
	if errors.Is(err, ErrNotConfigured) {
		return cancelError{ReasonNotConfigured}
	}
	if err != nil {
		return err
	}
	if !enabled {
		return cancelError{ReasonChannelOff}
	}
	cctx, cancel := context.WithTimeout(ctx, defaultHTTPTimeout)
	defer cancel()
	return snd.Send(cctx, Message{
		ID: r.ID, Event: ev, Text: RenderText(ev, r.Locale), Locale: r.Locale, Instance: s.currentInstance(),
	})
}

func shortError(err error) string {
	msg := err.Error()
	if len(msg) > 500 {
		msg = msg[:500] + "…"
	}
	return msg
}

func (s *Service) record(r outboxRow, sendErr error) error {
	now := time.Now().UTC()
	attempts := r.Attempts + 1
	var cancelled cancelError
	switch {
	case sendErr == nil:
		if _, err := s.store.db.Exec(`
			UPDATE notification_outbox SET status = ?, attempts = ?, last_error = '', delivered_at = ?, last_attempt_at = ? WHERE id = ?
		`, StatusSent, attempts, now.Format(time.RFC3339Nano), now.Format(time.RFC3339Nano), r.ID); err != nil {
			return err
		}
		s.auditOK(r)
	case errors.As(sendErr, &cancelled):
		_, err := s.store.db.Exec(`
			UPDATE notification_outbox SET status = ?, last_error = ? WHERE id = ?
		`, StatusCancelled, cancelled.reason, r.ID)
		return err
	case attempts > len(retryDelays):
		log.Printf("notify %s failed for %s, giving up after %d tries: %v", r.Channel, r.EventType, attempts, sendErr)
		if _, err := s.store.db.Exec(`
			UPDATE notification_outbox SET status = ?, attempts = ?, last_error = ?, last_attempt_at = ? WHERE id = ?
		`, StatusDead, attempts, shortError(sendErr), now.Format(time.RFC3339Nano), r.ID); err != nil {
			return err
		}
		s.auditFail(r, sendErr)
	default:
		log.Printf("notify %s failed for %s (try %d), retrying: %v", r.Channel, r.EventType, attempts, sendErr)
		next := now.Add(retryDelays[attempts-1]).Format(time.RFC3339Nano)
		if _, err := s.store.db.Exec(`
			UPDATE notification_outbox SET status = ?, attempts = ?, last_error = ?, next_attempt_at = ?, last_attempt_at = ? WHERE id = ?
		`, StatusRetrying, attempts, shortError(sendErr), next, now.Format(time.RFC3339Nano), r.ID); err != nil {
			return err
		}
	}
	return nil
}

// CancelPending cancels every delivery still waiting, with reason. A backup
// restore calls it so notices from before the backup are not sent again.
func (s *Service) CancelPending(reason string) (int, error) {
	res, err := s.store.db.Exec(`
		UPDATE notification_outbox SET status = ?, last_error = ? WHERE status IN (?, ?)
	`, StatusCancelled, reason, StatusPending, StatusRetrying)
	if err != nil {
		return 0, err
	}
	n, _ := res.RowsAffected()
	return int(n), nil
}

// Resend puts a dead or cancelled delivery back in the queue.
func (s *Service) Resend(id string) error {
	var status string
	err := s.store.db.QueryRow(`SELECT status FROM notification_outbox WHERE id = ?`, id).Scan(&status)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrDeliveryNotFound
	}
	if err != nil {
		return err
	}
	if status != StatusDead && status != StatusCancelled {
		return ErrNotResendable
	}
	if _, err := s.store.db.Exec(`
		UPDATE notification_outbox SET status = ?, attempts = 0, last_error = '', next_attempt_at = ? WHERE id = ?
	`, StatusPending, nowText(), id); err != nil {
		return err
	}
	if s.worker != nil {
		s.worker.RunSoon()
	}
	return nil
}

// DeliveryRecord is one outbox row for the admin activity view.
type DeliveryRecord struct {
	ID            string `json:"id"`
	EventID       string `json:"event_id"`
	EventType     string `json:"event"`
	Channel       string `json:"channel"`
	RecipientKind string `json:"recipient_kind"`
	Recipient     string `json:"recipient"`
	RecipientName string `json:"recipient_name,omitempty"`
	Locale        string `json:"locale"`
	Status        string `json:"status"`
	Attempts      int    `json:"attempts"`
	LastError     string `json:"last_error,omitempty"`
	SOPID         string `json:"sop_id,omitempty"`
	SOPTitle      string `json:"sop_title,omitempty"`
	VersionID     string `json:"version_id,omitempty"`
	Version       int    `json:"version,omitempty"`
	CreatedAt     string `json:"created_at"`
	NextAttemptAt string `json:"next_attempt_at,omitempty"`
	DeliveredAt   string `json:"delivered_at,omitempty"`
}

// ActivityFilter narrows the activity list. Empty fields match everything.
type ActivityFilter struct {
	Status, Channel, Event string
	Limit, Offset          int
}

// Activity lists deliveries, newest first, and the total that match.
func (s *Service) Activity(f ActivityFilter) ([]DeliveryRecord, int, error) {
	var where []string
	var args []any
	for col, v := range map[string]string{"status": f.Status, "channel": f.Channel, "event_type": f.Event} {
		if v != "" {
			where = append(where, col+" = ?")
			args = append(args, v)
		}
	}
	clause := ""
	if len(where) > 0 {
		clause = "WHERE " + strings.Join(where, " AND ")
	}
	var total int
	if err := s.store.db.QueryRow(`SELECT COUNT(*) FROM notification_outbox `+clause, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	if f.Limit <= 0 || f.Limit > 200 {
		f.Limit = 50
	}
	rows, err := s.store.db.Query(`
		SELECT id, event_id, event_type, channel, recipient_kind, recipient, locale, status, attempts,
			last_error, sop_id, version_id, payload, created_at, next_attempt_at, delivered_at
		FROM notification_outbox `+clause+` ORDER BY created_at DESC, id LIMIT ? OFFSET ?
	`, append(args, f.Limit, f.Offset)...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	names := map[string]string{}
	if s.dir != nil {
		if people, err := s.dir.Recipients(); err == nil {
			for _, p := range people {
				names[p.ID] = p.DisplayName
			}
		}
	}
	out := []DeliveryRecord{}
	for rows.Next() {
		var d DeliveryRecord
		var payload string
		if err := rows.Scan(&d.ID, &d.EventID, &d.EventType, &d.Channel, &d.RecipientKind, &d.Recipient, &d.Locale,
			&d.Status, &d.Attempts, &d.LastError, &d.SOPID, &d.VersionID, &payload, &d.CreatedAt,
			&d.NextAttemptAt, &d.DeliveredAt); err != nil {
			return nil, 0, err
		}
		if d.Status != StatusRetrying && d.Status != StatusPending {
			d.NextAttemptAt = ""
		}
		if d.RecipientKind == KindUser {
			d.RecipientName = names[d.Recipient]
		}
		var ev Event
		if json.Unmarshal([]byte(payload), &ev) == nil {
			d.SOPTitle, d.Version = ev.SOPTitle, ev.Version
		}
		out = append(out, d)
	}
	return out, total, rows.Err()
}

func (s *SettingsStore) channelStatus(channel string) (ChannelStatus, error) {
	var st ChannelStatus
	if err := s.db.QueryRow(`
		SELECT COALESCE(MAX(delivered_at), '') FROM notification_outbox WHERE channel = ? AND status = ?
	`, channel, StatusSent).Scan(&st.LastSuccessAt); err != nil {
		return st, fmt.Errorf("channel status: %w", err)
	}
	err := s.db.QueryRow(`
		SELECT last_attempt_at, last_error FROM notification_outbox
		WHERE channel = ? AND status IN (?, ?) AND last_error != ''
		ORDER BY last_attempt_at DESC LIMIT 1
	`, channel, StatusRetrying, StatusDead).Scan(&st.LastFailureAt, &st.LastError)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return st, fmt.Errorf("channel status: %w", err)
	}
	if err := s.db.QueryRow(`
		SELECT COUNT(*) FROM notification_outbox WHERE channel = ? AND status IN (?, ?)
	`, channel, StatusPending, StatusRetrying).Scan(&st.Pending); err != nil {
		return st, fmt.Errorf("channel status: %w", err)
	}
	return st, nil
}
