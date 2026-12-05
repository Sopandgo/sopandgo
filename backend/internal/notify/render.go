package notify

import (
	"strconv"
	"strings"

	"github.com/sopandgo/sopandgo/backend/internal/i18n"
)

// Text is an event's title and message in one language, as Slack, Gotify
// and the webhook show it.
type Text struct {
	Title   string `json:"title"`
	Message string `json:"message"`
}

// Email is an event as one recipient's email.
type Email struct {
	Subject string `json:"subject"`
	Body    string `json:"body"`
}

func eventParams(ev Event) map[string]string {
	p := map[string]string{
		"title":   ev.SOPTitle,
		"version": strconv.Itoa(ev.Version),
		"actor":   ev.ActorName,
	}
	for k, v := range ev.Params {
		p[k] = v
	}
	return p
}

// RenderText renders ev for a channel in locale. SOP titles, change
// summaries, reasons and Detail are inserted as stored.
func RenderText(ev Event, locale string) Text {
	spec, ok := Spec(ev.Type)
	if !ok {
		return Text{Title: ev.Type, Message: ev.Detail}
	}
	params := eventParams(ev)
	out := Text{Title: i18n.T(locale, spec.titleKey, params)}
	if spec.messageKey != "" {
		out.Message = i18n.T(locale, spec.messageKey, params)
	}
	switch ev.Type {
	case EventSOPPublished:
		if s := strings.TrimSpace(ev.ChangeSummary); s != "" {
			out.Message += " " + s
		}
	case EventSOPRejected:
		if r := strings.TrimSpace(ev.Reason); r != "" {
			out.Message += " " + i18n.T(locale, "notify.reason", map[string]string{"reason": r})
		}
	}
	if d := strings.TrimSpace(ev.Detail); d != "" {
		if out.Message == "" {
			out.Message = d
		} else if spec.messageKey == "" || ev.Type == EventAuditAnchoringChanged {
			out.Message += "\n" + d
		}
	}
	return out
}

// RenderEmail renders ev as an email to name in locale.
func RenderEmail(ev Event, locale, name string) Email {
	params := eventParams(ev)
	params["name"] = name
	params["url"] = ev.URL
	switch ev.Type {
	case EventSOPPublished:
		summary := strings.TrimSpace(ev.ChangeSummary)
		if summary == "" {
			summary = i18n.T(locale, "mail.published.no_summary", nil)
		}
		params["summary"] = summary
		return Email{
			Subject: i18n.T(locale, "mail.published.subject", params),
			Body:    i18n.T(locale, "mail.published.body", params),
		}
	case EventSOPRC:
		return Email{
			Subject: i18n.T(locale, "mail.rc.subject", params),
			Body:    i18n.T(locale, "mail.rc.body", params),
		}
	case EventSOPRejected:
		params["reason"] = strings.TrimSpace(ev.Reason)
		return Email{
			Subject: i18n.T(locale, "mail.rejected.subject", params),
			Body:    i18n.T(locale, "mail.rejected.body", params),
		}
	}
	text := RenderText(ev, locale)
	params["title"] = text.Title
	params["message"] = text.Message
	body := i18n.T(locale, "mail.alert.body", params)
	// An alert without a link leaves an empty line where the URL goes.
	for strings.Contains(body, "\n\n\n") {
		body = strings.ReplaceAll(body, "\n\n\n", "\n\n")
	}
	return Email{Subject: i18n.T(locale, "mail.alert.subject", params), Body: body}
}
