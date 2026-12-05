package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
)

func (s *Server) handleAdminGetIntegrations(w http.ResponseWriter, r *http.Request) {
	if s.integrationSettings == nil {
		http.Error(w, "integrations unavailable", http.StatusInternalServerError)
		return
	}
	out, err := s.integrationSettings.GetPublic()
	if err != nil {
		http.Error(w, "failed to load integration settings", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(out)
}

// Which events each channel receives is set under Settings → Notifications
// (handle_notifications.go); these endpoints only hold credentials.

func (s *Server) handleAdminPutSlackIntegration(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled    bool   `json:"enabled"`
		WebhookURL string `json:"webhook_url"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	err := s.integrationSettings.SaveSlack(notify.SaveSlackInput{
		Enabled:    req.Enabled,
		WebhookURL: strings.TrimSpace(req.WebhookURL),
	})
	if err != nil {
		writeIntegrationSaveError(w, err)
		return
	}
	actorID := GetUserID(r.Context())
	s.writeAudit(audit.EventIntegrationSettingsUpdated, audit.EntityIntegration, notify.ChannelSlack, &actorID, map[string]any{
		"channel": notify.ChannelSlack,
		"enabled": req.Enabled,
	})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminPutGotifyIntegration(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled             bool   `json:"enabled"`
		URL                 string `json:"url"`
		Token               string `json:"token"`
		AllowPrivateNetwork *bool  `json:"allow_private_network"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	err := s.integrationSettings.SaveGotify(notify.SaveGotifyInput{
		Enabled:             req.Enabled,
		URL:                 strings.TrimSpace(req.URL),
		Token:               req.Token,
		AllowPrivateNetwork: req.AllowPrivateNetwork,
	})
	if err != nil {
		writeIntegrationSaveError(w, err)
		return
	}
	actorID := GetUserID(r.Context())
	s.writeAudit(audit.EventIntegrationSettingsUpdated, audit.EntityIntegration, notify.ChannelGotify, &actorID, map[string]any{
		"channel":               notify.ChannelGotify,
		"enabled":               req.Enabled,
		"allow_private_network": req.AllowPrivateNetwork,
	})
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleAdminPutWebhookIntegration(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Enabled             bool   `json:"enabled"`
		URL                 string `json:"url"`
		BearerToken         string `json:"bearer_token"`
		AllowPrivateNetwork *bool  `json:"allow_private_network"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	newSecret, err := s.integrationSettings.SaveWebhook(notify.SaveWebhookInput{
		Enabled:             req.Enabled,
		URL:                 strings.TrimSpace(req.URL),
		BearerToken:         req.BearerToken,
		AllowPrivateNetwork: req.AllowPrivateNetwork,
	})
	if err != nil {
		writeIntegrationSaveError(w, err)
		return
	}
	actorID := GetUserID(r.Context())
	s.writeAudit(audit.EventIntegrationSettingsUpdated, audit.EntityIntegration, notify.ChannelWebhook, &actorID, map[string]any{
		"channel":               notify.ChannelWebhook,
		"enabled":               req.Enabled,
		"allow_private_network": req.AllowPrivateNetwork,
	})
	if newSecret == "" {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	// The first save made the webhook's signing secret: show it this once.
	s.writeAudit(audit.EventWebhookSigningSecretRotated, audit.EntityIntegration, notify.ChannelWebhook, &actorID, map[string]any{
		"channel": notify.ChannelWebhook, "created_on_save": true,
	})
	writeJSON(w, http.StatusOK, map[string]string{"signing_secret": newSecret})
}

// handleAdminRotateWebhookSigningSecret makes a new Standard Webhooks
// signing secret and returns it once. The old one keeps signing for 24 hours.
func (s *Server) handleAdminRotateWebhookSigningSecret(w http.ResponseWriter, r *http.Request) {
	secret, err := s.integrationSettings.RotateWebhookSigningSecret()
	if err != nil {
		writeIntegrationSaveError(w, err)
		return
	}
	actorID := GetUserID(r.Context())
	s.writeAudit(audit.EventWebhookSigningSecretRotated, audit.EntityIntegration, notify.ChannelWebhook, &actorID, map[string]any{
		"channel": notify.ChannelWebhook,
	})
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"secret": secret})
}

// handleAdminPostIntegrationTest pings one channel. Settings →
// Notifications' "send to me" does the same with a real event.
func (s *Server) handleAdminPostIntegrationTest(w http.ResponseWriter, r *http.Request) {
	channel := strings.TrimSpace(r.PathValue("channel"))
	switch channel {
	case notify.ChannelSlack, notify.ChannelGotify, notify.ChannelWebhook:
	default:
		http.Error(w, "unknown channel", http.StatusBadRequest)
		return
	}
	if s.notifyService == nil {
		http.Error(w, "integrations unavailable", http.StatusInternalServerError)
		return
	}
	if err := s.notifyService.SendTest(r.Context(), channel, s.orgLocale()); err != nil {
		writeNotifySendError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]bool{"ok": true})
}

// writeNotifySendError answers a failed direct send. A failure at the
// destination is 502; its text carries no secrets (see notify/post.go).
func writeNotifySendError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, notify.ErrKeyMissing),
		errors.Is(err, notify.ErrNotConfigured),
		errors.Is(err, notify.ErrMailOff),
		errors.Is(err, notify.ErrSilenced):
		http.Error(w, err.Error(), http.StatusPreconditionFailed)
	case errors.Is(err, notify.ErrNoAddress), errors.Is(err, notify.ErrInvalidChannel), errors.Is(err, notify.ErrInvalidEvent):
		http.Error(w, err.Error(), http.StatusBadRequest)
	default:
		http.Error(w, "failed to send test notification: "+err.Error(), http.StatusBadGateway)
	}
}

func writeIntegrationSaveError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, notify.ErrKeyMissing):
		http.Error(w, err.Error(), http.StatusPreconditionFailed)
	case errors.Is(err, notify.ErrSlackWebhookRequired),
		errors.Is(err, notify.ErrGotifyTokenRequired),
		errors.Is(err, notify.ErrWebhookURLRequired),
		errors.Is(err, notify.ErrNotConfigured):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, notify.ErrInvalidURL):
		writeKindText(w, err, err.Error())
	default:
		http.Error(w, "failed to save integration settings", http.StatusInternalServerError)
	}
}
