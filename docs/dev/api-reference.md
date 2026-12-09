# HTTP API surface

The product is the self-hosted web app. The Go HTTP API under `/api` is an **implementation detail** for that UI, not a supported public integration product. Prefer the concepts and ops docs for how the system behaves.

## Where to look

| Concern | Source of truth |
| --- | --- |
| Route registration (method + path) | [`backend/internal/api/api.go`](../../backend/internal/api/api.go) |
| Request/response shapes used by the UI | [`frontend/src/lib/sdk/`](../../frontend/src/lib/sdk/) |
| Auth, tokens, RBAC | [`docs/dev/auth-architecture.md`](./auth-architecture.md) |
| Lifecycle and acknowledgments | [`docs/concepts/versioning-and-signatures.md`](../concepts/versioning-and-signatures.md) |
| Operator deploy / mail / integrations | [`docs/ops/deployment.md`](../ops/deployment.md) |

When you add or change a route, update handlers and the frontend SDK in the same change. Do **not** maintain a separate endpoint encyclopedia unless you are deliberately supporting external HTTP clients.

## Calling the API

Paths below are Go listener paths (prefix `/api`).

- **Browser / SvelteKit:** talks to the backend on the internal loopback; the UI uses your app **`ORIGIN`**.
- **Direct HTTP** (scripts behind the bundled Caddy proxy): `{ORIGIN}/sopandgo/api/...` (Caddy strips `/sopandgo`). Example: `POST https://lab.example.org:8087/sopandgo/api/auth/login`.

Protected routes expect `Authorization: Bearer <access_token>`. Login/refresh return JSON tokens; the SvelteKit app stores them in HTTP-only cookies.

## Auth and scopes (summary)

- Public: `GET /api/health`, `GET /api/branding` and `GET /api/branding/logo?variant=logo|icon` (the sign-in page shows the organization's name and logo), `GET /api/error-reporting/config` (`{"enabled": false}`, or the DSN, environment, release and `browser` flag while error reporting is on), login, refresh, logout, reset-password completion, and the two-factor sign-in step (`POST /api/auth/login/two-factor`, `…/two-factor/email`, which take the challenge token from login instead of a bearer token).
- Two-factor: login returns `two_factor_required` with a `challenge_token` instead of tokens for accounts with 2FA. Self-service lives under `/api/auth/me/two-factor`, the admin reset at `DELETE /api/admin/users/{userID}/two-factor`, the organization policy (`two_factor_policy`: `none`, `email`, `totp`) at `/api/admin/settings/security`. 2FA errors are JSON `{ "error": "<code>" }` (for example `invalid_code`, `wrong_password`, `required_by_org`, `method_not_allowed`). Login answers `503 second_factor_unavailable` when the policy needs an emailed code but email is off. Details in [`auth-architecture.md`](./auth-architecture.md#1a-two-factor-authentication).
- While the organization's policy requires an app for an account without one (`must_enroll_two_factor`), it may also only call `GET /api/auth/me/two-factor`, `POST /api/auth/me/two-factor/setup`, and `…/confirm`, besides the password-change allow-list below.
- Everything else: bearer access token, plus optional `requireScope(...)` (see `api.go`).
- Bootstrap / `must_change_password`: only `GET /api/auth/me`, `PATCH /api/auth/me/update-password`, `PATCH /api/auth/me/locale`, and `PATCH /api/auth/me/theme` until the password is changed (not avatar upload/delete).
- `GET /api/auth/me` includes `locale`, `theme`, `has_avatar`, and `avatar_content_hash`. `PATCH /api/auth/me/locale` with `{ "locale": "<tag>" }` stores a tag from the supported list (`en`, `de`, `fr`, `es`, `pt`, `zh`, `it`, `nl`, `pl`, `ja`, `ko`, `tr`, `sv`, `cs`, `sk`) and rejects anything else with 400. `PATCH /api/auth/me/theme` with `{ "theme": "light" }`, `"dark"`, or `"system"` stores that preference and rejects anything else with 400.
- Profile pictures: `POST` / `DELETE /api/auth/me/avatar` (self-service; see SDK `auth.uploadAvatar` / `auth.removeAvatar`), and `GET /api/users/{userID}/avatar?size=sm|md|lg|xl` for any signed-in user. Details in [`auth-architecture.md`](./auth-architecture.md).
- `PATCH /api/auth/me/update-password` takes `{ "current_password", "new_password" }`; a wrong current password returns 403 and the strict login limiter applies. `POST /api/auth/me/sessions/sign-out-others` takes `{ "refresh_token" }` (the caller's own session) and returns `{ "sessions_revoked": n }`.
- Branding: `PUT /api/admin/settings/branding` with `{ "name", "primary_light", "primary_dark" }` (empty strings restore the defaults), `DELETE /api/admin/settings/branding` (back to every default in one step), and `POST` / `DELETE /api/admin/settings/branding/logo` (multipart field `file`), admin only. Errors are JSON `{ "error": "<code>" }`: `name_invalid`, `colour_invalid`, `colour_contrast`, `invalid_image`, `image_too_large`, `file_too_large`, `no_logo`. The logo GET returns `image/png` with an `ETag` (the logo hash) and answers `304` to a matching `If-None-Match`. SDK: `branding.get`, `admin.updateBranding`, `admin.resetBranding`, `admin.uploadBrandingLogo`, `admin.removeBrandingLogo`.
- Error reporting (Sentry or GlitchTip): `GET` / `PUT /api/admin/settings/error-reporting` with `{ "enabled", "dsn", "environment", "browser_enabled" }` (`PUT` answers 204; `GET` adds `updated_at`), and `POST /api/admin/settings/error-reporting/test`, which answers `{ "event_id" }`, `409 not_enabled`, or `502 delivery_failed`. Save errors are `400` with `dsn_required`, `dsn_invalid` or `environment_invalid`. Admin only. SDK: `admin.getErrorReporting`, `admin.updateErrorReporting`, `admin.sendErrorReportingTest`.
- `GET /api/admin/settings/email` includes `default_locale`. `PATCH /api/admin/settings/default-locale` with `{ "default_locale": "<tag>" }` sets the organization language used for shared notifications and PDF chrome (admin only).
- Notifications: `GET` / `PUT /api/admin/notifications` (the routing table: `{ "routes": { "<event>": { "<channel>": bool } }, "ops_email" }`), `POST /api/admin/notifications/preview` and `…/preview/send` (`{ "event", "version_id", "channel" }`; lifecycle events need a version, `404` when it is gone), `GET /api/admin/notifications/deliveries?status=&channel=&event=&limit=&offset=` (`{ "deliveries", "total" }`), `POST /api/admin/notifications/deliveries/{deliveryID}/resend` (`409` unless the delivery is dead or cancelled), and `GET /api/admin/notifications/opt-outs`. Channel settings stay under `/api/admin/settings/integrations/{slack,gotify,webhook}`; Gotify and webhook take `allow_private_network`, the first `PUT …/webhook` that gives the webhook a URL answers `200 { "signing_secret" }` (later saves answer `204`), and `POST …/webhook/signing-secret` returns a new `{ "secret" }` once. Each user reads and sets their own email choices at `GET` / `PUT /api/auth/me/notification-preferences` (`{ "event", "enabled" }`; `400` for a mandatory email or one the user never gets). A mandatory email carries `mandatory_reason`: `version_in_force` or `security_alert`. SDK: `admin.getNotifications`, `admin.updateNotifications`, `admin.previewNotification`, `admin.sendNotificationPreview`, `admin.listDeliveries`, `admin.resendDelivery`, `admin.getNotificationOptOuts`, `admin.rotateWebhookSigningSecret`, `auth.getNotificationPreferences`, `auth.updateNotificationPreference`.
- Groups (who owes a reader signature; [ADR 5](../adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md)): `GET /api/groups` lists every group with `member_count`, `sop_count` and `sops_in_use` (its SOPs that are not archived), for any signed-in user. Admins (`admin:integrity`) use `POST /api/groups` and `PATCH /api/groups/{groupID}` (`{ "name", "description" }`), `DELETE /api/groups/{groupID}`, `GET /api/groups/{groupID}/members` and `…/sops`, and `PUT` / `DELETE /api/groups/{groupID}/members/{userID}` (`204`; adding a member twice changes nothing). Approvers and admins (`sop:sign:approver`) replace an SOP's groups with `PUT /api/sops/{sopID}/groups` and `{ "group_ids": [] }`, answered with `{ "groups" }`; an empty list puts the SOP back on every reader. Errors are JSON: `group_name_taken` (409), `group_not_found`, `user_not_found`, `sop_not_found` (404), `invalid_group` (400), and `group_in_use` (409, with `sops` listing the SOPs in use that have the group). `GET /api/sops/{sopID}` and `GET /api/admin/users` carry `groups`; `GET /api/auth/me/groups` returns the caller's own. Approvers and admins (`sop:sign:approver`) read `GET /api/groups/signers` (`all_readers`, and per group the ids of members who can sign) to preview how many people a choice of groups reaches. Each row of `GET /api/auth/me/signature-status` carries `required`; its `has_signed_latest`, `signed_older_version` and `last_sign_date` count reader signatures only, as coverage does, so a version's author and approver still owe it a reader signature. `GET /api/sops?required_for_me=true` lists only the SOPs in use that the caller owes and whose published version they have not signed as a reader (the dashboard's pending set). Coverage (`GET /api/training/coverage`, `GET /api/sops/{sopID}/training`) counts required readers only in `signed` and `unsigned`, lists `signed_not_required`, and sets `no_one_required` when the SOP's groups have no member who can sign. The notification matrix row for `sop_published` carries `audience_varies` once a group exists. SDK: `groups.*`.
- **Admin HTTP tools** (users, sessions, integrity, audit anchoring, mail, integrations, error reporting, backups) require the `admin:integrity` scope (admin role). The two audit log endpoints (`GET /api/admin/audit-logs` and `…/options`) require `audit:read`, which admins and auditors hold. Auditors can also use the normal signed-in SOP read surfaces.

## Common status codes

| Code | Typical meaning |
| --- | --- |
| `400` | Bad input |
| `401` | Missing/invalid token |
| `403` | Missing scope, password-change gate, wrong current password, or a write on a read-only demo (`demo_read_only`) |
| `404` | Missing resource |
| `409` | Invalid lifecycle or backup conflict; change to an archived SOP (`sop_archived`); 2FA precondition (`required_by_org`, `encryption_key_missing`, `authenticator_unavailable`, `email_transport_off`, `actor_needs_two_factor`) |
| `412` | Encryption key / credentials precondition |
| `422` | Backup archive validation failed |
| `429` | Rate limit: strict per address on login/reset/password change, per account on password login after ten failures, general elsewhere. Limits are per visitor address; see [auth architecture](auth-architecture.md) |
| `502` | Upstream mail/integration failure on a test or preview send, including a private-network address the channel is not allowed to reach |
| `503` | PDF disabled or backup maintenance lock |

Exact bodies and query parameters: read the handler and the SDK caller for that route.

## Outgoing webhook

The generic webhook is the one HTTP contract SOPandGO keeps for systems outside it. Each event is a `POST` with `Content-Type: application/json` and this body (schema version 1):

```json
{
  "id": "0b6f…",
  "schema_version": 1,
  "event": "sop_published",
  "severity": "info",
  "occurred_at": "2026-12-05T14:03:11Z",
  "instance": { "origin": "https://lab.example.org", "name": "Example Lab" },
  "title": "Published: Water Protocol",
  "message": "Version 3 is published. Add the rinse step",
  "url": "https://lab.example.org/sops/…/v/latest",
  "sop_id": "…",
  "sop_title": "Water Protocol",
  "version_id": "…",
  "version": 3,
  "actor_id": "…",
  "actor": "Ada Approver",
  "extra": {}
}
```

- `event` is one of `sop_rc`, `sop_published`, `sop_rejected`, `break_glass_used`, `integrity_check_failed`, `audit_anchor_failed`, `audit_anchoring_changed`, `backup_s3_failed`, `backup_restored`, or `test` from a test button. `severity` is `info`, `warning` or `critical`. Fields that do not apply are left out. `title` and `message` are in the organization language.
- `id` stays the same when a delivery is retried or resent, so a receiver can drop duplicates.
- Any 2xx counts as delivered. Anything else, or no answer within the timeout, is retried after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, and then marked failed.
- New fields may be added within schema version 1. A change that removes or redefines a field raises `schema_version`.

### Verifying the signature

A webhook gets its signing secret on its first save (a webhook set up before signing existed gets one when an admin creates it under Settings → Integrations → Generic HTTP webhook). With a secret set, each request follows [Standard Webhooks](https://www.standardwebhooks.com/):

| Header | Value |
| --- | --- |
| `webhook-id` | the envelope's `id` |
| `webhook-timestamp` | Unix seconds when this attempt was sent |
| `webhook-signature` | `v1,` + base64(HMAC-SHA256(key, `"{webhook-id}.{webhook-timestamp}.{raw body}"`)), where key is the base64 part of the `whsec_…` secret, decoded |

Compare in constant time against each space-separated signature: for 24 hours after a rotation the header carries one signature per secret. Reject a timestamp more than a few minutes from your clock to stop replays. The Standard Webhooks libraries do all of this. A bearer token, if set, is sent as `Authorization: Bearer …` on top.
