# Notify Package

Every notification SOPandGO sends: email to people, and instance-level messages to Slack Incoming Webhooks, Gotify and a generic HTTP webhook. It decides who gets an event, queues each delivery, sends it with retries, and keeps a log an admin can read.

Channel credentials live in SQLite (`integration_settings`), encrypted with the same `SECRET_ENCRYPTION_KEY` used for mail secrets. There are no per-channel env flags: a channel that is not configured or switched off does not send.

## How an event travels

```text
Emit(event)                         api, cmd/sopandgo (after the domain commit)
  Plan(event)                       routing.go: who gets it on which channel, and who is skipped and why
  enqueue(plan)                     outbox.go: one notification_outbox row per delivery
  worker.RunSoon()
DeliverDue()                        worker, every minute and on RunSoon
  deliver(row)                      looks the recipient up again; cancels if they or the channel are gone
  record(row, err)                  sent / retrying / dead / cancelled; audits sent and dead
```

`Emit` never blocks a lifecycle action on a slow channel and never undoes one when a channel fails.

## Catalogue

`catalog.go` lists every event, its group, severity and email audience. The routing table, the preview, the account preferences and the API all read from it.

| Event | Group | Severity | Email goes to |
| --- | --- | --- | --- |
| `sop_rc` | lifecycle | info | approvers (`can_approve`) |
| `sop_published` | lifecycle | info | the SOP's required readers (`can_read`, narrowed by its groups); mandatory |
| `sop_rejected` | lifecycle | warning | the version's author |
| `break_glass_used` | security | critical | admins and the ops address; mandatory |
| `integrity_check_failed` | security | critical | admins and the ops address |
| `audit_anchor_failed` | security | critical | admins and the ops address |
| `audit_anchoring_changed` | security | warning | admins and the ops address |
| `backup_s3_failed` | operations | critical | admins and the ops address |
| `backup_restored` | operations | warning | admins and the ops address |

Who owes a signature on an SOP is decided in `backend/internal/group`, not here: for a reader email about an SOP, `Plan` asks `Directory.RequiredReaders(sopID)` and skips the other readers with `not_required`. Once the instance has a group, the routing table marks the `sop_published` row `audience_varies`, and its `audience_count` is the most it can reach.

The person who caused an event is never emailed about it. Deactivated users and users without an address are skipped. A user may switch off any email except a mandatory one (`prefs.go`); `MandatoryReason` says why (`version_in_force`, `security_alert`).

## Routing

`notification_routes` holds one switch per event and channel. Migration 33 seeded it from the old per-channel event lists and switched email on for every event. `Plan` returns each delivery with its reason (`approver`, `reader`, `author`, `admin`, `ops_address`, `routed`) and each skip with its reason (`route_off`, `channel_off`, `not_configured`, `mail_off`, `actor`, `inactive`, `not_required`, `no_email`, `opted_out`, `no_author`). Settings → Notifications, `POST /api/admin/notifications/preview` and `sopandgo notify plan` all show this plan.

## Outbox

`notification_outbox` keeps one row per delivery. A failed send is retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours; after that the row is `dead`. An admin can resend a `dead` or `cancelled` row. Before each try the worker looks the recipient up again, so a user who was deactivated or opted out in the meantime is cancelled, not emailed. It does not ask the groups again: someone taken out of an SOP's groups while its `sop_published` email waits for a retry still gets that email. A backup restore cancels everything still waiting (`CancelPending`). Rows are kept 90 days.

Only the final outcome is audited: `notification_sent` or `notification_failed`, with the channel, event, SOP, delivery ID and recipient. An email to a user is keyed by the user's ID (entity `user`), like every other email; anything else is keyed by its channel. The ops address is recorded as `ops_address`, never as the address. Each row is claimed before it is sent, so the server's worker and `recover-admin` draining the same database never send it twice.

## Channels

| Channel | Delivery |
| --- | --- |
| `email` | One message per recipient in their language (`mail.rc.*`, `mail.published.*`, `mail.rejected.*`, `mail.alert.*`), through the mail package's transport. Not available while the mail mode is manual links. |
| `slack` | Block Kit: header, text, context (version, actor) and a button to the SOP, plus a `text` fallback. `&`, `<`, `>` are escaped so user text can't mention or link. |
| `gotify` | POST `{title, message, priority, extras}` to `{url}/message`, token in `X-Gotify-Key`. Priority follows severity (critical 9, warning 7, info 5). The message is Markdown with user text escaped; `client::notification.click.url` opens the SOP. |
| `webhook` | POST a JSON envelope, schema version 1: `id`, `schema_version`, `event`, `severity`, `occurred_at`, `instance{origin,name}`, `title`, `message`, `url`, `sop_id`, `sop_title`, `version_id`, `version`, `actor_id`, `actor`, `extra`. Optional bearer token. |

Messages to Slack, Gotify and the webhook use the organization language (`app_settings.default_locale`). SOP titles, change summaries and reasons appear as stored.

### Webhook signing

A webhook's first save creates its signing secret (`whsec_` + base64) and returns it once; `RotateWebhookSigningSecret` makes a new one. A webhook saved before signing existed stays unsigned until an admin creates a secret, because nobody has seen one to give the receiver. With a secret, each request carries [Standard Webhooks](https://www.standardwebhooks.com/) headers:

- `webhook-id`: the delivery ID, the same on every retry, so a receiver can drop duplicates
- `webhook-timestamp`: Unix seconds
- `webhook-signature`: `v1,` + base64(HMAC-SHA256(key, `id.timestamp.body`))

After a rotation the previous secret keeps signing for 24 hours, so the header holds two signatures separated by a space.

### Private networks

Gotify and the webhook refuse to connect to loopback, private, link-local, CGNAT, multicast and unspecified addresses unless the channel's "allow private network addresses" switch is on (`guard.go`). The check runs on the address actually dialled, so a public name that resolves to a private address is refused too. Gotify allows private networks by default, because it usually runs on the LAN. The webhook does not, except for a webhook saved before migration 33, which keeps working. Slack is not guarded.

### Errors

Every channel sends through `postJSON` (`post.go`). Its errors name the destination's scheme and host only and replace the channel's secrets (Slack URL, Gotify token, webhook URL, bearer and signing secrets) with `[redacted]`, also inside a quoted response body, so error text is safe to log, audit and show to an admin. Echoes are caught JSON-escaped (`\/`) and URL-encoded too, and a URL secret's path and query are hidden on their own. A secret shorter than 8 characters is redacted only as a whole word, so a bearer like `ab` doesn't garble "about". Redirects to another host are refused.

## Core pieces

1. **`SettingsStore`**: encrypted channel settings, routes, the ops address and email preferences. The public DTO returns no secrets, only whether each is set, plus each channel's status (last success, last failure and error, deliveries waiting).
2. **`Service.Emit` / `Plan` / `Preview`**: route an event; `Preview` also renders every message in every language involved, and sends nothing.
3. **`Service.DeliverDue` / `Start`**: the outbox worker.
4. **`Service.SendPreview` / `SendTest`**: send one message to the signed-in admin on one channel, with the stored settings, even if the channel is switched off.
5. **`Service.Silence`**: demo mode. `Emit` queues nothing, `DeliverDue` sends nothing, and `SendPreview` and `SendTest` return `ErrSilenced`, whatever the stored settings say. `Plan`, `Preview` and `Matrix` still answer from the stored settings, so a demo shows the routing a lab with those settings would get.
6. **`Service.RecordHistory`**: writes a plan's deliveries as finished rows (sent or dead) without sending. Only the demo seeder uses it, to give the delivery log and the channels' status a history.

What each channel receives is pinned by golden files in `testdata/` (the webhook envelope, and Slack, Gotify and email in English, German and Japanese). After a deliberate change, run `go test ./internal/notify -run TestGolden -update` and review the diff.

Wiring to users, groups and mail lives in `backend/internal/api/notify_wiring.go`. Admin handlers: `/api/admin/notifications*` and `/api/admin/settings/integrations/*` (see `backend/internal/api/api.go`). Operator docs: `docs/ops/deployment.md`. Navigating the HTTP surface: `docs/dev/api-reference.md`.
