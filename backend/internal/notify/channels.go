package notify

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"
)

const defaultHTTPTimeout = 10 * time.Second

// errCrossHostRedirect stops a notification from following a redirect to
// another host, which would carry the channel's credentials (Gotify's
// X-Gotify-Key header, a bearer token) to a server nobody configured.
var errCrossHostRedirect = errors.New("redirect to another host refused")

func httpClient() *http.Client {
	return &http.Client{
		Timeout: defaultHTTPTimeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 10 {
				return errors.New("too many redirects")
			}
			if req.URL.Host != via[0].URL.Host {
				return errCrossHostRedirect
			}
			return nil
		},
	}
}

// slackEscaper escapes the three characters Slack treats as control
// sequences, so an SOP title like "<!channel>" can't ping a whole channel.
var slackEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

// SlackWebhook posts Incoming Webhook JSON {"text": "..."}.
type SlackWebhook struct {
	WebhookURL string
	Client     *http.Client
}

func (s *SlackWebhook) Name() string { return ChannelSlack }

func (s *SlackWebhook) Notify(ctx context.Context, ev Event) error {
	text := slackEscaper.Replace(formatPlainText(ev))
	body, err := json.Marshal(map[string]string{"text": text})
	if err != nil {
		return err
	}
	// The whole webhook URL is the credential.
	return postJSON(ctx, s.Client, "slack webhook", s.WebhookURL, body, nil, s.WebhookURL)
}

// Gotify posts to {baseURL}/message?token=...
type Gotify struct {
	BaseURL string
	Token   string
	Client  *http.Client
}

func (g *Gotify) Name() string { return ChannelGotify }

func (g *Gotify) Notify(ctx context.Context, ev Event) error {
	priority := 5
	switch ev.Type {
	case EventBackupS3Failed, EventIntegrityCheckFailed:
		priority = 8
	case EventTest:
		priority = 2
	}
	payload := map[string]any{
		"title":    ev.Title,
		"message":  formatPlainText(ev),
		"priority": priority,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	// The token goes in a header, never the query string, so proxies and
	// access logs on the way to Gotify don't record it.
	endpoint := strings.TrimRight(g.BaseURL, "/") + "/message"
	headers := map[string]string{"X-Gotify-Key": g.Token}
	return postJSON(ctx, g.Client, "gotify", endpoint, body, headers, g.Token)
}

// GenericWebhook POSTs a stable JSON envelope to an arbitrary URL.
type GenericWebhook struct {
	URL    string
	Bearer string
	Client *http.Client
}

func (w *GenericWebhook) Name() string { return ChannelWebhook }

// WebhookEnvelope is the stable JSON body for generic HTTP webhooks.
type WebhookEnvelope struct {
	Event      string         `json:"event"`
	OccurredAt string         `json:"occurred_at"`
	Title      string         `json:"title"`
	Message    string         `json:"message"`
	URL        string         `json:"url,omitempty"`
	SOPID      string         `json:"sop_id,omitempty"`
	VersionID  string         `json:"version_id,omitempty"`
	Version    int            `json:"version,omitempty"`
	ActorID    string         `json:"actor_id,omitempty"`
	Actor      string         `json:"actor,omitempty"`
	Extra      map[string]any `json:"extra,omitempty"`
}

func (w *GenericWebhook) Notify(ctx context.Context, ev Event) error {
	env := WebhookEnvelope{
		Event:      ev.Type,
		OccurredAt: ev.OccurredAt.UTC().Format(time.RFC3339),
		Title:      ev.Title,
		Message:    ev.Message,
		URL:        ev.URL,
		SOPID:      ev.SOPID,
		VersionID:  ev.VersionID,
		Version:    ev.Version,
		ActorID:    ev.ActorID,
		Actor:      ev.ActorName,
		Extra:      ev.Extra,
	}
	if env.Message == "" {
		env.Message = formatPlainText(ev)
	}
	body, err := json.Marshal(env)
	if err != nil {
		return err
	}
	var headers map[string]string
	if w.Bearer != "" {
		headers = map[string]string{"Authorization": "Bearer " + w.Bearer}
	}
	// A webhook URL may carry its own token in the path or query.
	return postJSON(ctx, w.Client, "webhook", w.URL, body, headers, w.URL, w.Bearer)
}

func formatPlainText(ev Event) string {
	var b strings.Builder
	if ev.Title != "" {
		b.WriteString(ev.Title)
	}
	if ev.Message != "" {
		if b.Len() > 0 {
			b.WriteString("\n")
		}
		b.WriteString(ev.Message)
	}
	if ev.URL != "" {
		if b.Len() > 0 {
			b.WriteString("\n")
		}
		b.WriteString(ev.URL)
	}
	if b.Len() == 0 {
		return ev.Type
	}
	return b.String()
}
