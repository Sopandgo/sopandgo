# Architecture Overview

**SOPandGO** employs a **Layered Architecture** to ensure separation of concerns, testability, and maintainability.

## System Layers

The backend is strictly divided into three distinct layers:

1. **Transport Layer (`api` package):**
  * **Role:** Handles HTTP requests, parses JSON, and performs basic input validation.
  * **Behavior:** "Dumb" logic-wise, but Security-Smart. It enforces IP-based Rate Limiting (Token Bucket) and handles Proxy IP Resolution before calling the Service layer.


2. **Service Layer (`auth`, `sop`, `group`, `audit`, `mail`, `notify`, `backup`, `anchor`, `branding`, `errreport` packages):**
  * **Role:** The core brain of the application.
  * **Behavior:** Manages business rules, executes atomic database transactions, enforces concurrency locks, and calculates cryptographic integrity hashes.


3. **Data Access Layer (Private `store` functions):**
  * **Role:** Raw SQL execution.
  * **Behavior:** Completely hidden (private) within the service packages. It cannot be accessed directly by the API.

## Domain Model

The system is built around these core entities:

* **User:** A registered identity with an assigned role, status (RBAC), and `locale` (BCP 47 tag, default `en`).
* **Session:** A server-tracked record of an active login (Refresh Token).
* **Password Reset Token:** A hashed, time-boxed, single-use token used for user invites and password recovery.
* **Two-factor authentication:** `user_two_factor` holds each user's TOTP secret sealed with `SECRET_ENCRYPTION_KEY`; `two_factor_recovery_codes` (admins only) and `two_factor_email_codes` hold SHA-256 hashes. `app_settings.two_factor_policy` (`none`, `email`, `totp`) is the organization's required second factor. Details in `docs/dev/auth-architecture.md`.
* **SOP & Version:** An SOP is a logical container; a Version holds append-only Markdown content plus a lifecycle status (`draft` / `rc` / `published` / `rejected` / `superseded`). An approver or admin can archive the container. Archiving deletes nothing: the SOP stays readable, becomes read-only, and leaves the default list and signature tracking.
* **Acknowledgment:** A user's signature on one exact version, of type `author` (written when the version is created), `approver` (written by approve) or `reader`.
* **Tag:** Global label attachable to SOP containers; admins can deactivate tags. Tags only help people find SOPs.
* **Group:** A named set of people (`groups`, `group_members`) that decides who owes a reader signature on the SOP containers it is assigned to (`sop_groups`). An SOP without groups is owed by every reader. `group.Duties` / `RequiredReaders` is the only rule: signature coverage, each person's signature status and the publish email all ask it. A group never limits who can read or sign. See `backend/internal/group/README.md` and `docs/adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md`.
* **SOP favorite:** A private link between a **User** and an **SOP** (`sop_favorites` in SQLite). Used for bookmarks and list ordering; not shared between users.
* **Asset:** Immutable files (images/PDFs) linked to specific SOPs.
* **Audit Event:** A cryptographically linked, permanent record of a state change or significant system action.
* **Audit anchor:** An RFC 3161 receipt from a Time Stamping Authority for the newest audit hash (`audit_anchors`), also copied to the backup S3 bucket. Details in `backend/internal/anchor/README.md`.
* **Branding:** The organization's name, primary colours and logo (see [Storage Model](#storage-model)).
* **Mail settings:** `smtp_settings` holds provider host, port, username, from-address, and AES-GCM-encrypted password. Resend API key is stored similarly when that transport is selected. `app_settings` holds `mail_mode` (`smtp` or `manual_links`), `mail_transport` (`smtp` or `resend`), and `default_locale` (organization language for shared notifications, test messages, and PDF chrome). The encryption key is supplied only via `SECRET_ENCRYPTION_KEY`; configuration is edited in the admin UI. `users.locale` and `app_settings.default_locale` are plain text with no SQL allow-list, so a new language does not need a migration. Both columns are in SQLite and travel with backups.
* **Appearance:** `users.theme` is `light`, `dark`, or `system` (the default). Light uses the `sop-light` theme and dark uses `sop-dark` (both defined in `frontend/src/routes/layout.css`; see `docs/design/style-guide.md`). System follows the browser color scheme. The column is plain text with no SQL allow-list and travels with backups. Before sign-in, the navbar can set light or dark in a non-httpOnly `theme` cookie. With no cookie, appearance follows the system color scheme. After sign-in, `users.theme` applies and the cookie is ignored. Signed-in users can switch light, dark, or system from the avatar menu, which posts to the `/profile/settings` `setTheme` action. Account language, appearance, and password live at `/profile/settings`. `/profile` shows account details and training signatures. Profile pictures are uploaded from `/profile/settings` (the browser crops to a square JPEG, then the `uploadAvatar` and `removeAvatar` actions call `POST`/`DELETE /api/auth/me/avatar`); the browser displays them through the SvelteKit proxy `GET /api/users/avatar?user_id=…&size=sm|md&v=…`, which adds the session token and forwards to `GET /api/users/{userID}/avatar`.
* **Integration settings:** `integration_settings` holds Slack Incoming Webhook URL (encrypted), Gotify URL + token (token encrypted), and generic webhook URL + optional bearer and signing secrets (encrypted), plus per-channel on/off and private-network switches. Same encryption key as mail.
* **Notifications:** `notification_routes` (event × channel on/off), `notification_settings` (the ops address) and `user_notification_prefs` (emails a user switched off) decide who gets what. The `notify` package plans each event after its commit (release candidate, publish, reject, and ops alerts such as an S3 backup failure, a failed integrity check or an admin break-glass reset), writes one `notification_outbox` row per delivery, and a background worker sends them with retries. Email recipients come from the user table at plan time and are checked again before each send. See [`backend/internal/notify/README.md`](../../backend/internal/notify/README.md).
* **Error reporting:** `error_reporting_settings` holds one row: on/off, the Sentry or GlitchTip DSN (plain text, see ADR 0004), environment, and whether browsers report too. `internal/errreport` owns it and the running Sentry client; saving swaps the client without a restart. Details in `backend/internal/errreport/README.md`.
* **Backup:** Admin export/validate/staged restore; optional scheduled S3 uploads, configured in the UI and stored in `backup_s3_settings` (secret sealed with `SECRET_ENCRYPTION_KEY`); a staged restore keeps the running instance's S3 settings. Both background jobs, S3 backups and audit anchoring, run through `internal/schedule` (timing, retries with backoff, status, failure audit and notice) and reach the bucket through the `internal/objectstore` port.

## Routing & Proxy Model
To simplify the frontend's communication with the backend, we use a Reverse Proxy within the container (Caddy):

* **Traffic Routing:** An internal **Caddy** instance orchestrates traffic:
  * `/sopandgo/*`  Go Backend (Port 8080)
  * `/*`  SvelteKit Frontend (Port 3000)

* **Storage:** A hybrid model using **SQLite** for relational metadata and the **Local Filesystem** for versioned content (Markdown/Blobs). This also ensures that backups only require to copy the data folder.
  

## Concurrency & Safety Model

The backend guarantees data consistency through a strict **Concurrency Model**:

* **Connection settings:** `storage.Open` (and `storage.OpenInMemory` for tests) opens every pooled connection with foreign keys on, a busy timeout (`DB_BUSY_TIMEOUT`, default `5s`), and immediate transactions. These settings travel in the connection string, so the driver applies them to each connection it opens, not just the first.
* **Writes:** Every transaction holds SQLite's write lock from `Begin`, so writers serialize at begin, in this process and in maintenance commands run against the same database. A writer waits up to the busy timeout for another writer and then fails with a busy error. This is what keeps two concurrent saves from both becoming "Version 1".
* **Reads:** Plain queries outside transactions. In WAL mode they never wait behind a writer. Do not open a transaction just to read; it takes the write lock.
* **Auth lock:** `auth.Service` keeps a process-wide `sync.RWMutex` for read-then-write steps that still run without a transaction (see the comment on the field). The `sop` service has no such lock.
* **Atomic Transactions:** All complex operations (e.g., "Create SOP" or "Register User") are wrapped in a SQL Transaction.
* **Startup check:** After migrations, the backend runs `PRAGMA foreign_key_check` and logs one `WARNING` per table with orphan rows left by older releases. It keeps starting.
* **Rule:** If the Audit Log fails to write, the Data change is rolled back.

## Errors & Status Codes

* **Error kinds:** Domain modules mark the failures a client can cause with a kind from `internal/errkind`: `Conflict`, `NotFound`, or `Invalid`. The demo guard uses a fourth, `DemoReadOnly`. The message stays free text for people and never decides the status. A named error that a handler answers with its own JSON code (for example `sop.ErrSOPArchived` or `imageutil.ErrImageTooLarge`) also carries a kind.
* **Panics and server errors:** The outermost handler, around the demo guard and the router, is the `errreport` middleware. It recovers every panic (logged with a stack trace, answered `500 {"error":"internal"}`) and, while an admin has error reporting on, sends panics and 5xx responses other than 502 and 503 to Sentry or GlitchTip, named by route pattern only.
* **One mapping:** For errors that carry a kind, the HTTP module maps kind to status in one place (`kindStatus`): conflict → 409, not found → 404, invalid → 400, demo read-only → 403. Handlers still choose the response body, and no handler picks a status from error text. Named errors without a kind (backup, mail, two-factor and a few others) keep their explicit statuses in their handlers.
* **Duplicates:** `storage.IsUniqueViolation` reads SQLite's extended result code to detect a UNIQUE or PRIMARY KEY violation, never the message.


## Identity & Security Model

The architecture uses a **Stateless/Stateful Hybrid**:

* **Invite-Only Flow:** Users are created with "unknowable" random passwords. Access is granted solely via email invites containing a secure token.
* **Stateless Access:** PASETO tokens are verified by the API without database lookups for speed.
* **Stateful Control:** Refresh sessions can be revoked immediately. Deactivation and role changes apply on the next API request. An access token already issued remains valid for at most 5 minutes after a session revoke.
* **Brute Force Protection:** The API layer employs a Rate Limiter with strict policies for Auth endpoints and relaxed policies for general API usage.
* **Second factor:** When a second factor applies (the user has an app, or the policy sends them email codes), sign-in takes two steps: password, then a TOTP, emailed, or recovery code. Admins choose the organization's required level.
* **Public branding:** `GET /api/branding` and `GET /api/branding/logo` need no session, because the sign-in page shows the organization's name and logo. They return nothing that is not shown on that page.
* **Public error-reporting config:** `GET /api/error-reporting/config` needs no session. It returns `{"enabled": false}`, or, while an admin has error reporting on, the DSN, environment, release and whether browsers report. The SvelteKit server reads it (cached for 60 seconds) to report its own errors and to tell browsers. A DSN only allows sending events (ADR 0004).
* **Host-only recovery:** `./sopandgo recover-admin` (a subcommand of the backend binary, no HTTP route) resets a locked-out admin and writes the audit entry in the same transaction.

## Storage Model

* **Database (SQLite):** Stores relational data—user profiles, session status, audit logs, SOP metadata, tags, acknowledgments, and **`sop_favorites`** (user ↔ SOP bookmarks with composite primary key).
* **Filesystem:** Stores raw Markdown files and binary assets.
* **Branding:** One `branding` row in SQLite holds the organization's name, the two primary colours, and the processed logo PNGs (BLOBs), so backups carry it without extra files.

### Branding

The root `+layout.server.ts` loads branding on every request through `frontend/src/lib/server/branding.ts`, which caches it in the SvelteKit process for 60 seconds; the Branding tab clears the cache after each save. `Navbar`, `AppSidebar`, `Footer`, and the root layout read `page.data.branding`. The logo is served same-origin by `routes/branding/logo/+server.ts`, a public proxy to the backend. A primary colour becomes a `<style>` block that overrides `--color-primary` and `--color-primary-content` per theme. The backend only accepts `#rrggbb` values with at least 4.5:1 contrast against that theme's `base-100`, and the frontend checks the format again before writing the style. In emails and notifications, `{app_name}` in the backend catalog is filled with the organization's name (`i18n.SetAppName`, set at startup and after every change).

## Languages

The interface ships in English (`en`, the fallback), German (`de`), French (`fr`), Spanish (`es`), Portuguese (`pt`), Chinese (`zh`), Italian (`it`), Dutch (`nl`), Polish (`pl`), Japanese (`ja`), Korean (`ko`), Turkish (`tr`), Swedish (`sv`), Czech (`cs`), and Slovak (`sk`). Signed-in pages use `users.locale`. Public pages set the locale cookie from the navbar language menu; resolution is that cookie, then `Accept-Language`, then English. Emails use the recipient's locale. Slack, Gotify, webhooks, and PDF chrome use `app_settings.default_locale`, because those outputs are shared. A PDF is generated once and is not re-rendered per reader.

SOP titles, Markdown, change summaries, reject reasons, tag names, and display names are stored as written and are not translated. Only the surrounding system sentences change.

Supported tags live in [`i18n/supported-locales.json`](../../i18n/supported-locales.json). The same list is embedded for the Go catalogs and must match Paraglide's `locales` in `frontend/project.inlang/settings.json`. Handlers reject any other tag. There is no locale prefix in URLs.

To add a language:

1. Append the BCP 47 tag to `i18n/supported-locales.json` and to the copy at `backend/internal/i18n/supported-locales.json` (a test fails if they differ), and to Paraglide's `locales`.
2. Add `frontend/messages/<tag>.json` and `backend/internal/i18n/messages/<tag>.json`.
3. Leave missing keys to fall back to English. Language pickers read the supported list and label each language in its own name. `lang` and `dir` on the document follow the active locale.

## PDF generation (backend)

When PDF export is enabled, the backend may convert Markdown to HTML and run it through **`bluemonday`** (HTML sanitizer) before sending markup to the PDF renderer (typically Gotenberg). That dependency may pull in smaller **indirect** packages (e.g. CSS parsing) via Go modules; they are expected and do not change the app’s public surface.

## Integrity Model

Integrity is verified via SHA-256 cryptographic hashes in two distinct ways:

1. **Content Integrity:** SOP versions and assets are hashed upon creation. This is automatically checked when retrieving a SOP version summary to detect disk tampering.

2. **Audit Integrity:** Audit logs are formed into a Hash Chain. The backend verifies the chain continuity on read to detect if logs have been deleted or altered. Each row records its `hash_version`. Version 2 (every row since migration v30) length-prefixes all columns, including actor and entity type (`backend/internal/audit/hash.go`).

3. **On-Demand Checks:** `GET /api/sops/{sopID}/versions/{versionID}/integrity` and `GET /api/sops/{sopID}/assets/{assetID}/integrity` re-hash one file. They return `{"hash_valid": bool}`, or a JSON error: 404 `version_not_found` / `asset_not_found` when the record does not exist or belongs to another SOP, 404 `file_missing` when the file is gone from disk, and 500 `integrity_check_failed` otherwise. `GET /api/admin/integrity` scans everything, audits the run, and notifies on failure.

4. **External anchoring (optional):** `backend/internal/anchor` timestamps the chain tip with an RFC 3161 TSA on an interval. It stores the receipt in `audit_anchors` and copies it to the backup S3 bucket. Before each anchor it verifies the rows written since the previous one (`audit.VerifySince`) and refuses to anchor a chain that changed. The admin integrity scan compares the chain with every receipt on the server and in S3. Admin routes are under `/api/admin/audit-anchoring` (settings, probe, run, evidence bundle). See [Verifying audit anchors](../ops/verifying-anchors.md).

## Audit Logging

All state-changing events (logins, password updates, role changes) are recorded.

* **Transactional:** State-changing actions commit their audit event in the same SQL transaction. Writes with no caller transaction (login, mail, notifications, startup, PDF artifacts) open their own transaction. Every transaction holds SQLite's write lock from begin, so reading the chain tip and inserting the next entry can never interleave with another writer, and concurrent writers cannot fork the chain. Lock waits are bounded by `DB_BUSY_TIMEOUT`; failures are reported to the application log.
* **Immutable:** The API prevents modification or deletion of logs.
* **Tamper-Evident:** Logs are cryptographically linked. Any modification breaks the hash chain, which the system can detect and flag. A rewrite that recomputes the whole chain is only detectable against external anchors.
* **Canonical Taxonomy:** `event_type` and `entity_type` are normalized to lowercase to keep filtering/reporting stable over time.
* **Optional Strict Mode:** With `AUDIT_STRICT_TYPES=true`, only known canonical audit types are accepted.


## SDK (Frontend)

The frontend communicates with the Go backend through a custom **TypeScript SDK**. This SDK centralizes authentication, error handling, and type safety, ensuring that the SvelteKit application remains decoupled from raw fetch calls.

### SDK Structure

The SDK is organized into domain-specific modules that mirror the backend service layer:

* **`auth`**: Handles login, logout, password updates, and session refreshes (sets HTTP-only cookies in SvelteKit).
* **`sops`**: Manages SOP containers, versions (including promote / approve / reject), summaries, acknowledgments, PDF download proxy, and **per-user favorites** (`favorite` / `unfavorite`, list filters `favorites_only` / `favorites_first`).
* **`tags`**: Creates/lists tags and attaches/detaches them on SOPs.
* **`groups`**: Lists, creates, renames and deletes groups (`GroupInUseError` lists the SOPs that block a delete), changes members, sets an SOP's groups, and reads the signed-in user's groups.
* **`assets`**: Handles binary file uploads, metadata retrieval, and integrity checks.
* **`branding`**: Reads the public name, colours and logo.
* **`admin`**: High-privileged operations including user management, session revocation, **audit log listing**, global integrity scans, audit anchoring, mail, security, branding, integration and error reporting settings, and backup export/validate/staged restore (`/api/admin/backups/*`) with the S3 schedule.

### Core Mechanisms

#### 1. Unified Client (`client.ts`)

All modules utilize a central `createClient` factory. This client automatically handles:

* **Base URL Injection**: Prepends the backend API path to all requests.
* **Authentication**: Automatically injects the `access_token` from cookies into the `Authorization` header for authenticated requests.
* **Content-Type Management**: Automatically stringifies JSON bodies and manages `FormData` boundaries for file uploads.
* **Error Guarding**: Catches connection failures and throws standardized `SERVICE_UNAVAILABLE` errors. On a read-only demo, a `403 demo_read_only` answer is thrown as `DEMO_READ_ONLY`, so form actions can say the control is disabled in the demo.

#### 2. Session Management (`auth.ts`)

Authentication state is managed via **HTTP-only cookies** to prevent XSS-based token theft:

* **Access Tokens**: Short-lived (5 minutes) for stateless API access.
* **Refresh Tokens**: Long-lived (7 days) for stateful session persistence.
* **Security Defaults**: Cookies are configured with `httpOnly`, `sameSite: 'lax'`, and dynamic `secure` flags based on the connection protocol.

### Usage Pattern

**Extra head tags:** `app.html` has a `%sopandgo.head%` placeholder that `hooks.server.ts` fills, server-side, with the demo's Umami tag (`$lib/analytics`, only in demo mode) and, while an admin has browser error reporting on, a `sopandgo-error-reporting` meta tag (`$lib/errorReporting`). `hooks.client.ts` reads that tag and only then lazy-loads `$lib/browserErrorReporting`; without it no Sentry code is loaded. The server's own unexpected errors go through `handleError` to `$lib/server/errorReporting`, which reads the configuration from `GET /api/error-reporting/config` (cached for a minute) and sends with `@sentry/core`.

The SDK is typically initialized in SvelteKit `hooks.server.ts` or `+page.server.ts` using the `createSDK` factory:

```typescript
// Example: Fetching an SOP Summary in a SvelteKit Loader
export const load = async ({ locals, params }) => {
    try {
        const summary = await locals.api.sops.getVersionSummary(params.id);
        return { summary };
    } catch (err) {
        // Handle standardized SDK errors (e.g., FETCH_SUMMARY_FAILED)
        throw error(500, "Could not load document");
    }
};

```

### Entry point (`/`)

There is no public landing page. The root route **`/`** only redirects: signed-in users go to **`/dashboard`**, everyone else to the sign-in form at **`/login`**. On a read-only demo (`DEMO_MODE`), visitors are already signed in and land on **`/sops`**. Pages that need a session also send signed-out visitors to `/login`.

### Home dashboard (signed-in landing)

The route **`/dashboard`** is the default post-login destination in the SvelteKit app. It loads signature status, recent publishes, and a favorites slice from the SDK, surfaces **All SOPs** (`/sops`), and deep-links pending acknowledgments to **`/sops/{id}/v/latest`**. Each request is settled on its own, so one failing API leaves an error in that card instead of failing the page. The greeting is computed in the reader's time zone: the page stores the browser's IANA zone in a non-httpOnly `tz` cookie (no security meaning; the draft editor's `editor_view` cookie works the same way) that the loader reads, and the browser's own clock takes over after hydration. Conceptual overview: `docs/concepts/home-dashboard.md`.

### Draft editor and preview (new SOP version)

The route **`/sops/[sop_id]/new`** composes:

* **`SopVersionEditor`** — publish form, required change summary, formatting toolbar (`MarkdownToolbar`) on the markdown textarea, a status line under it (draft checks and the shortcut hint), **Edit**, **Preview** and **Side by side** tabs (in that order; Side by side only from `xl`), and **Formatting help** next to the tabs (`FormattingHelp`). On an SOP's first version it also shows the start choices (`EditorStart`) in place of the empty textarea.
* **`SopEditorAssetSidebar`** — Word card, asset list, and **Upload file** (through `DraftEditor.upload`; see Uploads below). Each asset is a `ListRow` with a thumbnail (images) or a file icon, its kind, and whether the draft already uses it ("used in draft" / "not used yet", from `usedAssetIds` in `#lib/sopAssets.ts`, the same lookup as the preview). A visible button inserts it at the cursor: **Insert** for images (opens the image dialog with that file selected, so a caption is asked for) and **Link** for PDFs and other files (writes `[name](assets/…)` straight away). PDFs are never written as images. The Word card is hidden while the start choices show, because they offer Word import themselves. On a draft with text its button reads **Replace with Word document…**, converts the file, and asks through `ConfirmDialog` before replacing the whole draft; on an empty draft (after **Start typing**, or when the base text failed to load) the import fills it directly.

**Start choices (first version only).** An SOP with no versions opens with a panel in the textarea's place, inside the same bordered box: **SOP outline**, **Import from Word** (`.docx` → markdown, same conversion and errors as the sidebar), and **Start typing**. Clicking into the panel or typing a character also starts typing. `showStartChoices` (`#lib/markdown/draftStart.ts`) decides: first version, empty draft, not yet started, and no text came back from a failed publish (read from `form.content` directly, so the server render agrees). The textarea stays in the form underneath, hidden and not `required`, so Publish still posts `content`. The outline (`#lib/markdown/outline.ts`) is built from Paraglide messages, so each language gets its own headings: Purpose, Scope, Safety, Materials, Procedure, References. It starts at `## Purpose` with no `#` title heading, because the page shows the SOP title. Every place to fill in holds a hint (a quote, checklist item, step or bullet); draft checks warn while one is left (`outline_hint_left`). `backend/internal/markdown/testdata/outline.json` checks that the outline passes `markdown.Validate` and that goldmark (PDF) and marked (preview) render the same blocks. The outline and a Word import fill the draft through `replaceDraft` after the textarea shows, so Ctrl+Z takes them back.

**Formatting help.** A non-modal popover from a ghost button beside the view tabs. Each row shows what you type, what you get, and a button that runs the toolbar action (`run(action)` on `MarkdownToolbar`); **Table…** and **Link…** run the table and link actions, so they open the dialogs once the toolbar's `ontable` and `onlink` are set. Escape closes it and returns focus to its button. It is self-contained (translated, no links out), and its footer says HTML can't be used in SOPs. The rows live in `#lib/markdown/formattingHelp.ts`, whose test renders every example in every locale.

**Where the draft starts.** The loader (`#lib/server/draftBase.ts`, next to `assets.list`) fetches the text of the SOP's published version with `sops.getVersionSummary`, or of the newest version when nothing is published, and the textarea opens with it byte for byte. A small fix then shows up as a small change in the Changes view. Assets belong to the SOP, so `assets/…` references keep working. A line under the change summary names the source ("Based on version 3 (published)"). When a newer unpublished version exists (draft, release candidate, or rejected), its text is loaded too and one notice offers **Start from version 4 instead**, asking first if the person has already typed. An SOP with no versions opens empty, with the start choices below. If the fetch fails, the loader logs it and the editor opens empty with a warning; the page never fails over it. After a failed publish, the person's submitted text wins and the base is not loaded over it; the loader re-runs after an upload, but the page sets the draft from it only once.

**Formatting toolbar and shortcuts.** `MarkdownToolbar` sits on top of the textarea (they share a border) and is hidden with the rest of the Edit panel on the **Preview** tab; the textarea stays the form field, so Publish posts exactly its value. The toolbar writes markdown for the person: a heading menu with plain words (Section `##`, Subsection `###`, Minor heading `####`, Normal text; never a `#` title heading, because the page already shows the SOP title), bold, italic, strikethrough, bulleted, numbered and checklist lists, quote or note, decrease and increase indent, link, image, table, code and divider. Shortcuts on the textarea: Ctrl/Cmd+B, I, K (link), ] and [ (indent), and Enter continues a list (Enter on an empty item ends it). Shortcuts with Alt are ignored, because AltGr reports Ctrl+Alt and types `[` and `]` on many keyboards; Tab is never taken, so focus can always leave the textarea. Link (and Ctrl/Cmd+K) and Image open their dialogs through the component's `onlink` and `onimage` props; without them they insert a template with the placeholder selected (`[Link text](https://)`, `![Caption](assets/filename.png)`). `extraItems` adds buttons. Table opens a size picker (8 × 6, the header counts as a row) that inserts an empty table with the first header cell selected; its "More options…" calls `ontable`. All of the logic is pure and tested: `#lib/markdown/edits.ts` turns the text and selection into the smallest `Edit` (`from`, `to`, `insert`, new selection), `#lib/markdown/toolbar.ts` maps buttons and keys to those edits and holds the layout (which buttons stay on a phone), and `#lib/components/editor/applyEdit.ts` is the only code that writes an `Edit` into the textarea.

**Link and image dialogs.** `LinkDialog` and `ImageDialog` (on the shared `EditorDialog` shell, a native modal `<dialog>` like `ConfirmDialog`) write links and images so nobody has to remember `[text](url)` or `![alt](assets/x.png)`. The link dialog has **Text to show** (filled from the selection), **Link to** (Web page, Email, Attached file) and the address, checked as the person types with the server's rules (`checkLinkTarget`, the mirror of `checkDestination`): a relative path or a disallowed scheme disables Insert and says why, a missing scheme offers **Add https://**, and an email address typed as a web page offers an email link. There is no "Section of this SOP" choice, because neither `marked` nor goldmark gives headings ids. The image dialog shows the SOP's uploaded images as a gallery with **Upload new…** (`uploadDraftAsset`, a `fetch` to the page's `?/upload` action that then reloads `assets`, so typed fields keep their text), and a **Caption**, which becomes the alt text and the figure caption; an empty caption warns but doesn't block. With the cursor in an existing link or uploaded image, the dialogs edit it and rewrite only the part that changed (an unchanged confirm leaves the text byte for byte). Both have a secondary **Copy** button that puts the text on the clipboard instead. The draft check "Image has no caption" opens the image dialog on that image. File names are written with `assetHref`, which percent-encodes them like `encodeURIComponent` and also encodes `(` and `)`, because the server's asset-reference check (`sop/validate.go`) ends a reference at the first `)`. The logic is in `#lib/markdown/links.ts` (tested against `policy_cases.json`).

**Insert path.** The page creates one `DraftEditor` (`#lib/components/editor/draftEditor.svelte.ts`) and hands it to the editor, which binds its textarea to it and shows the dialogs, and to the sidebar, which inserts without owning the textarea. `openLink(state)`, `openImage({ fileName, state })`, `insertAsset(fileName)` (image → dialog, anything else → link) and `insert(state => edit)` all end in `applyEdit`, after `reveal()` shows the textarea (it leaves the start choices and the Preview tab), so Ctrl+Z undoes them. A dialog remembers the selection it was opened on; `closeDialog(edit?)` closes it first (the textarea is inert while a modal is open, and `execCommand` needs focus) and then applies the edit there, or on Cancel puts focus and the selection back. Anything that inserts from inside another modal must close it first for the same reason: the page's side-by-side assets drawer closes before a sidebar row's Insert or Link runs.

**Uploads.** Every upload in the editor goes through `DraftEditor.upload`, which calls `uploadDraftAsset` (a `fetch` to `?/upload`, then `invalidateAll`, so `assets` refreshes): the sidebar's **Upload file** button, a pasted screenshot and a dropped file. None of them submits a form, so `form` is left alone and the typed "What changed" text stays; that field is also local state that only a failed Publish (which sends the summary back) overwrites. A failed upload's message (size, duplicate name, permission) is `DraftEditor.uploadError`, shown in the sidebar's error alert whichever path started it. The image dialog's **Upload new…** shows its error inside the dialog instead.

**Paste and drop** (`#lib/markdown/paste.ts`, wired to the textarea by `DraftPaste` in `#lib/components/editor/draftPaste.svelte.ts`, which `SopVersionEditor` creates). `classifyPaste` decides what a paste becomes, in order: image files with no text are a screenshot (Excel and Word also put a picture of the copied cells next to the text; then the text wins); tab-separated text with two or more columns on every line becomes a table (`fromTsv`, written by `serializeTable`); HTML with headings, lists, tables or emphasis becomes markdown (`pastedHtmlToSopMarkdown`); anything else, and every paste after Ctrl+Shift+V, is left to the browser. A converted paste goes in through `applyEdit` (a table or several lines as their own block), so one Ctrl+Z restores the text from before the paste, and a status line under the textarea offers **Paste as plain text instead**, which replaces exactly the inserted range with the clipboard's plain text (`pastedAsPlainEdit`; the offer goes once that range changes). A screenshot is renamed `screenshot-YYYY-MM-DD-HHmm[-n].png` (local time; `-n` when the SOP has that name in any case, because the server refuses duplicates), a placeholder line ("Uploading …") marks the spot during the upload (`DraftEditor.uploadAndInsert`), and then `![](assets/…)` replaces it and the image dialog opens on it to ask for a caption. A failed upload removes the placeholder. Images and PDFs dropped on the textarea upload under their own name and land where they were dropped (`caretPositionFromPoint`, else the cursor): images as an image, PDFs as a link. Other file types are refused with a message in the sidebar's alert.

**HTML to markdown.** `#lib/markdown/htmlToMarkdown.ts` holds the one turndown setup (`htmlToSopMarkdown`) used by Word import (`mammothHtmlToSopMarkdown` in `#lib/utils/importDocxToMarkdown.ts`, after it swaps images for placeholders) and by paste. Every heading moves down one level (Word's Heading 1 or an `<h1>` becomes `##`, `<h2>` becomes `###`, capped at `######`), so neither path writes a `#` title heading; a Word title that repeats the SOP title is still caught by the `title_repeated` warning. Its output must pass `markdown.Validate`: tables are always written as pipe tables (never turndown's kept HTML), and text that looks like a tag (`<br>`) is escaped as `\<`. For paste, `pastedHtmlToSopMarkdown` first cleans the clipboard HTML: it drops styles and images (a pasted image is not an uploaded file), keeps only links the server allows (`checkLinkTarget`; others keep their text), unwraps the bold wrapper Google Docs puts around everything and reads its bold and italic spans, turns Word's `mso-list` paragraphs into lists (one level), and writes each table through `fromHtmlTable`. HTML without structure returns null, so plain sentences paste as plain text. As a last guard, output that the draft checks would flag as raw HTML is not used.

**Undo.** `applyEdit` selects `from..to` and calls `execCommand('insertText')` (or `delete`), which keeps the browser's own undo stack, so Ctrl+Z takes back one toolbar action at a time. `execCommand` is deprecated but still supported, and it is the only way to keep native undo in a textarea. When it is missing, does nothing, or the textarea can't take focus (it is hidden), `applyEdit` falls back to `setRangeText` plus an `input` event, so `bind:value` still updates but that step can't be undone. Replacing the whole draft (switching versions, Word import) goes through `#lib/components/editor/replaceDraft.ts`, which is `applyEdit` over the full range.

Draft markdown is **`bindable`** from the page into **both** components so Word import and the textarea always share one source of truth. Submitting the editor creates a **draft** version (`createVersion`); promote and approve on the version page complete publishing.

**Tables** (`TableTools` under the toolbar, logic in `frontend/src/lib/markdown/tableEditor.ts` over the GFM model in `tables.ts`). When the cursor is in a table (`tableAt`), a bar shows its size and offers **Edit table…**, **Tidy columns** (pads the cells so the pipes line up) and **Row below**. **`TableDialog`** edits a table as a grid of inputs: the first row is the header, rows and columns can be added and deleted, each column has an alignment, arrow keys, Enter and Tab move between cells, and a block of cells pasted from a spreadsheet or Word spreads across the grid. Line breaks in a cell become spaces, with a notice. It opens from the bar, from the toolbar's "More options…" (inserting a new table when the cursor is not in one) and from the draft checks' **Edit table…** on a ragged table. Update replaces only that table's lines through `applyEdit`, so one Ctrl+Z undoes it. Update without changes leaves the text byte for byte as it was, however the table was spelled. A table with rows of the wrong length is written out again on Update: short rows get empty cells, and cells beyond the header's columns (which no renderer shows) are listed in the dialog and removed.

**Preview** uses the same **`MarkdownRenderer`** component as the immutable version viewer (its logic is `renderSopMarkdown` in `#lib/markdown/renderSop.ts`): identical markdown pipeline, `assets/…` resolution against the loaded asset list (images become figures; links to an uploaded file, such as a PDF, point at `/api/assets/download?id=…`, which `sanitizeSopHtml` allows on `<a>` as on `<img>`), and **`sanitizeSopHtml`** before `{@html}`. Below the `xl` breakpoint the UI uses DaisyUI **tabs** (one visible pane), because a split inside the two-thirds main column would squeeze both the source and the preview.

**Side by side** (from `xl` only). From `xl` (1280 px) there is room for both, so a third tab shows the source on the left and the preview on the right, each scrolling on its own. While it is chosen the editor card spans the full grid width, and `SopEditorAssetSidebar` moves into a drawer: a native modal `<dialog>` (`modal-end`, focus stays inside, Escape closes it) opened by the toolbar's **Assets (n)** button (`extraItems` with `xlOnly`). The page declares the sidebar once as a snippet and renders it in the grid column and in the drawer, so both get the same props. The preview scrolls to the block that holds the caret: `#lib/markdown/previewBlocks.ts` maps the caret offset to marked's top-level token, and `MarkdownRenderer` (with `blockIdPrefix`) renders token by token and puts an `id` on the first element of each block (`id` already passes `sanitizeSopHtml`, and the output is otherwise marked's own HTML). It scrolls only when that block is out of view; this is not two-way scroll syncing. The preview keeps its 200 ms debounce. The choice between Edit and Side by side is remembered per browser in a non-httpOnly `editor_view` cookie (`#lib/editorView.ts`, same attributes as `tz`; no security meaning). Choosing Preview is not remembered. The loader reads the cookie, so the page renders in the right layout without a jump. The server can't know the screen width, so every side-by-side class is `xl:`-prefixed: below `xl` a `split` cookie has no effect, the Side by side tab is hidden, and the layout is Edit.

**Draft checks** (`DraftChecks` under the textarea, logic in `frontend/src/lib/markdown/checks.ts`) list problems by line while the person types, on the same 200 ms debounce as the preview and only while the source is shown (**Edit** or **Side by side**). Blocking checks bring the server's rules forward: raw HTML, link and image addresses (`checkLinkTarget` in `links.ts` mirrors `checkDestination`, including bare email addresses, which goldmark sees without `mailto:`), the 10 MiB size limit, and `assets/…` references with no exactly matching uploaded file (the asset check in `backend/internal/sop/validate.go`). Their codes match `PolicyError.Code`. Warnings cover PDFs written as images, images without a caption, table rows whose cell count differs from the header, starter-outline hints left in the text, and a first heading that repeats the SOP title. Publish with blocking checks stops in the browser (`use:enhance` cancel), shows one error alert and moves focus to the list; the button stays enabled. The checks are advisory: the server still validates every draft, and anything they miss surfaces as the server's error on Publish. **`backend/internal/markdown/testdata/policy_cases.json`** lists example documents with the server's code (or `null`); `validate_test.go` and `checks.test.ts` both read it, so a policy rule changed on one side fails the other side's tests.

### Integrity Integration

The SDK provides direct access to the system's **Integrity Model**:

* **Automatic**: The `sops.getVersionSummary` method (and admin audit list responses) return `hash_valid` as verified by the Go backend.
* **On-Demand**: `sops.checkIntegrity(sopId, versionId)` and `assets.checkIntegrity(sopId, assetId)` re-check one file and throw `SdkHttpError` on failure; `admin.checkIntegrity()` runs the system scan.
* **UI**: Pages call these through SvelteKit form actions, not a JSON proxy. `#lib/server/integrityActions` provides `verifyAsset` and `verifyVersion` for the `/sops/[sop_id]` pages, and `#lib/integrity` maps results to `verified` / `mismatch` / `missing` / `unavailable`. `IntegrityCheck.svelte` posts to those actions with `use:enhance` and also works without JavaScript. `/admin/integrity` runs the system scan through its own `?/run` action.

---
