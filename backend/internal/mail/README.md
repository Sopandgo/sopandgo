# Mail Package Architecture

This package sends operational email (invites, password resets, two-factor sign-in codes, test mail), carries notification email for `internal/notify` and persists encrypted SMTP / Resend settings.

Delivery mode and transport are chosen in the admin UI (stored in SQLite), not via `SMTP_HOST`-style env vars. Secrets are encrypted with `SECRET_ENCRYPTION_KEY`.

## Modes and transports

| Setting | Values | Meaning |
| --- | --- | --- |
| `mail_mode` | `smtp`, `manual_links` | Whether the app sends invite/reset mail, or returns one-time links to admins. |
| `mail_transport` | `smtp`, `resend` | Which provider sends when `mail_mode` is `smtp`. |
| `effective_mail_mode` (read-only) | `smtp`, `manual_links` | What invites, resets and notification email actually use: `smtp` only when `mail_mode` is `smtp` **and** the chosen transport is saved (`SMTPSettingsStore.EffectiveMailMode`). Otherwise manual links, so a fresh install never sends through an empty config. The admin UI shows this as one on/off toggle per transport. |
| `default_locale` | supported BCP 47 tag | Organization language for the test email. Invites, resets and notification email use the recipient's `users.locale` instead. |

Subjects and boilerplate come from `backend/internal/i18n`; `{app_name}` in them is the organization's name from Settings → Branding (default "SOPandGO"). SOP titles and change summaries are inserted unchanged. An unknown locale or a missing key falls back to English.

Notification email (release candidates, publishes, rejections, admin alerts) is decided, rendered, queued, retried and audited by `internal/notify`; this package only sends it (`SendNotification`). Notify treats email as unavailable while the effective mail mode is `manual_links`. A failed send never undoes the lifecycle action.

## Core Principles

1. **`Service` (`service.go`, `mail_service.go`):** High-level send helpers that use a `Sender` and write audit events via an `Auditor` interface. Every `email_sent` / `email_failed` entry (invite, reset, sign-in code) is keyed by the recipient's user ID with entity type `user`; the payload records the template, the status and the `recipient` address. Entries written before this used entity type `email` for some templates and stay as they were. Notification email is audited by notify as `notification_sent` / `notification_failed`, with the user ID and never the address.
2. **Settings store (`smtp_store.go`):** Loads/saves SMTP and Resend credentials (AES-GCM ciphertext in SQLite) and mail mode/transport.
3. **Transports:** `smtp.go` (classic SMTP), `resend_send.go` (Resend HTTP API), `db_sender.go` (resolves the active transport from DB settings).
4. **Message building (`message.go`):** `BuildMessage` writes every SMTP message: `From`, `To`, `Date`, a unique `Message-ID`, `MIME-Version`, `Content-Type: text/plain; charset=UTF-8` and a quoted-printable body. Non-ASCII subjects are RFC 2047 encoded. Control characters in the subject become spaces and every address is parsed, so user text such as an SOP title can't add headers. Sender and recipients may carry a display name (`Lab <noreply@lab.example>`); the SMTP envelope uses the bare addresses. Saving SMTP or Resend settings refuses a From address that is not one valid address (`noreply`, `Lab noreply@lab.example`). A subject containing `=?` is always encoded, so a title can't pose as an encoded word and show a different subject. Resend gets the same cleaned subject.

## File Structure

| File | Purpose |
| --- | --- |
| **`service.go`** | `NewService`, `Service` + `Sender` / `Auditor` interfaces, `Silence` (demo mode: every send fails with `ErrSilenced`) |
| **`mail_service.go`** | `SendUserWelcomeEmail`, `SendPasswordResetEmail`, `SendNotification`, … |
| **`smtp_store.go`** | Encrypted settings CRUD and mail mode/transport |
| **`smtp.go`** | SMTP `Sender` implementation |
| **`message.go`** | `BuildMessage`: RFC 5322 headers, encoding, header-injection guard |
| **`resend_send.go`** | Resend `Sender` implementation |
| **`db_sender.go`** | Sender that picks SMTP or Resend from stored settings |
| **`model.go`** | Shared types |
| **`errors.go`** | Package errors |

## Usage (conceptual)

```go
mailService, err := mail.NewService(sender, auditLogger)
err = mailService.SendUserWelcomeEmail(email, userID, displayName, inviteURL, locale)
err = mailService.SendPasswordResetEmail(email, userID, displayName, resetURL, locale)
err = mailService.SendNotification([]string{email}, subject, body) // rendered by internal/notify
```

Admin API handlers under `/api/admin/settings/*` own persistence of credentials and mode switches; see `backend/internal/api/api.go`, `docs/dev/api-reference.md`, and `docs/ops/deployment.md`.
