package notify

import (
	"database/sql"
	"errors"
	"fmt"
	netmail "net/mail"
	"net/url"
	"strings"
	"time"
	"unicode"

	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/secrets"
)

// SettingsStore persists channel credentials (integration_settings, one
// row), routes, the ops address and users' email opt-outs.
type SettingsStore struct {
	db  *sql.DB
	key []byte // 32 bytes from env; may be nil
}

// NewSettingsStore creates a store. key may be nil if env key is not set.
func NewSettingsStore(db *sql.DB, key []byte) *SettingsStore {
	return &SettingsStore{db: db, key: key}
}

// KeyConfigured reports whether a 32-byte encryption key is available.
func (s *SettingsStore) KeyConfigured() bool {
	return len(s.key) == 32
}

// ChannelStatus is what the outbox says about a channel's recent deliveries.
type ChannelStatus struct {
	LastSuccessAt string `json:"last_success_at,omitempty"`
	LastFailureAt string `json:"last_failure_at,omitempty"`
	// LastError is the latest failure's error, secrets already removed.
	LastError string `json:"last_error,omitempty"`
	// Pending counts deliveries waiting for their first try or a retry.
	Pending int `json:"pending"`
}

// PublicChannelSettings is safe to return to clients (no secrets).
type PublicChannelSettings struct {
	Enabled          bool   `json:"enabled"`
	Configured       bool   `json:"configured"`
	SecretConfigured bool   `json:"secret_configured"`
	URL              string `json:"url,omitempty"` // Gotify/webhook URL (not secret)
	// AllowPrivateNetwork lets Gotify or the webhook reach loopback, LAN and
	// link-local addresses.
	AllowPrivateNetwork bool `json:"allow_private_network"`
	// SigningSecretConfigured: the webhook signs requests (Standard Webhooks).
	SigningSecretConfigured bool          `json:"signing_secret_configured,omitempty"`
	Status                  ChannelStatus `json:"status"`
}

// PublicSettings is the admin UI DTO for all channels.
type PublicSettings struct {
	EncryptionKeySet bool                  `json:"encryption_key_set"`
	Slack            PublicChannelSettings `json:"slack"`
	Gotify           PublicChannelSettings `json:"gotify"`
	Webhook          PublicChannelSettings `json:"webhook"`
}

type rowData struct {
	slackEnabled        int
	slackURLEnc         []byte
	gotifyEnabled       int
	gotifyURL           string
	gotifyTokenEnc      []byte
	gotifyAllowPrivate  int
	webhookEnabled      int
	webhookURL          string
	webhookBearerEnc    []byte
	webhookAllowPrivate int
	signingEnc          []byte
	signingPrevEnc      []byte
	signingPrevUntil    string
}

func (s *SettingsStore) loadRow() (*rowData, error) {
	row := s.db.QueryRow(`
		SELECT
			slack_enabled, slack_webhook_url_enc,
			gotify_enabled, gotify_url, gotify_token_enc, gotify_allow_private,
			webhook_enabled, webhook_url, webhook_bearer_enc, webhook_allow_private,
			webhook_signing_secret_enc, webhook_signing_prev_enc, webhook_signing_prev_until
		FROM integration_settings WHERE id = 1
	`)
	var d rowData
	err := row.Scan(
		&d.slackEnabled, &d.slackURLEnc,
		&d.gotifyEnabled, &d.gotifyURL, &d.gotifyTokenEnc, &d.gotifyAllowPrivate,
		&d.webhookEnabled, &d.webhookURL, &d.webhookBearerEnc, &d.webhookAllowPrivate,
		&d.signingEnc, &d.signingPrevEnc, &d.signingPrevUntil,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &d, nil
}

// GetPublic returns current settings and delivery status for the admin UI.
func (s *SettingsStore) GetPublic() (*PublicSettings, error) {
	out := &PublicSettings{
		EncryptionKeySet: s.KeyConfigured(),
		Gotify:           PublicChannelSettings{AllowPrivateNetwork: true},
	}
	d, err := s.loadRow()
	if err != nil {
		return nil, err
	}
	if d != nil {
		out.Slack.Enabled = d.slackEnabled != 0
		out.Slack.SecretConfigured = len(d.slackURLEnc) > 0
		out.Slack.Configured = out.Slack.SecretConfigured

		out.Gotify.Enabled = d.gotifyEnabled != 0
		out.Gotify.URL = d.gotifyURL
		out.Gotify.SecretConfigured = len(d.gotifyTokenEnc) > 0
		out.Gotify.Configured = d.gotifyURL != "" && out.Gotify.SecretConfigured
		out.Gotify.AllowPrivateNetwork = d.gotifyAllowPrivate != 0

		out.Webhook.Enabled = d.webhookEnabled != 0
		out.Webhook.URL = d.webhookURL
		out.Webhook.SecretConfigured = len(d.webhookBearerEnc) > 0
		out.Webhook.Configured = d.webhookURL != ""
		out.Webhook.AllowPrivateNetwork = d.webhookAllowPrivate != 0
		out.Webhook.SigningSecretConfigured = len(d.signingEnc) > 0
	}
	for channel, dst := range map[string]*PublicChannelSettings{
		ChannelSlack: &out.Slack, ChannelGotify: &out.Gotify, ChannelWebhook: &out.Webhook,
	} {
		st, err := s.channelStatus(channel)
		if err != nil {
			return nil, err
		}
		dst.Status = st
	}
	return out, nil
}

// SaveSlackInput updates Slack Incoming Webhook settings.
type SaveSlackInput struct {
	Enabled    bool
	WebhookURL string // empty on update keeps existing ciphertext
}

// SaveGotifyInput updates Gotify settings.
type SaveGotifyInput struct {
	Enabled bool
	URL     string
	Token   string // empty on update keeps existing ciphertext
	// AllowPrivateNetwork nil keeps the stored choice.
	AllowPrivateNetwork *bool
}

// SaveWebhookInput updates generic HTTP webhook settings.
type SaveWebhookInput struct {
	Enabled     bool
	URL         string
	BearerToken string // empty on update keeps existing; "-" clears
	// AllowPrivateNetwork nil keeps the stored choice.
	AllowPrivateNetwork *bool
}

func (s *SettingsStore) ensureRow() error {
	d, err := s.loadRow()
	if err != nil || d != nil {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339)
	_, err = s.db.Exec(`
		INSERT INTO integration_settings (
			id, slack_enabled, gotify_enabled, gotify_url, webhook_enabled, webhook_url, updated_at
		) VALUES (1, 0, 0, '', 0, '', ?)
	`, now)
	return err
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

func pickBool(in *bool, stored int) int {
	if in == nil {
		return stored
	}
	return boolInt(*in)
}

// SaveSlack upserts Slack settings. Requires encryption key when setting a new webhook URL.
func (s *SettingsStore) SaveSlack(in SaveSlackInput) error {
	if err := s.ensureRow(); err != nil {
		return err
	}
	d, err := s.loadRow()
	if err != nil {
		return err
	}
	urlEnc := d.slackURLEnc
	webhookURL := strings.TrimSpace(in.WebhookURL)
	if webhookURL != "" {
		if !s.KeyConfigured() {
			return ErrKeyMissing
		}
		if err := validateHTTPSURL(webhookURL); err != nil {
			return err
		}
		urlEnc, err = secrets.Seal(s.key, []byte(webhookURL))
		if err != nil {
			return fmt.Errorf("encrypt slack webhook url: %w", err)
		}
	} else if len(urlEnc) == 0 && in.Enabled {
		return ErrSlackWebhookRequired
	}
	_, err = s.db.Exec(`
		UPDATE integration_settings SET slack_enabled = ?, slack_webhook_url_enc = ?, updated_at = ?
		WHERE id = 1
	`, boolInt(in.Enabled), urlEnc, time.Now().UTC().Format(time.RFC3339))
	return err
}

// SaveGotify upserts Gotify settings.
func (s *SettingsStore) SaveGotify(in SaveGotifyInput) error {
	if err := s.ensureRow(); err != nil {
		return err
	}
	d, err := s.loadRow()
	if err != nil {
		return err
	}
	baseURL := strings.TrimRight(strings.TrimSpace(in.URL), "/")
	if baseURL != "" {
		if err := validateHTTPURL(baseURL); err != nil {
			return err
		}
	}
	tokenEnc := d.gotifyTokenEnc
	if token := strings.TrimSpace(in.Token); token != "" {
		if !s.KeyConfigured() {
			return ErrKeyMissing
		}
		tokenEnc, err = secrets.Seal(s.key, []byte(token))
		if err != nil {
			return fmt.Errorf("encrypt gotify token: %w", err)
		}
	}
	if in.Enabled {
		if baseURL == "" {
			return fmt.Errorf("%w: gotify URL is required when enabled", ErrNotConfigured)
		}
		if len(tokenEnc) == 0 {
			return ErrGotifyTokenRequired
		}
	}
	_, err = s.db.Exec(`
		UPDATE integration_settings SET
			gotify_enabled = ?, gotify_url = ?, gotify_token_enc = ?, gotify_allow_private = ?, updated_at = ?
		WHERE id = 1
	`, boolInt(in.Enabled), baseURL, tokenEnc, pickBool(in.AllowPrivateNetwork, d.gotifyAllowPrivate),
		time.Now().UTC().Format(time.RFC3339))
	return err
}

// SaveWebhook stores the webhook settings; BearerToken "-" clears a stored
// bearer token. The first save that gives the
// webhook a URL also creates its signing secret, so every new webhook is
// signed; that secret is returned (shown once) and is empty otherwise. A
// webhook saved before signing existed keeps going unsigned until an admin
// creates a secret, since nobody has seen one to give the receiver.
func (s *SettingsStore) SaveWebhook(in SaveWebhookInput) (string, error) {
	if err := s.ensureRow(); err != nil {
		return "", err
	}
	d, err := s.loadRow()
	if err != nil {
		return "", err
	}
	hookURL := strings.TrimSpace(in.URL)
	if hookURL != "" {
		if err := validateHTTPURL(hookURL); err != nil {
			return "", err
		}
	}
	bearerEnc := d.webhookBearerEnc
	switch strings.TrimSpace(in.BearerToken) {
	case "":
		// keep existing
	case "-":
		bearerEnc = nil
	default:
		if !s.KeyConfigured() {
			return "", ErrKeyMissing
		}
		bearerEnc, err = secrets.Seal(s.key, []byte(strings.TrimSpace(in.BearerToken)))
		if err != nil {
			return "", fmt.Errorf("encrypt webhook bearer: %w", err)
		}
	}
	if in.Enabled && hookURL == "" {
		return "", ErrWebhookURLRequired
	}
	signingEnc, newSecret := d.signingEnc, ""
	if d.webhookURL == "" && hookURL != "" && len(d.signingEnc) == 0 && s.KeyConfigured() {
		if newSecret, err = NewSigningSecret(); err != nil {
			return "", err
		}
		if signingEnc, err = secrets.Seal(s.key, []byte(newSecret)); err != nil {
			return "", fmt.Errorf("encrypt webhook signing secret: %w", err)
		}
	}
	_, err = s.db.Exec(`
		UPDATE integration_settings SET
			webhook_enabled = ?, webhook_url = ?, webhook_bearer_enc = ?, webhook_allow_private = ?,
			webhook_signing_secret_enc = ?, updated_at = ?
		WHERE id = 1
	`, boolInt(in.Enabled), hookURL, bearerEnc, pickBool(in.AllowPrivateNetwork, d.webhookAllowPrivate),
		signingEnc, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return "", err
	}
	return newSecret, nil
}

// signingGrace is how long the previous webhook signing secret still signs
// after a rotation, so receivers can switch over without dropping events.
const signingGrace = 24 * time.Hour

// RotateWebhookSigningSecret generates a new signing secret and returns it.
// It is shown once; the server keeps only ciphertext. The previous secret
// keeps signing alongside for signingGrace.
func (s *SettingsStore) RotateWebhookSigningSecret() (string, error) {
	if !s.KeyConfigured() {
		return "", ErrKeyMissing
	}
	if err := s.ensureRow(); err != nil {
		return "", err
	}
	d, err := s.loadRow()
	if err != nil {
		return "", err
	}
	secret, err := NewSigningSecret()
	if err != nil {
		return "", err
	}
	enc, err := secrets.Seal(s.key, []byte(secret))
	if err != nil {
		return "", fmt.Errorf("encrypt webhook signing secret: %w", err)
	}
	prevUntil := ""
	if len(d.signingEnc) > 0 {
		prevUntil = time.Now().UTC().Add(signingGrace).Format(time.RFC3339)
	}
	_, err = s.db.Exec(`
		UPDATE integration_settings SET
			webhook_signing_secret_enc = ?, webhook_signing_prev_enc = ?, webhook_signing_prev_until = ?, updated_at = ?
		WHERE id = 1
	`, enc, d.signingEnc, prevUntil, time.Now().UTC().Format(time.RFC3339))
	if err != nil {
		return "", err
	}
	return secret, nil
}

func validateHTTPSURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" {
		return errkind.Detail(ErrInvalidURL, "webhook URL must be a valid https URL")
	}
	return nil
}

func validateHTTPURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "https" && u.Scheme != "http") || u.Host == "" {
		return errkind.Detail(ErrInvalidURL, "URL must be a valid http(s) URL")
	}
	return nil
}

func (s *SettingsStore) open(enc []byte, what string) (string, error) {
	if !s.KeyConfigured() {
		return "", ErrKeyMissing
	}
	raw, err := secrets.Open(s.key, enc)
	if err != nil {
		return "", fmt.Errorf("decrypt %s: %w", what, err)
	}
	return string(raw), nil
}

// sender returns the channel's sender from stored credentials, whether or
// not the channel is switched on, and whether it is on.
func (s *SettingsStore) sender(channel string) (channelSender, bool, error) {
	d, err := s.loadRow()
	if err != nil {
		return nil, false, err
	}
	if d == nil {
		return nil, false, ErrNotConfigured
	}
	switch channel {
	case ChannelSlack:
		if len(d.slackURLEnc) == 0 {
			return nil, false, ErrNotConfigured
		}
		u, err := s.open(d.slackURLEnc, "slack webhook url")
		if err != nil {
			return nil, false, err
		}
		return &SlackWebhook{WebhookURL: u, Client: httpClient()}, d.slackEnabled != 0, nil
	case ChannelGotify:
		if d.gotifyURL == "" || len(d.gotifyTokenEnc) == 0 {
			return nil, false, ErrNotConfigured
		}
		tok, err := s.open(d.gotifyTokenEnc, "gotify token")
		if err != nil {
			return nil, false, err
		}
		return &Gotify{BaseURL: d.gotifyURL, Token: tok, Client: guardedClient(d.gotifyAllowPrivate != 0)}, d.gotifyEnabled != 0, nil
	case ChannelWebhook:
		if d.webhookURL == "" {
			return nil, false, ErrNotConfigured
		}
		w := &GenericWebhook{URL: d.webhookURL, Client: guardedClient(d.webhookAllowPrivate != 0)}
		if len(d.webhookBearerEnc) > 0 {
			if w.Bearer, err = s.open(d.webhookBearerEnc, "webhook bearer"); err != nil {
				return nil, false, err
			}
		}
		if len(d.signingEnc) > 0 {
			cur, err := s.open(d.signingEnc, "webhook signing secret")
			if err != nil {
				return nil, false, err
			}
			w.SigningSecrets = []string{cur}
			if until, perr := time.Parse(time.RFC3339, d.signingPrevUntil); perr == nil && len(d.signingPrevEnc) > 0 && time.Now().Before(until) {
				prev, err := s.open(d.signingPrevEnc, "previous webhook signing secret")
				if err != nil {
					return nil, false, err
				}
				w.SigningSecrets = append(w.SigningSecrets, prev)
			}
		}
		return w, d.webhookEnabled != 0, nil
	default:
		return nil, false, fmt.Errorf("%w: unknown channel %q", ErrNotConfigured, channel)
	}
}

// channelState reports whether a channel can send right now and, if not,
// why ("not_configured", "disabled").
func (s *SettingsStore) channelState(channel string) (bool, string, error) {
	d, err := s.loadRow()
	if err != nil {
		return false, "", err
	}
	configured, enabled := false, false
	if d != nil {
		switch channel {
		case ChannelSlack:
			configured, enabled = len(d.slackURLEnc) > 0, d.slackEnabled != 0
		case ChannelGotify:
			configured, enabled = d.gotifyURL != "" && len(d.gotifyTokenEnc) > 0, d.gotifyEnabled != 0
		case ChannelWebhook:
			configured, enabled = d.webhookURL != "", d.webhookEnabled != 0
		}
	}
	switch {
	case !configured:
		return false, ReasonNotConfigured, nil
	case !enabled:
		return false, ReasonChannelOff, nil
	}
	return true, "", nil
}

// Routes is which channels each event goes to: Routes[event][channel].
type Routes map[string]map[string]bool

// Routes returns the routing table. Events or channels without a stored row
// default to email on and other channels off.
func (s *SettingsStore) Routes() (Routes, error) {
	out := Routes{}
	for _, ev := range KnownEvents {
		out[ev] = map[string]bool{}
		for _, ch := range AllChannels {
			out[ev][ch] = ch == ChannelEmail
		}
	}
	rows, err := s.db.Query(`SELECT event, channel, enabled FROM notification_routes`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var ev, ch string
		var on int
		if err := rows.Scan(&ev, &ch, &on); err != nil {
			return nil, err
		}
		if m, ok := out[ev]; ok && isChannel(ch) {
			m[ch] = on != 0
		}
	}
	return out, rows.Err()
}

// SetRoutes stores the given cells; cells not named keep their value.
func (s *SettingsStore) SetRoutes(r Routes) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for ev, chans := range r {
		if !IsKnownEvent(ev) {
			return fmt.Errorf("%w: %q", ErrInvalidEvent, ev)
		}
		for ch, on := range chans {
			if !isChannel(ch) {
				return fmt.Errorf("%w: unknown channel %q", ErrInvalidChannel, ch)
			}
			if _, err := tx.Exec(`
				INSERT INTO notification_routes (event, channel, enabled) VALUES (?, ?, ?)
				ON CONFLICT (event, channel) DO UPDATE SET enabled = excluded.enabled
			`, ev, ch, boolInt(on)); err != nil {
				return err
			}
		}
	}
	return tx.Commit()
}

// OpsEmail is the optional fixed address that receives admin alerts.
func (s *SettingsStore) OpsEmail() (string, error) {
	var addr string
	err := s.db.QueryRow(`SELECT ops_email FROM notification_settings WHERE id = 1`).Scan(&addr)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return addr, err
}

// SetOpsEmail stores the ops address; "" removes it.
func (s *SettingsStore) SetOpsEmail(addr string) error {
	addr = strings.TrimSpace(addr)
	if addr != "" {
		parsed, err := netmail.ParseAddress(addr)
		if err != nil || strings.ContainsFunc(addr, unicode.IsControl) || parsed.Address != addr {
			return ErrInvalidOpsEmail
		}
	}
	_, err := s.db.Exec(`
		INSERT INTO notification_settings (id, ops_email, updated_at) VALUES (1, ?, ?)
		ON CONFLICT (id) DO UPDATE SET ops_email = excluded.ops_email, updated_at = excluded.updated_at
	`, addr, time.Now().UTC().Format(time.RFC3339))
	return err
}

// emailOptOuts returns the events userID switched off.
func (s *SettingsStore) emailOptOuts(userID string) (map[string]bool, error) {
	rows, err := s.db.Query(`SELECT event FROM user_notification_prefs WHERE user_id = ? AND enabled = 0`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var ev string
		if err := rows.Scan(&ev); err != nil {
			return nil, err
		}
		out[ev] = true
	}
	return out, rows.Err()
}

// AllOptOuts maps each user who opted out of something to those events.
func (s *SettingsStore) AllOptOuts() (map[string][]string, error) {
	rows, err := s.db.Query(`SELECT user_id, event FROM user_notification_prefs WHERE enabled = 0 ORDER BY user_id, event`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]string{}
	for rows.Next() {
		var uid, ev string
		if err := rows.Scan(&uid, &ev); err != nil {
			return nil, err
		}
		out[uid] = append(out[uid], ev)
	}
	return out, rows.Err()
}

func (s *SettingsStore) setEmailPref(userID, event string, enabled bool) error {
	_, err := s.db.Exec(`
		INSERT INTO user_notification_prefs (user_id, event, enabled, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT (user_id, event) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at
	`, userID, event, boolInt(enabled), time.Now().UTC().Format(time.RFC3339))
	return err
}
