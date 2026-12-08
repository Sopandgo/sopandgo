# Security Model

This document describes the security assumptions, guarantees, and limitations of
SOPandGO.

It is intended to help users understand **what the system protects against**, **what
it does not**, and **how responsibility is shared** between the software and the
organization operating it.


## Scope and intent

SOPandGO is designed as a **self-hosted internal tool** for managing SOPs within small
labs and research organizations.

Its security model focuses on:
- Preventing accidental or unauthorized access.
- Maintaining traceability of changes and acknowledgments.
- Allowing administrators to revoke access when team members leave.

It does **not** attempt to provide enterprise-grade security or replace institutional
IT infrastructure.


## Trust assumptions

SOPandGO operates under the following assumptions:

- The host system (server, VM, or workstation) is trusted and maintained by the
  organization.
- Administrators are trusted users with broad authority.
- Network access to the service is intentionally limited (e.g. internal network,
  VPN, reverse proxy).

If these assumptions do not hold, SOPandGO cannot provide meaningful protection.


## Identity and authentication

Users authenticate using locally managed credentials.

Key properties:
- **Invite-Only Registration:** Users are registered by admins, but passwords are set solely by the user via a one-time invite link. The link is emailed, or, when no email transport is switched on, shown to the admin to pass on over a trusted channel. Admins never see or handle user passwords.
- **Bootstrap admin:** On first boot with an empty database, a default `admin` / `admin` account is created and **must change password before other application features unlock**.
- **Local Storage:** User identities and roles are stored in the local database.
- **Secure Hashing:** Passwords are stored using cryptographic hashing (Bcrypt).
- **Dual-Token System:** The system uses short-lived access tokens (5 minutes) and server-tracked refresh tokens. Refresh tokens can be revoked by an admin.
- **Password Reset Tokens:** Resets are handled via high-entropy, one-time-use tokens, delivered the same way as invite links. These tokens are hashed in the database and deleted immediately upon use ("Burn-After-Reading").
- **Password change needs the current password:** Changing the password from account settings asks for the current one. Someone who finds a session left open on a shared PC cannot use it to lock the owner out. Reset links do not ask for it, because the one-time token already proves identity.
- **Brute-Force Protection:** Login, Password Reset, and the signed-in password change are protected by strict IP-based rate limiting to prevent credential guessing attacks. Password sign-in is also limited per account: after ten failed attempts at one email address, from any number of addresses, that account gets one more attempt a minute. Only failures count, and unknown email addresses are limited the same way, so the limit does not reveal which accounts exist. The trade-off is that someone who knows a user's email address can keep that user from signing in by sending wrong passwords. They cannot get in, and the user's sessions stay valid. Behind an outer reverse proxy, the limits apply per visitor only when the proxy is listed in `TRUSTED_PROXIES`; an address in that list can choose the address it is limited as, so list only the proxy.
- **Administrative Recovery:** Admins can trigger password resets.
- **Two-factor authentication:** Each user can add an authenticator app (TOTP, RFC 6238). When a second factor applies, the server asks for a code after a correct password, before it creates a session. A code is accepted once; replaying it fails. One password step opens at most one session, even if more valid codes are presented. Setting up, replacing, or turning off 2FA needs the current password. The TOTP secret is sealed with `SECRET_ENCRYPTION_KEY`, so 2FA cannot be turned on without that key, and a leaked database or backup alone does not reveal the secrets.
- **Organization policy (required second factor):** An admin chooses one of three levels under **Settings → General → Security**:

  | Level | Users without an app | Users with an app | Admins | Email codes |
  | --- | --- | --- | --- | --- |
  | **None** (default) | Password only | App code | App code if they set one up | Never |
  | **Email code or app** | Emailed code at every sign-in | App code or emailed code | Must set up an app | Normal users only |
  | **Authenticator app** | Must set up an app first | App code | Must set up an app | Never |

  Anyone can add an app voluntarily at any level. Only an admin who already uses an app can raise the level above none. The email level can only be chosen while an email transport is switched on. Accounts that must set up an app can only do that (plus change language, theme, or password) until they have one. Every change is audited as `two_factor_policy_updated`.
- **Email codes:** A 6-digit code mailed to the account's address (valid 10 minutes, one use, five tries, at most one send per minute, counted from the last send whether or not that code was used). The invite or reset link already proved that the user controls that mailbox, so no setup is needed. At the email level the second factor is "authenticator app **or** mailbox": someone with the password and access to the user's mailbox can sign in. Labs that do not want that choose the app level.
- **Why admins always need an app:** an admin's mailbox is the most valuable one to an attacker, the bootstrap admin has no real address, and an admin who signs in with an app can still change the policy if mail breaks.
- **If email stops working at the email level:** users without an app cannot sign in (the server refuses rather than letting the password alone through) until email works again or an admin lowers the level. Settings → Email warns about this before you switch email off.
- **Recovery codes (admins only):** Admins get 10 single-use recovery codes when they set up an app. Only SHA-256 hashes are stored. Codes stop working when the account is no longer an admin.
- **Admin reset for normal users:** Admins can reset a normal user's 2FA from **Admin → Users**; the user is signed out and sets it up again. Admin accounts cannot be reset there, so a stolen admin session cannot quietly strip another admin's second factor through the UI.
- **Rate limits on the second factor:** The code step uses the strict per-IP limiter plus a per-account limit, so guesses spread over many addresses still stop.

External identity providers (SSO, LDAP, OAuth) are **out of scope**.


## Break-glass recovery for admins

An admin who lost their password, authenticator, and recovery codes is recovered on the host, not in the web app. The operator opens a shell in the `sopandgo` container (for example the Coolify **Terminal**, or `docker compose exec`) and runs `./sopandgo recover-admin --email <email>`. In one transaction it removes the admin's second factor and recovery codes, sets a temporary password that must be changed at the next sign-in, reactivates the account, and signs out every session. Steps are in [deployment.md](../ops/deployment.md#locked-out-admin-break-glass).

- **No web route.** The command is part of the backend binary and has no HTTP endpoint. Nobody can reach it over the network, with or without an admin session.
- **Always audited.** Each reset writes `admin_break_glass_reset` in the same transaction as the change; if that audit write fails, nothing changes. Refused or cancelled runs write `admin_break_glass_failed`. Both carry the host name and OS user and enter the hash chain like every other event. The temporary password is never logged. Integrations subscribed to `break_glass_used` get an alert.
- **Admin accounts only.** Normal users are reset from **Admin → Users**.
- **Who can use it:** anyone with a shell in the container or write access to the data directory. That is already outside what SOPandGO defends (see below). The image runs Caddy, the SvelteKit server, and the Go API in one container, so code execution in any of them counts as host access: it could read `app.db` directly even without this command. Break-glass makes recovery possible and visible; it does not add a new boundary.


## Authorization and access control

Access to SOPs and administrative actions is controlled by **roles** and **scopes**.

- **Enforcement:** Authorization decisions are made server-side. Client-side state is never treated as authoritative.
- **Immediate account checks:** Deactivating a user or changing their role takes effect on the next API request. The server loads the account and rejects inactive users. It authorizes with the role stored in the database, not the role copied into the access token.
- **Auditability:** Every change to a user's role or status is logged in the audit trail.
- **Roles in practice:** `admin` has full tools (including audit log APIs). `approver` / `editor` / `viewer` cover the publish and read loop. `auditor` reads SOPs without signing them and reads the audit log (`audit:read`), with the same filters as admins. Auditors cannot open any other part of administration (sessions, users, settings, integrity, backups).
- **No per-SOP access control:** roles apply to the whole instance. Every signed-in user can read every SOP, including drafts, release candidates and rejected versions. There are no private SOPs.
- **Groups do not hide SOPs:** a group decides who *owes* a reader signature on the SOPs it is assigned to, nothing else. It does not restrict who can read an SOP, see it in the list, or sign it: everyone with reader access still reads and may sign every SOP. Do not use groups to keep a procedure from anyone. Only admins create groups and change their members; approvers and admins assign them to SOPs. Every such change is in the audit log ([ADR 5](../adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md)). Group names and an SOP's groups are visible to every signed-in user; member lists only to admins.
- **Approval does not require a second person:** an admin or approver can write a version, send it for review and approve it. The author and approver acknowledgments record who did each. Labs that require separate people must enforce that themselves.
- **Other users:** Responses outside user administration show other people by public fields only: id, display name and profile picture. Email, role, 2FA status and creation date appear only in user administration (`/api/admin/users`) and in each user's own `/api/auth/me`.
- **Archiving SOPs:** Only approvers and admins (`sop:sign:approver`) archive or unarchive an SOP, and archiving requires a reason that goes into the audit log. Archiving hides an SOP and blocks changes to its content and signatures on the server (new versions, reviews, reader signatures, asset uploads). Its tags, favorites and groups can still change, because they only help people find it and say who will owe it once it is back in use; group changes are audited. Archiving deletes no content, version, signature or audit record, and any signed-in user can still read the SOP. It is not a way to withdraw information from people who could already read it.
- **Profile pictures:** Each signed-in user may upload or remove their own picture. Uploads are type-checked (JPEG/PNG/WebP), size-capped (5 MB), and re-encoded to small JPEGs on disk. Any authenticated user can fetch another user's processed avatar the same way they can see display names in acknowledgment lists. Pictures are **not** a confidentiality boundary beyond the existing signed-in access model.


## SOP content

SOP text is Markdown, and what one author writes is shown to every reader.

- **Checked on the server:** a new version is refused if it contains raw HTML, if a link or image address is anything other than `http(s)://`, `mailto:`, a `#` fragment or an `assets/…` file, if an `assets/…` reference names no uploaded file, or if the text exceeds 10 MiB. The editor shows the same problems earlier, but the server decides.
- **Sanitized again on output:** the browser sanitizes the rendered HTML (DOMPurify) before showing it, and the PDF pipeline sanitizes it (bluemonday) before rendering. The bundled compose file runs Gotenberg with JavaScript disabled.
- **External images load from their host:** an SOP may embed an image by `http(s)` address. Each reader's browser then requests it from that server, which sees the reader's IP address. Upload the image to the SOP to avoid that.

These rules cover the Markdown of a version, not the files uploaded next to it.


## Session management

SOPandGO uses **short-lived access tokens** combined with **server-tracked login sessions**.
The system uses Platform-Agnostic Security Tokens (PASETO) instead of JWT, avoids common JWT footguns.

This allows for:
- **Session revocation:** Revoking a refresh session takes effect immediately for new access tokens. An access token that was already issued stays valid until it expires (at most 5 minutes), because those tokens are not stored on the server.
- **Per-device sessions:** Each login is its own refresh session. A user can log out that session, or sign out every other device from account settings. An admin can revoke every session for one user, or trigger a system-wide panic logout. The admin session list does not include refresh tokens.
- **No Sensitive URLs:** No sensitive identifiers are embedded in SOP content/assets. One-time invite/reset links are time-boxed and single-use.

## Outbound integrations

Admins may configure instance-level destinations (Slack Incoming Webhooks, Gotify, generic HTTP webhooks) under Settings → Integrations, and decide under Settings → Notifications which events go to each destination and to email.

- **Admin-controlled only:** webhook URLs, tokens and the webhook signing secret are stored encrypted in SQLite; the AES key stays in the environment (`SECRET_ENCRYPTION_KEY`). APIs never return decrypted secrets; a new signing secret is shown once, to the admin who made it.
- **Trust the destination:** anyone who can administer the instance can point notifications at an arbitrary endpoint. Treat that as equivalent to other admin powers (mail settings, user invites).
- **Private networks need a deliberate switch:** Gotify and the webhook refuse loopback, LAN, link-local and CGNAT addresses unless the channel's "allow private network addresses" switch is on. The check runs on the address actually dialled, so a DNS name that resolves to an internal address is refused too. This keeps a webhook pointed at an internet receiver from being turned against services on the server's own network. Gotify has the switch on by default because it usually lives on the LAN; Slack is not checked.
- **Receivers can verify the sender:** a webhook is signed from its first save (one set up before signing existed is flagged until an admin creates a secret), and every request then carries a Standard Webhooks HMAC signature over its ID, timestamp and body, so a receiver can reject forged or replayed requests. The delivery ID stays the same across retries, so duplicates can be dropped.
- **Best-effort delivery:** deliveries go through a queue and a worker, retried for about 15 hours, then marked failed. A failed delivery never undoes publish, promote or reject. Only the final outcome is audited (`notification_sent` / `notification_failed`), with a user ID or channel name as recipient, never an email address.
- **Least surprise for recipients:** notification email reaches only people the event concerns (approvers for a release candidate, the readers who owe a signature for a publish, the author for a rejection, admins and the optional ops address for alerts), and never the person who caused it. The worker checks again before each send, so a user deactivated or opted out in the meantime is not emailed. Publish notices and break-glass alerts cannot be switched off by the recipient.
- **Secrets stay out of errors:** a failed send is reported with the destination's scheme and host only. The Slack webhook path, Gotify token, webhook bearer and signing secrets are replaced before the error reaches the server log, the delivery log, the audit entry or the admin's test response, so the append-only audit chain never holds a credential. Gotify receives its token in the `X-Gotify-Key` header, not the URL. A redirect to another host is refused rather than followed, so no header or token reaches a server nobody configured.
- **User text can't steer the destination:** SOP titles, change summaries and reject reasons are escaped for Slack (no `@channel`, no injected links) and for Gotify's Markdown. In email, control characters in a subject become spaces and every address is checked, so a title can't add headers such as `Bcc`.
- **Not a bot platform:** Incoming Webhooks / HTTP push only — no OAuth Slack apps, slash commands, or interactive components.

## Error reporting

An admin can send unexpected errors to Sentry or GlitchTip under **Settings → Error reporting** (see [Deployment → Error reporting](../ops/deployment.md#error-reporting-sentry-glitchtip) and [ADR 0004](../adr/0004-error-reporting-configured-by-admins.md)). It is off by default and has no environment variable.

- **Admin-controlled and audited:** only admins can turn it on, change it, or send a test event. Each change is audited as `error_reporting_settings_updated`, each test as `error_reporting_test_sent`. The audit log records the DSN's host and project, not the DSN.
- **What is sent:** for the Go API, panics and 5xx responses (except 502, a failed service the admin configured, and 503); for the SvelteKit server, and for browsers when that separate switch is on, unexpected errors. An event holds the error type and message, the stack trace, the route pattern (`GET /api/sops/{sopID}`, `/(app)/sops/[id]`), the HTTP method and status, the SOPandGO version and the environment.
- **What is never sent:** names, email addresses, IP addresses, cookies, tokens, headers, request bodies, query strings, SOP content or breadcrumbs. The SDKs are configured to collect none of it, and every event is scrubbed again before it leaves.
- **What can still leak:** error messages and panic values are sent as they are. A message that includes an ID, a file name or a value the user typed sends it too. Treat the Sentry or GlitchTip project as holding operational data about the lab.
- **The DSN is public while reporting is on.** `GET /api/error-reporting/config` returns it without a session, because the SvelteKit server reads it there and browsers need it. A DSN only allows sending events to one project; anyone who can reach the instance can send noise to it.
- **Browser reporting** is a separate switch, off by default. When it is on, every page carries the DSN and browsers load the Sentry script and send their errors directly, so the Sentry or GlitchTip server sees each browser's IP address, as with any web request.
- **Kept across a restore:** restoring a backup keeps the running instance's settings, so a lab's errors never go to the project named in another instance's backup.
- **Not on the public demo:** the demo's admin area is read-only and its database is wiped at every start, so reporting can never be switched on there.

## Branding

Admins can set the organization's name, logo, and primary colour under **Settings → Branding**.

- **Public by design:** the sign-in page shows the name and logo, so `GET /api/branding` and `GET /api/branding/logo` need no session. Anyone who can reach the server can read the name, the colours, and the logo. Do not put anything confidential in them.
- **Images are re-encoded:** uploads must be PNG, JPEG, or WebP (at most 2 MB and 4096 pixels per side). The server decodes them and stores freshly encoded PNGs, so metadata and any non-pixel bytes are dropped. SVG is refused because it can carry script and the logo is served without a session. Responses carry `X-Content-Type-Options: nosniff`.
- **Readable colours:** a custom primary colour must reach 4.5:1 contrast against the theme's background; the server rejects anything else.
- **Name in emails:** the name replaces "SOPandGO" in invite, reset, sign-in code, and test messages. Line breaks and other control characters are rejected, so the name cannot add mail headers. A misleading name is an admin's choice, like any other admin power.
- **Attribution stays:** "Powered by SOPandGO" remains in the footer and sidebar.
- **Audited:** changes are logged as `branding_updated`, `branding_logo_updated`, `branding_logo_removed`, and `branding_reset` (back to every default; the event keeps the old values).

## Uploaded files

Anyone who can write SOPs (`sop:write`) can attach files of any type, and they are served from the same address as the app. The response decides what a browser may do with them (`backend/internal/api/handle_assets.go`):

- **Shown in the browser:** PNG, JPEG, GIF, WebP, AVIF and BMP images, and PDFs.
- **Always downloaded:** everything else, including HTML, XML and SVG, so an uploaded page cannot run as part of SOPandGO with the reader's session. SVG images still display inside an SOP.
- **No guessing:** the type comes from the file extension, never from the content, and responses carry `X-Content-Type-Options: nosniff`. Everything but PDFs is also sandboxed (`Content-Security-Policy: sandbox`), which stops the browser's PDF viewer and so is left off PDFs.

File contents are not scanned. A downloaded file is as trustworthy as the person who uploaded it.

## Scheduled S3 backups

Admins configure automatic backups to an S3 bucket under **Settings → Backup**. Each run uploads the same full archive as **Export**: the database (including password hashes and the audit log) and every SOP file.

- **Admin-controlled only:** the settings live in SQLite; the secret access key is encrypted with `SECRET_ENCRYPTION_KEY` and never returned. Leaving the credentials empty uses the server's own AWS credentials (for example an IAM role) instead.
- **Trust the destination:** an admin can point backups at any bucket, which sends a full copy of the data there on every run. Admins can already download the same archive with **Export**, so this is not a new power, but it is persistent and quiet. Every change is audited as `backup_s3_settings_updated` (without the secret); review it with the other admin events.
- **Restores do not redirect backups:** a staged restore keeps the running instance's S3 settings instead of the archive's, so restoring an old or foreign archive cannot change where backups go.


## Data integrity and auditability

SOPandGO assumes a "Trust but Verify" approach to the filesystem. While the application logic is trusted, the underlying filesystem state is considered potentially volatile (e.g., bit-rot, manual file edits, or external sync errors).

SOPandGO distinguishes between **content** and **metadata**:

- **Filesystem Storage:** SOP content and assets are stored as versioned files.
- **Database Metadata:** Metadata, acknowledgments, and audit events are stored in a database.
- **Integrity Verification:** For each SOP version, a content hash is recorded. The system can detect if files have been modified outside the application.
- **Tamper-Evident Audit Logs:** Audit logs are cryptographically linked using a SHA-256 hash chain. Any modification or deletion of a past log entry breaks the chain, making tampering detectable via built-in verification tools.
- **Referential Integrity:** Every database connection enforces foreign keys, so a new acknowledgment, lifecycle state or audit entry cannot point at a user, SOP or version that does not exist. Older releases enforced them on only one pooled connection, and SQLite does not re-check existing rows. At startup the backend logs a `WARNING` for each table that still holds such orphan rows. It does not repair them or refuse to start.
- **Proactive Verification of SOPs:** The Service Layer re-verifies SHA-256 hashes during retrieval of full SOP summaries and Audit Logs to ensure that what the user sees is exactly what was originally committed to disk.
- **On-Demand Checks:** Any signed-in user can re-check a single version or asset file from the SOP pages. The result is one of **verified** (hash matches), **hash mismatch** (hash differs), **missing** (file gone from disk), or **couldn't check** (the check itself failed). The check only answers for the SOP named in the request path; an asset or version from another SOP returns 404.
- **System Scan:** Admins can run a full scan at **Admin → Integrity** (`/admin/integrity`). It re-hashes every version and asset and verifies the audit hash chain. When audit anchoring is used, it also checks every anchor receipt (see below). Each run is written to the audit log, and a failed run sends `integrity_check_failed` to enabled integrations. The scan runs only when an admin starts it; nothing schedules it.
- **Personal data in the audit log:** sign-in events (successful and failed sign-ins, failed second-factor and current-password checks) record the visitor's IP address and browser (user agent), and failed sign-ins record the email address that was tried. Behind an outer proxy, the address is the visitor only when the proxy is listed in `TRUSTED_PROXIES`; otherwise it is the proxy's address. Like every audit entry, these cannot be edited or deleted later without breaking the hash chain. Labs that must account for personal data, for example under the GDPR, should cover the audit log in their records. Releases before this one stored the container's internal address (`127.0.0.1`) and `node` instead of the visitor's.
- **What the row hash covers:** rows written since migration v30 (hash version 2) cover the event type, entity type, entity ID, actor, payload, time, and the previous row's hash, as length-prefixed fields. Older rows (version 1) do not cover the entity type or the actor, so who performed an older action is not protected by the chain. Events that create a SOP version, add an asset, or record an acknowledgment carry the content hash of the file, so the chain also commits to SOP content.

## External anchoring of the audit log

A hash chain catches an edited row, but not someone who rewrites the database and recomputes every hash after the edit. With **Settings → Audit anchoring** switched on, a Time Stamping Authority (TSA) signs the newest chain hash at a set interval (RFC 3161). The receipt is kept on the server and copied to the S3 bucket from **Settings → Backup**. After that, a rewrite of anything before the newest receipt is detectable. An auditor can check this without trusting the server: see [Verifying audit anchors](../ops/verifying-anchors.md).

- **Off by default and admin-controlled.** Only the 32-byte hash leaves the server. Every switch-on, switch-off, and change is audited and sent to integrations (`audit_anchoring_changed`). Switching off first takes a final anchor.
- **The receipt copy in S3 is what protects you.** Anyone with a shell on the host can read `SECRET_ENCRYPTION_KEY` and therefore the S3 credentials. Unless the bucket has Object Lock or the key cannot delete, that person can also delete receipts. SOPandGO warns while the bucket reports no Object Lock.
- **The TSA is trusted.** Receipts must chain to the CA certificate pinned when anchoring was switched on. The admin confirms its fingerprint. Legal weight depends on the TSA: a qualified TSA under eIDAS gives the timestamp a legal presumption of accuracy in the EU. Any other TSA gives technical evidence. 21 CFR Part 11 does not require third-party timestamps; anchoring strengthens audit-trail evidence but is not a Part 11 control by itself.
- **The newest rows are not covered.** Rows written since the last anchor can still be deleted without trace. The interval (default one hour) sets that window.
- **Already-broken rows are frozen, not fixed.** If rows fail verification when anchoring is switched on, the admin must confirm them. They are recorded in an `integrity_baseline` event, and later scans report them as known.
- **Restores are explained, not hidden.** A restore replaces the chain. SOPandGO records the overwritten and the restored tip (`backup_restored`), alerts integrations, and anchors again. The scan then lists receipts that no longer match as *replaced by a restore* for a person to review.


## Public demo mode

`DEMO_MODE=true` runs an instance as a read-only public demo (see [Deployment → Demo mode](../ops/deployment.md#demo-mode)). It is for a public demonstration only, never for a lab's data.

What demo mode guarantees:

- **Writes are refused in the API, not only in the UI.** A guard in front of every route answers `403 demo_read_only` to anything but a read. The only writes it lets through are opening a demo session, refreshing it, signing out, and rendering a notification preview, which stores and sends nothing. A request sent straight to `/sopandgo/api/*` is refused the same way. The guard also covers routes added later, because it wraps the whole router.
- **Password sign-in is disabled.** Password login, both 2FA steps and password reset are refused, so the known demo passwords and `admin`/`admin` give no token. Visitors get a session only through the demo endpoint, which signs in one of three fixed accounts: the researcher (a viewer), the auditor, or the demo admin. It does not exist when demo mode is off.
- **The admin area is read-only.** The demo admin can open users, sessions, integrity and every settings page, and nothing in it can be saved. Under `/api/admin/*` the guard answers only the reads on its own list, each with its usual scope: settings return secrets masked, as they do on any instance, and the session list carries no addresses or browsers. The backup export (the whole database, password hashes included) and the audit evidence bundle stay refused for every role. A new admin read stays closed until it is added to the list. The integrity check re-hashes every file and writes an audit event, so it is limited to about two runs a minute per visitor address.
- **Visitors do not see each other.** Audit log responses replace IP addresses, browsers (user agents) and email addresses with `redacted`. Stored rows are unchanged, so the hash chain still verifies.
- **No outbound traffic from the server.** Mail and Slack, Gotify and webhook notifications are no-ops, whatever the stored settings say. The example destinations the seeder saves use `.invalid` hosts, which never resolve, and its delivery log is written without sending anything. If the operator configures Umami, visitors' browsers load its tracker and send it page views (paths without query strings or fragments) and two demo events.
- **Analytics stays on the demo.** The Umami variables are ignored unless demo mode is on, so a lab instance never loads analytics, whatever its environment says.
- **State lasts at most one reset cycle.** Every start wipes and reseeds the data directory. Demo sessions expire after 4 hours, so a leaked refresh token is short-lived even between resets.
- **A real instance is not wiped by mistake.** The seeder wipes only a data directory carrying the `.demo-instance` marker it wrote itself, and refuses to start on any other directory that holds data.

What it does not guarantee:

- Reads are open to anyone who reaches the demo, including every seeded SOP, PDF, audit event (redacted), the user list and the admin settings pages. Put nothing on a demo that should not be public, and configure no real SMTP, S3 or integration on it.
- The per-address rate limits see the visitor only when the outer proxy is listed in `TRUSTED_PROXIES`. Otherwise they see the proxy's address, and every visitor shares one limit.
- Demo mode does not limit read volume. Abuse protection beyond the session rate limit is the host's job.

## What SOPandGO protects against

SOPandGO is designed to reduce risk from:

- Accidental or unauthorized SOP modification.
- Missing or disputed Acknowledgment records
- Confusion regarding which SOP version was active at a specific time.
- Unauthorized viewing of internal SOPs
- Brute-force credential attacks.
- Undetected tampering of audit history: the hash chain detects edits, and with audit anchoring switched on, a rewrite of history before the newest TSA receipt is detectable too.

## What SOPandGO does NOT protect against

SOPandGO does **not** protect against:

- A compromised host operating system on the server.
- Malicious administrators or users with direct file/database access, although hash chained audit logs make this detectable. Without audit anchoring, such a person can rewrite the log and recompute the chain undetected. With anchoring, they can still delete rows written since the last anchor, and receipts in an S3 bucket without Object Lock.
- Someone with a shell in the container resetting an admin's sign-in with `recover-admin`. This is the intended recovery path; it is audited and alerted, not prevented.
- Physical access to the server.
- Institutional network breaches or 'Man-in-the-Middle' attacks between the client and the server. While the internal Caddy instance handles routing, end-to-end encryption depends on the operator correctly configuring external SSL/TLS termination.

It is **not** a hardened security application.


## Operational responsibilities

Operators of SOPandGO are responsible for:
- **Host Security:** Securing the OS and controlling physical/SSH access.
- **External SSL/TLS:** The container includes an internal Caddy instance for routing, an external reverse proxy is not included.
- **Data Persistence:** Operators must ensure the backend/data volume is correctly mounted to persistent storage. If the volume is lost, all audit logs and user identities are lost.
- **Backups:** Performing regular backups of both the filesystem data and the SQLite database.
- **Updates:** Applying software and security updates to the host and the container.


## Regulatory considerations

SOPandGO is **not validated** for use in regulated environments such as GMP, GLP, or ISO-certified processes. While it provides traceability and audit-friendly records, responsibility for regulatory compliance remains entirely with the organization.