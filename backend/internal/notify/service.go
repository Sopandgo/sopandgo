package notify

import (
	"context"
	"log"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/schedule"
)

// ErrMailOff is returned when an email is asked for while no email
// transport is switched on.
var ErrMailOff = errkind.New(errkind.Conflict, "no email transport is switched on")

// Service routes events (Plan), queues them (Emit) and delivers them from
// the outbox (DeliverDue, run by the worker).
type Service struct {
	store   *SettingsStore
	auditor Auditor
	// silent drops every notification (demo mode): Emit queues nothing, the
	// worker sends nothing and SendPreview refuses. Plan, Preview and Matrix
	// still answer from the stored settings, so a demo shows what a lab would
	// get. Set before serving.
	silent bool

	dir      Directory
	mailer   Mailer
	instance func() Instance

	worker    *schedule.Scheduled[int]
	deliverMu sync.Mutex
}

// NewService creates the notification service.
func NewService(store *SettingsStore, auditor Auditor) *Service {
	return &Service{store: store, auditor: auditor}
}

// Silence makes Emit, SendTest and SendPreview send nothing, whatever the
// stored settings say. A public demo calls it before serving.
func (s *Service) Silence() { s.silent = true }

// SetDirectory sets where email recipients come from.
func (s *Service) SetDirectory(d Directory) { s.dir = d }

// SetMailer sets how email is sent. Without one, email is never sent.
func (s *Service) SetMailer(m Mailer) { s.mailer = m }

// SetInstance sets how this instance names itself in webhook payloads.
func (s *Service) SetInstance(f func() Instance) { s.instance = f }

// Store returns the settings store.
func (s *Service) Store() *SettingsStore { return s.store }

func (s *Service) currentInstance() Instance {
	if s.instance == nil {
		return Instance{}
	}
	return s.instance()
}

func newID() string { return uuid.NewString() }

// Emit routes ev and queues its deliveries, then wakes the worker. It
// returns at once: delivery happens in the background, and a failure is
// logged and audited but never undoes what caused the event.
func (s *Service) Emit(ctx context.Context, ev Event) {
	if s == nil || s.store == nil || s.silent {
		return
	}
	if ev.OccurredAt.IsZero() {
		ev.OccurredAt = time.Now().UTC()
	}
	plan, err := s.Plan(ev)
	if err != nil {
		log.Printf("notify: plan %s: %v", ev.Type, err)
		s.auditFail(outboxRow{Channel: "outbox", EventType: ev.Type, SOPID: ev.SOPID}, err)
		return
	}
	if len(plan.Deliveries) == 0 {
		return
	}
	if err := s.enqueue(plan); err != nil {
		log.Printf("notify: enqueue %s: %v", ev.Type, err)
		s.auditFail(outboxRow{Channel: "outbox", EventType: ev.Type, SOPID: ev.SOPID}, err)
		return
	}
	if s.worker != nil {
		s.worker.RunSoon()
	}
}

// Start runs the delivery worker until ctx is done, checking the outbox
// every interval and right after each Emit.
func (s *Service) Start(ctx context.Context, interval time.Duration) {
	s.worker = schedule.New(schedule.Job[int]{
		Name:            "notification delivery",
		Run:             s.DeliverDue,
		FailureEvent:    audit.EventNotificationWorkerFailed,
		FailureEntityID: "notifications",
	}, s.auditor)
	s.worker.Configure(true, interval)
	go s.worker.Start(ctx)
	s.worker.RunSoon()
}

// Render is one rendered message in a preview.
type Render struct {
	Channel string `json:"channel"`
	Locale  string `json:"locale"`
	// Email is set for the email channel; Payload is the exact JSON body
	// Slack, Gotify or the webhook receives.
	Email   *Email `json:"email,omitempty"`
	Payload any    `json:"payload,omitempty"`
}

// Preview is a plan plus what each channel would receive, in each
// language involved. Nothing is sent.
type Preview struct {
	Plan
	Renders []Render `json:"renders"`
}

// Preview routes ev and renders every message it would send.
func (s *Service) Preview(ev Event) (Preview, error) {
	if ev.OccurredAt.IsZero() {
		ev.OccurredAt = time.Now().UTC()
	}
	plan, err := s.Plan(ev)
	if err != nil {
		return Preview{}, err
	}
	out := Preview{Plan: plan, Renders: []Render{}}
	seen := map[string]bool{}
	for _, d := range plan.Deliveries {
		key := d.Channel + "|" + d.Locale
		if seen[key] {
			continue
		}
		seen[key] = true
		out.Renders = append(out.Renders, s.render(ev, d.Channel, d.Locale, d.RecipientName, "preview"))
	}
	return out, nil
}

func (s *Service) render(ev Event, channel, locale, name, id string) Render {
	r := Render{Channel: channel, Locale: locale}
	m := Message{ID: id, Event: ev, Text: RenderText(ev, locale), Locale: locale, Instance: s.currentInstance()}
	switch channel {
	case ChannelEmail:
		em := RenderEmail(ev, locale, name)
		r.Email = &em
	case ChannelSlack:
		r.Payload = SlackPayload(m)
	case ChannelGotify:
		r.Payload = GotifyPayload(m)
	case ChannelWebhook:
		r.Payload = WebhookPayload(m)
	}
	return r
}

// SendPreview sends ev once, now, through one channel: by email to me only,
// or to the Slack, Gotify or webhook destination (even if that channel is
// switched off, so an admin can try it first). It bypasses routes and
// the outbox.
func (s *Service) SendPreview(ctx context.Context, ev Event, channel string, me Recipient) error {
	if s != nil && s.silent {
		return ErrSilenced
	}
	if s == nil || s.store == nil {
		return ErrNotConfigured
	}
	if ev.OccurredAt.IsZero() {
		ev.OccurredAt = time.Now().UTC()
	}
	row := outboxRow{ID: newID(), Channel: channel, EventType: ev.Type, SOPID: ev.SOPID}
	var err error
	switch channel {
	case ChannelEmail:
		row.Kind, row.Recipient = KindUser, me.ID
		err = s.sendEmailNow(ev, me)
	case ChannelSlack, ChannelGotify, ChannelWebhook:
		row.Kind, row.Recipient = KindChannel, channel
		var snd channelSender
		if snd, _, err = s.store.sender(channel); err == nil {
			locale := s.orgLocale()
			cctx, cancel := context.WithTimeout(ctx, defaultHTTPTimeout)
			defer cancel()
			err = snd.Send(cctx, Message{ID: row.ID, Event: ev, Text: RenderText(ev, locale), Locale: locale, Instance: s.currentInstance()})
		}
	default:
		return ErrInvalidChannel
	}
	if err != nil {
		s.auditFail(row, err)
		return err
	}
	s.auditOK(row)
	return nil
}

func (s *Service) sendEmailNow(ev Event, me Recipient) error {
	ok, err := s.mailAvailable()
	if err != nil {
		return err
	}
	if !ok {
		return ErrMailOff
	}
	if me.Email == "" {
		return ErrNoAddress
	}
	locale := me.Locale
	if locale == "" {
		locale = s.orgLocale()
	}
	em := RenderEmail(ev, locale, me.DisplayName)
	return s.mailer.Send([]string{me.Email}, em.Subject, em.Body)
}

// SendTest sends a test ping to one of Slack, Gotify or the webhook using
// its stored credentials, even if it is switched off.
func (s *Service) SendTest(ctx context.Context, channel, locale string) error {
	return s.SendPreview(ctx, Event{Type: EventTest, Params: map[string]string{"channel": channel}}, channel, Recipient{Locale: locale})
}

func (s *Service) auditOK(r outboxRow) {
	if s.auditor == nil {
		return
	}
	entityType, entityID := r.auditEntity()
	if err := s.auditor.Log(nil, audit.EventNotificationSent, entityType, entityID, nil, map[string]any{
		"channel":     r.Channel,
		"event":       r.EventType,
		"sop_id":      r.SOPID,
		"delivery_id": r.ID,
		"recipient":   r.auditRecipient(),
	}); err != nil {
		log.Printf("audit write failed for sent %s notification: %v", r.Channel, err)
	}
}

func (s *Service) auditFail(r outboxRow, err error) {
	if s.auditor == nil {
		return
	}
	entityType, entityID := r.auditEntity()
	if auditErr := s.auditor.Log(nil, audit.EventNotificationFailed, entityType, entityID, nil, map[string]any{
		"channel":     r.Channel,
		"event":       r.EventType,
		"sop_id":      r.SOPID,
		"delivery_id": r.ID,
		"recipient":   r.auditRecipient(),
		"error":       err.Error(),
	}); auditErr != nil {
		log.Printf("audit write failed for failed %s notification: %v", r.Channel, auditErr)
	}
}
