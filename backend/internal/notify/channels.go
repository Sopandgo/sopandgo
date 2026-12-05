package notify

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/i18n"
)

const defaultHTTPTimeout = 10 * time.Second

// errCrossHostRedirect stops a notification from following a redirect to
// another host, which would carry the channel's credentials (Gotify's
// X-Gotify-Key header, a bearer token) to a server nobody configured.
var errCrossHostRedirect = errors.New("redirect to another host refused")

func httpClient() *http.Client {
	return &http.Client{
		Timeout:       defaultHTTPTimeout,
		CheckRedirect: sameHostRedirects,
	}
}

func sameHostRedirects(req *http.Request, via []*http.Request) error {
	if len(via) >= 10 {
		return errors.New("too many redirects")
	}
	if req.URL.Host != via[0].URL.Host {
		return errCrossHostRedirect
	}
	return nil
}

// Instance identifies this SOPandGO in webhook payloads.
type Instance struct {
	Origin string `json:"origin"`
	Name   string `json:"name"`
}

// Message is one delivery's content: the event, its text in the delivery's
// language, and the stable ID a receiver de-duplicates retries by.
type Message struct {
	ID       string
	Event    Event
	Text     Text
	Locale   string
	Instance Instance
}

// slackEscaper escapes the three characters Slack treats as control
// sequences, so an SOP title like "<!channel>" can't ping a whole channel.
var slackEscaper = strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")

// markdownEscaper backslash-escapes Markdown syntax in user text for Gotify.
var markdownEscaper = strings.NewReplacer(
	`\`, `\\`, "`", "\\`", "*", `\*`, "_", `\_`, "[", `\[`, "]", `\]`,
	"(", `\(`, ")", `\)`, "#", `\#`, "<", `\<`, ">", `\>`, "!", `\!`, "|", `\|`,
)

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max-1]) + "…"
}

// SlackPayload is the Incoming Webhook body: Block Kit with a header, the
// message, a context line and a "View SOP" button, plus text as the
// notification fallback. All user text is escaped.
func SlackPayload(m Message) map[string]any {
	blocks := []any{map[string]any{
		"type": "header",
		"text": map[string]any{"type": "plain_text", "text": truncateRunes(m.Text.Title, 150)},
	}}
	if m.Text.Message != "" {
		blocks = append(blocks, map[string]any{
			"type": "section",
			"text": map[string]any{"type": "mrkdwn", "text": truncateRunes(slackEscaper.Replace(m.Text.Message), 3000)},
		})
	}
	var context []any
	if m.Event.Version > 0 {
		context = append(context, map[string]any{"type": "mrkdwn", "text": slackEscaper.Replace(
			i18n.T(m.Locale, "notify.context.version", map[string]string{"version": strconv.Itoa(m.Event.Version)}))})
	}
	if m.Event.ActorName != "" {
		context = append(context, map[string]any{"type": "mrkdwn", "text": slackEscaper.Replace(
			i18n.T(m.Locale, "notify.context.actor", map[string]string{"actor": m.Event.ActorName}))})
	}
	if len(context) > 0 {
		blocks = append(blocks, map[string]any{"type": "context", "elements": context})
	}
	if m.Event.URL != "" && m.Event.SOPID != "" {
		blocks = append(blocks, map[string]any{"type": "actions", "elements": []any{map[string]any{
			"type": "button",
			"text": map[string]any{"type": "plain_text", "text": i18n.T(m.Locale, "notify.view_sop", nil)},
			"url":  m.Event.URL,
		}}})
	}
	return map[string]any{
		"text":   slackEscaper.Replace(formatPlainText(m)),
		"blocks": blocks,
	}
}

// GotifyPayload is the Gotify message: Markdown with escaped user text, a
// priority from the event's severity, and a click URL that opens the SOP.
func GotifyPayload(m Message) map[string]any {
	body := markdownEscaper.Replace(m.Text.Message)
	extras := map[string]any{"client::display": map[string]any{"contentType": "text/markdown"}}
	if m.Event.URL != "" {
		if body != "" {
			body += "\n\n"
		}
		body += "[" + markdownEscaper.Replace(i18n.T(m.Locale, "notify.view_sop", nil)) + "](" + m.Event.URL + ")"
		extras["client::notification"] = map[string]any{"click": map[string]any{"url": m.Event.URL}}
	}
	if body == "" {
		body = m.Event.Type
	}
	return map[string]any{
		"title":    m.Text.Title,
		"message":  body,
		"priority": gotifyPriority(m.Event.Type),
		"extras":   extras,
	}
}

// WebhookSchemaVersion is the envelope's version. Removing or renaming a
// field is a breaking change and needs a new version.
const WebhookSchemaVersion = 1

// WebhookEnvelope is the stable JSON body of the generic webhook. Title and
// message are prose in the organization language: receivers should act on
// event and the structured fields.
type WebhookEnvelope struct {
	ID            string         `json:"id"`
	SchemaVersion int            `json:"schema_version"`
	Event         string         `json:"event"`
	Severity      Severity       `json:"severity,omitempty"`
	OccurredAt    string         `json:"occurred_at"`
	Instance      Instance       `json:"instance"`
	Title         string         `json:"title"`
	Message       string         `json:"message"`
	URL           string         `json:"url,omitempty"`
	SOPID         string         `json:"sop_id,omitempty"`
	SOPTitle      string         `json:"sop_title,omitempty"`
	VersionID     string         `json:"version_id,omitempty"`
	Version       int            `json:"version,omitempty"`
	ActorID       string         `json:"actor_id,omitempty"`
	Actor         string         `json:"actor,omitempty"`
	Extra         map[string]any `json:"extra,omitempty"`
}

// WebhookPayload builds the envelope for m.
func WebhookPayload(m Message) WebhookEnvelope {
	spec, _ := Spec(m.Event.Type)
	msg := m.Text.Message
	if msg == "" {
		msg = formatPlainText(m)
	}
	return WebhookEnvelope{
		ID:            m.ID,
		SchemaVersion: WebhookSchemaVersion,
		Event:         m.Event.Type,
		Severity:      spec.Severity,
		OccurredAt:    m.Event.OccurredAt.UTC().Format(time.RFC3339),
		Instance:      m.Instance,
		Title:         m.Text.Title,
		Message:       msg,
		URL:           m.Event.URL,
		SOPID:         m.Event.SOPID,
		SOPTitle:      m.Event.SOPTitle,
		VersionID:     m.Event.VersionID,
		Version:       m.Event.Version,
		ActorID:       m.Event.ActorID,
		Actor:         m.Event.ActorName,
		Extra:         m.Event.Extra,
	}
}

// SlackWebhook posts to an Incoming Webhook URL. The whole URL is the
// credential.
type SlackWebhook struct {
	WebhookURL string
	Client     *http.Client
}

func (s *SlackWebhook) Send(ctx context.Context, m Message) error {
	body, err := json.Marshal(SlackPayload(m))
	if err != nil {
		return err
	}
	return postJSON(ctx, s.Client, "slack webhook", s.WebhookURL, body, nil, s.WebhookURL)
}

// Gotify posts to {BaseURL}/message with the token in a header, never the
// query string, so proxies and access logs on the way don't record it.
type Gotify struct {
	BaseURL string
	Token   string
	Client  *http.Client
}

func (g *Gotify) Send(ctx context.Context, m Message) error {
	body, err := json.Marshal(GotifyPayload(m))
	if err != nil {
		return err
	}
	endpoint := strings.TrimRight(g.BaseURL, "/") + "/message"
	return postJSON(ctx, g.Client, "gotify", endpoint, body, map[string]string{"X-Gotify-Key": g.Token}, g.Token)
}

// GenericWebhook POSTs the envelope, signed per Standard Webhooks when a
// signing secret is set, with an optional bearer token.
type GenericWebhook struct {
	URL    string
	Bearer string
	// SigningSecrets are whsec_ secrets: the current one first, then the
	// previous one during its rotation grace period.
	SigningSecrets []string
	Client         *http.Client
	now            func() time.Time
}

func (w *GenericWebhook) Send(ctx context.Context, m Message) error {
	body, err := json.Marshal(WebhookPayload(m))
	if err != nil {
		return err
	}
	headers := map[string]string{}
	if w.Bearer != "" {
		headers["Authorization"] = "Bearer " + w.Bearer
	}
	if len(w.SigningSecrets) > 0 {
		now := time.Now
		if w.now != nil {
			now = w.now
		}
		ts := now().Unix()
		sig, err := SignWebhook(w.SigningSecrets, m.ID, ts, body)
		if err != nil {
			return err
		}
		headers["webhook-id"] = m.ID
		headers["webhook-timestamp"] = strconv.FormatInt(ts, 10)
		headers["webhook-signature"] = sig
	}
	// A webhook URL may carry its own token in the path or query.
	secrets := append([]string{w.URL, w.Bearer}, w.SigningSecrets...)
	return postJSON(ctx, w.Client, "webhook", w.URL, body, headers, secrets...)
}

func formatPlainText(m Message) string {
	var parts []string
	for _, s := range []string{m.Text.Title, m.Text.Message, m.Event.URL} {
		if s != "" {
			parts = append(parts, s)
		}
	}
	if len(parts) == 0 {
		return m.Event.Type
	}
	return strings.Join(parts, "\n")
}
