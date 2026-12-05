# Notify Package

Outbound instance-level notifications for Slack Incoming Webhooks, Gotify, and generic HTTP webhooks.

Credentials and event subscriptions live in SQLite (`integration_settings`), encrypted with the same `SECRET_ENCRYPTION_KEY` used for mail secrets. There are no per-channel env enable flags — unconfigured or disabled channels simply do not send.

## Channels

| Channel | Delivery |
| --- | --- |
| `slack` | POST JSON `{"text":"..."}` to an Incoming Webhook URL (HTTPS); `&`, `<`, `>` are escaped so user text can't mention or link |
| `gotify` | POST `{title,message,priority}` to `{url}/message` with the token in the `X-Gotify-Key` header |
| `webhook` | POST a stable JSON envelope (`event`, `occurred_at`, `title`, `message`, `url`, `sop_id`, …) with optional Bearer token |

## Events

Subscribable types: `sop_published`, `sop_rc`, `sop_rejected`, `backup_s3_failed`, `integrity_check_failed`, `break_glass_used`, `audit_anchor_failed`, `audit_anchoring_changed`, `backup_restored`. Admin test pings use `test` (not stored as a subscription).

Titles and sentences use the organization language (`app_settings.default_locale`) from `backend/internal/i18n`; `{app_name}` is the organization's name from Settings → Branding. SOP titles, change summaries, and reject reasons are appended as stored. One message is sent per event; the actor's language is not used.

## Core pieces

1. **`SettingsStore`** — encrypted CRUD + public DTO (no secrets returned). A malformed or wrong-scheme URL is refused with `ErrInvalidURL`, an invalid-kind error whose message says which form is required.
2. **`Service.Dispatch`** — fan-out after domain commit; failures are audited (`notification_sent` / `notification_failed`) and never roll back the domain action.
   Every channel sends through `postJSON` (`post.go`). Its errors name the destination's scheme and host only and replace the channel's secrets (Slack URL, Gotify token, webhook URL and bearer) with `[redacted]`, also inside a quoted response body, so error text is safe to log, audit and return to an admin. Echoes are caught JSON-escaped (`\/`) and URL-encoded too, and a URL secret's path and query are hidden on their own. A secret shorter than 8 characters is redacted only as a whole word, so a bearer like `ab` doesn't garble "about". The default client refuses redirects to another host.
3. **`Service.SendTest`** — pings one channel using stored credentials (even if currently disabled).
4. **`Service.Silence`** — demo mode: `Dispatch` sends nothing and `SendTest` returns `ErrSilenced`, whatever the stored settings say.

Admin HTTP handlers live under `/api/admin/settings/integrations/*` (see `backend/internal/api/api.go`). Operator docs: `docs/ops/deployment.md`. Navigating the HTTP surface: `docs/dev/api-reference.md`.
