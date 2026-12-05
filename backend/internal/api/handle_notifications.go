package api

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/i18n"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/sop"
)

// Settings → Notifications: which events go to which channel and who gets
// them, a preview of what would be sent, and the delivery log.

func (s *Server) handleAdminGetNotifications(w http.ResponseWriter, r *http.Request) {
	m, err := s.notifyService.Matrix()
	if err != nil {
		http.Error(w, "failed to load notification settings", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) handleAdminPutNotifications(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Routes   notify.Routes `json:"routes"`
		OpsEmail *string       `json:"ops_email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	store := s.notifyService.Store()
	if req.OpsEmail != nil {
		if err := store.SetOpsEmail(*req.OpsEmail); err != nil {
			writeNotifyError(w, err, "failed to save the ops address")
			return
		}
	}
	if err := store.SetRoutes(req.Routes); err != nil {
		writeNotifyError(w, err, "failed to save notification routes")
		return
	}
	actorID := GetUserID(r.Context())
	payload := map[string]any{"routes": req.Routes}
	if req.OpsEmail != nil {
		payload["ops_email_set"] = strings.TrimSpace(*req.OpsEmail) != ""
	}
	s.writeAudit(audit.EventNotificationRoutesUpdated, audit.EntityNotification, "routes", &actorID, payload)
	w.WriteHeader(http.StatusNoContent)
}

var errVersionNotFound = errkind.New(errkind.NotFound, "SOP version not found")

type previewRequest struct {
	Event     string `json:"event"`
	VersionID string `json:"version_id"`
	Channel   string `json:"channel"`
}

func (s *Server) previewEvent(req previewRequest) (notify.Event, error) {
	return PreviewEvent(s.sopService, s.authService, s.Config.Origin, s.orgLocale(), req.Event, req.VersionID)
}

// PreviewEvent builds a realistic event for a preview: a real version for
// lifecycle events, sample details in locale for the others. No one is the
// actor, so nobody is left out for having done it.
func PreviewEvent(sops *sop.Service, users *auth.Service, origin, locale, eventType, versionID string) (notify.Event, error) {
	spec, ok := notify.Spec(eventType)
	if !ok || eventType == notify.EventTest {
		return notify.Event{}, notify.ErrInvalidEvent
	}
	if spec.Group == notify.GroupLifecycle {
		if strings.TrimSpace(versionID) == "" {
			return notify.Event{}, notify.ErrVersionRequired
		}
		reason := ""
		if eventType == notify.EventSOPRejected {
			reason = i18n.T(locale, "notify.preview.sample_reason", nil)
		}
		ev, err := LifecycleEvent(sops, users, origin, eventType, versionID, "", reason)
		if errors.Is(err, sql.ErrNoRows) || errors.Is(err, errkind.NotFound) {
			return ev, errVersionNotFound
		}
		return ev, err
	}
	ev := notify.Event{Type: eventType, Detail: i18n.T(locale, "notify.preview.sample_detail", nil)}
	switch eventType {
	case notify.EventIntegrityCheckFailed:
		ev.Detail = ""
		ev.Params = map[string]string{"versions": "1", "assets": "0", "audit": "0", "anchors": "0"}
	case notify.EventBreakGlassUsed:
		ev.Detail = ""
		ev.Params = map[string]string{"email": "admin@lab.example", "hostname": "lab-server"}
	case notify.EventBackupRestored:
		ev.Detail = ""
		ev.Params = map[string]string{"archive_tip": "120", "old_tip": "135"}
	}
	return ev, nil
}

func (s *Server) handleAdminPreviewNotification(w http.ResponseWriter, r *http.Request) {
	var req previewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	ev, err := s.previewEvent(req)
	if err != nil {
		writeNotifyError(w, err, "failed to build the preview")
		return
	}
	p, err := s.notifyService.Preview(ev)
	if err != nil {
		writeNotifyError(w, err, "failed to build the preview")
		return
	}
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) handleAdminSendPreviewNotification(w http.ResponseWriter, r *http.Request) {
	var req previewRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	ev, err := s.previewEvent(req)
	if err != nil {
		writeNotifyError(w, err, "failed to build the preview")
		return
	}
	me, err := s.authService.GetUserByID(GetUserID(r.Context()))
	if err != nil || me == nil {
		http.Error(w, "failed to load your account", http.StatusInternalServerError)
		return
	}
	if err := s.notifyService.SendPreview(r.Context(), ev, req.Channel, recipientFromUser(*me)); err != nil {
		writeNotifySendError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleAdminListDeliveries(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	f := notify.ActivityFilter{
		Status:  q.Get("status"),
		Channel: q.Get("channel"),
		Event:   q.Get("event"),
	}
	f.Limit, _ = strconv.Atoi(q.Get("limit"))
	f.Offset, _ = strconv.Atoi(q.Get("offset"))
	if f.Offset < 0 {
		f.Offset = 0
	}
	list, total, err := s.notifyService.Activity(f)
	if err != nil {
		http.Error(w, "failed to load deliveries", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deliveries": list, "total": total})
}

func (s *Server) handleAdminResendDelivery(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("deliveryID")
	if err := s.notifyService.Resend(id); err != nil {
		writeNotifyError(w, err, "failed to resend")
		return
	}
	actorID := GetUserID(r.Context())
	s.writeAudit(audit.EventNotificationResent, audit.EntityNotification, id, &actorID, map[string]any{"delivery_id": id})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminNotificationOptOuts(w http.ResponseWriter, r *http.Request) {
	out, err := s.notifyService.Store().AllOptOuts()
	if err != nil {
		http.Error(w, "failed to load opt-outs", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) currentRecipient(r *http.Request) (notify.Recipient, bool) {
	u, err := s.authService.GetUserByID(GetUserID(r.Context()))
	if err != nil || u == nil {
		return notify.Recipient{}, false
	}
	return recipientFromUser(*u), true
}

func (s *Server) handleGetMyNotificationPreferences(w http.ResponseWriter, r *http.Request) {
	me, ok := s.currentRecipient(r)
	if !ok {
		http.Error(w, "failed to load your account", http.StatusInternalServerError)
		return
	}
	prefs, err := s.notifyService.EmailPreferences(me)
	if err != nil {
		http.Error(w, "failed to load notification preferences", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"preferences": prefs})
}

func (s *Server) handlePutMyNotificationPreference(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Event   string `json:"event"`
		Enabled bool   `json:"enabled"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	me, ok := s.currentRecipient(r)
	if !ok {
		http.Error(w, "failed to load your account", http.StatusInternalServerError)
		return
	}
	if err := s.notifyService.SetEmailPreference(me, req.Event, req.Enabled); err != nil {
		writeNotifyError(w, err, "failed to save the preference")
		return
	}
	s.writeAudit(audit.EventNotificationPreferencesUpdated, audit.EntityUser, me.ID, &me.ID, map[string]any{
		"event": req.Event, "enabled": req.Enabled,
	})
	w.WriteHeader(http.StatusNoContent)
}

// writeNotifyError answers an error that carries a kind with its status and
// message; anything else is a 500 with fallback.
func writeNotifyError(w http.ResponseWriter, err error, fallback string) {
	if _, ok := kindStatus(err); ok {
		writeKindText(w, err, err.Error())
		return
	}
	if errors.Is(err, notify.ErrInvalidEvent) {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	http.Error(w, fallback, http.StatusInternalServerError)
}
