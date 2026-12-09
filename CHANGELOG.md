# Changelog

All notable releases of SOPandGO are documented here. The project follows semantic versioning for tagged releases from **1.0.0** onward.

## 1.6.0

Groups decide who has to sign which SOP, so a lab with several teams no longer asks everyone to sign everything.

- **Groups.** Admins create groups under **Admin → Groups** and choose their members, on the group's page or in Admin → Users. Approvers and admins choose an SOP's groups on its page. Only the members of those groups then owe a signature on the published version and receive the publish email. An SOP without groups is owed by every reader, as before, so nothing changes until someone assigns a group to an SOP.
- **Groups never hide an SOP.** Everyone with reader access can still read and sign every SOP. Signature coverage lists a signature from someone who does not owe it under "Signed, not required". Auditors and deactivated accounts can stay in a group, but they owe nothing.
- **Changes apply at once and are audited.** A new member owes the group's published SOPs straight away. Someone who leaves owes nothing more, and the signatures they gave stay. Groups belong to the SOP, not to a version, so changing them never needs a new version or a new signature. The audit log records every change to a group, its members and an SOP's groups, with group names.
- **Warnings before no one owes an SOP.** The SOP page says how many people owe it, and the picker shows that number before you save. Before you remove the last person who can sign from a group that SOPs in use have, SOPandGO asks you to confirm, both on the group's page and in Admin → Users. A group cannot be deleted while an SOP in use has it. The approve panel shows who will be asked to sign after publishing, and the unarchive card shows the SOP's groups and how many people will owe it.
- **What each person owes.** The dashboard and the welcome line count only the SOPs a person owes. The profile lists those SOPs first, then "Other SOPs you may sign", then the person's groups. A **Required for me** toggle in the SOP library lists the published SOPs you owe and have not signed yet, the same SOPs the dashboard lists.
- **Writing or approving a version is not reading it.** The dashboard, the profile and **Required for me** counted the author and the approver of a published version as having signed it, while signature coverage listed them as unsigned. They now count reader signatures only, as coverage and the version page already did, so authors and approvers see the versions they still have to sign as readers.
- **Settings → Notifications.** Once a group exists, the publish row says it reaches up to N people, depending on each SOP's groups. The preview lists readers outside the SOP's groups as skipped.
- The sidebar's About heading and the labels that open and close the menu on phones are now translated. Twelve languages showed them in English.
- Long SOP titles stay readable on phones, because a status such as "release candidate" now sits below the title. When you add a member to a group, you can search people by name or email.
- The Go backend in the arm64 image is now cross-compiled instead of built under emulation. The resulting program is the same.
- The image runs Node.js 26 instead of 22, and Caddy 2.11.8.
- Dependencies are updated. The backend gets a newer SQLite driver (modernc.org/sqlite 1.64.0), AWS SDK for S3 backups, Resend client and golang.org/x/crypto 0.60.0. The frontend gets SvelteKit 3.5.0, Svelte 5.60.2, Vite 8.4.1 and isomorphic-dompurify 4.10.0. Dependabot now also watches the Go modules and the Docker base images, and CI checks the backend for data races and known vulnerabilities.

### Upgrading from 1.5.x

- Migration 34 runs on startup. Export a backup, then `docker compose pull` and `docker compose up -d`. There are no new environment variables, and `docker-compose.yml` is unchanged.
- Until an SOP has a group, everyone who can sign still owes it and still gets its publish email. Once you assign groups, people outside them no longer get the publish email for that SOP. Check who is in a group before you assign it to an SOP.
- Authors and approvers may see more SOPs to sign after the upgrade: the versions they wrote or approved but never signed as readers. Signature coverage already listed them as unsigned, so its numbers do not change.
- API clients: in coverage (`GET /api/training/coverage` and `GET /api/sops/{sopID}/training`), `signed` and `unsigned` now count only the people who owe the SOP. New fields: `signed_not_required`, `no_one_required`, and `required` on each row of `GET /api/auth/me/signature-status`. For SOPs without groups, the counts are unchanged. See [Groups](docs/dev/api-reference.md).
- To go back to 1.5.0 after migration 34 has run, restore the backup. Do not point 1.5.0 at the migrated database.
- A demo deployment (`DEMO_MODE=true`) reseeds on start and gets two example groups. A trial install that already has data keeps its SOPs and has no groups.

## 1.5.0

SOPs with several images show every one of them, and the public demo shows the admin area, read-only.

- **Images on busy pages.** The API allowed one visitor a burst of only ten requests. A page view costs the page's own loads plus two requests per image, so an SOP with a few figures could show its last image as broken. The burst is now 60. The limit of 20 requests a second stays.
- **Admin area on the public demo.** With `DEMO_MODE=true`, the demo banner switches to a third role, admin. The admin can open users, sessions, the audit log, integrity and every settings page, but cannot save anything; save, test, revoke and run controls are locked with a note. The notification matrix and preview show the real plan instead of a `demo_mode` reason, and still nothing is sent. The integrity check runs at most twice per 30 seconds per address, and the demo refuses request bodies over 64 KiB.
- **Example admin settings on the public demo.** The demo seeds notification routing, an ops address, an email a user switched off, and a deactivated user. With `SECRET_ENCRYPTION_KEY` set, it also configures SMTP, Slack and a signed webhook on `.invalid` hosts, with a delivery history that includes one failed Slack message. Without the key, those pages show their missing-key warnings instead.
- **Demo SOPs.** Each sample SOP has a figure, and most have new tables, such as a flowchart, a gel loading plan or an example log. Where an SOP has two versions, the additions are in v2, so the Changes view shows them. A `SEED_DEMO_DATA` trial gets them too. The two Creative Commons photos are replaced with drawings made for the project.

### Upgrading from 1.4.x

- There is no migration. Export a backup, then `docker compose pull` and `docker compose up -d`. There are no new environment variables, and `docker-compose.yml` is unchanged.
- A demo deployment (`DEMO_MODE=true`) reseeds on every start and picks up the new data. To show the example email and integrations, set `SECRET_ENCRYPTION_KEY` on the demo host. Behind a proxy, set `TRUSTED_PROXIES`, or every visitor shares one set of limits.
- A trial install that already has data keeps its seeded SOPs. The seeder only runs while `app.db` does not exist.

## 1.4.0

Authors can write SOPs without knowing Markdown, and admins decide on one page who hears about each event. Uploaded files can no longer run as part of SOPandGO.

- **Draft editor.** A toolbar, shortcuts and dialogs add headings, lists, checklists, links, images and tables. Pasted spreadsheet cells, formatted text and screenshots become Markdown, and images and PDFs dropped on the editor are uploaded. Wide screens can show the finished page beside the text. Problems that would stop publishing are listed by line while you type, and the editor does not send a version the server would refuse.
- **New versions start from the published text**, or from the newest version's if nothing is published, so the Changes view shows only what was edited. A new SOP's first version offers an SOP outline, a Word import, or an empty document. **Replace with Word document…** imports into a draft that already has text, after asking. Word and pasted headings start one level down, so they never add a second title.
- **Settings → Notifications.** One table decides which event goes to email, Slack, Gotify and the webhook. Each row says who its email reaches and how many people that is today. A preview lists every delivery and every skip with its reason, and shows the message in each language; **Send this to me only** tries it. A delivery log lists the last 90 days, with **Send again**. `sopandgo notify plan` prints the same plan from a shell.
- **More email.** Approvers are told when a release candidate waits for review, with a link to its changes. Authors are told when their version is rejected, with the reason. Admins and an optional ops address get alerts: break-glass use, a failed integrity check, a failed S3 backup, audit anchoring failing or changing, and a restore. Readers still get the publish notice. Nobody is emailed about their own action, and each email is in the recipient's language.
- **Users choose their emails** under Account settings. The publish notice and the break-glass alert cannot be switched off. Admin → Users shows what each person switched off.
- **Queued delivery.** Approving, promoting and rejecting no longer wait for email or a slow channel. A worker sends each delivery and retries a failure after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours. Restoring a backup cancels deliveries still waiting from before it. Only the final outcome goes to the audit log, keyed by user ID, never by email address.
- **Signed webhooks.** The webhook body gains a stable `id`, `schema_version`, `severity`, and the instance's origin and name; existing fields are unchanged. A new webhook gets a Standard Webhooks signing secret on its first save, shown once. After a rotation the old secret keeps signing for 24 hours. See [Outgoing webhook](docs/dev/api-reference.md#outgoing-webhook).
- **Slack and Gotify.** Slack gets a formatted message with a button to the SOP. Gotify gets a priority by severity (critical 9, warning 7, info 5), and tapping the notification opens the SOP.
- **Uploaded files (security).** Any file type can be attached to an SOP, and an uploaded HTML or SVG file could open on SOPandGO's address with the reader's session. Now only images and PDFs open in the browser, and everything else downloads. This covers files uploaded before the upgrade. Links in an SOP to an attached file, such as a PDF, now open it.
- **Notification secrets (security).** A failed send names only the destination's scheme and host. The Slack webhook path, Gotify token, webhook bearer token and signing secret no longer reach the server log, the audit log or the test reply. Gotify receives its token in a header instead of the URL, and redirects to another host are refused.
- **Private networks.** Gotify and the webhook refuse localhost and LAN addresses unless the channel allows them. Gotify allows them by default, since it usually runs on the LAN.
- **Well-formed email.** Messages carry From, Date, Message-ID and UTF-8 encoding, so text in every language arrives intact and is less likely to be marked as spam. An SOP title can no longer add email headers, or mention `@channel` in Slack.
- Settings → Error reporting shows its breadcrumbs. Email notifications sit with the other preferences in Account settings, and the audit log has its own section in the sidebar.
- Frontend dependencies are updated, including SvelteKit 3.4.1, isomorphic-dompurify 4.9.0 and Paraglide 3.

### Upgrading from 1.3.x

- Migration 33 runs on startup. Export a backup, then `docker compose pull` and `docker compose up -d`. There are no new environment variables, and `docker-compose.yml` is unchanged.
- **With an email transport on, more email goes out.** After the upgrade, email is on for every event, so approvers, authors and admins start receiving the emails above. Open Settings → Notifications and switch off what your lab does not want. Slack, Gotify and the webhook keep the events they had.
- **Check the From address** under Settings → Email. It must be one valid address, such as `noreply@lab.example` or `Lab <noreply@lab.example>`. An older saved value that is not makes every send fail until you correct it and save.
- **Webhooks set up before 1.4.0** stay unsigned and can still reach private network addresses, so they keep working. Their card says so. Create a signing secret and give it to the receiver, and switch private addresses off if the receiver is on the internet.
- The integration settings endpoints ignore the `events` list they used to take. Routing is set with `PUT /api/admin/notifications`.
- To go back to 1.3.1 after migration 33 has run, restore the backup. Do not point 1.3.1 at the migrated database.

## 1.3.1

A second SOPandGO on the same server can start. Coolify no longer publishes host port 8087, which the first instance already holds.

- The host port moves to `docker-compose.override.yml`. A local `docker compose up` still opens 8087. Coolify runs `docker-compose.yml` alone and reaches the app on port 80 through its proxy.
- A lab and a demo on one machine no longer fail because port 8087 is already taken.

### Upgrading from 1.3.0

- No migrations. Export a backup, then `docker compose pull` and `docker compose up -d`.
- Copy `docker-compose.override.yml` as well as `docker-compose.yml`. A Coolify resource that reads the repository picks this up on the next deploy and stops publishing 8087. The proxy keeps serving the app. The domain's internal port is 80: leave `:8087` off the URL.
- A direct install keeps the published port when the override file is present.

## 1.3.0

Labs can anchor the audit trail with a timestamp authority, report server errors to Sentry or GlitchTip, and let auditors read the audit log. Sign-in limits and the audit log now see each person instead of the server itself.

- **Audit anchoring.** Under Settings → Audit anchoring, an admin can have a Time Stamping Authority (RFC 3161) sign the newest audit hash at a set interval. Receipts are copied to the S3 bucket from Settings → Backup. An auditor can check them without SOPandGO, using `docs/ops/verify_anchors.py`; see [Verifying audit anchors](docs/ops/verifying-anchors.md). Off by default.
- **Audit rows cover more.** New audit rows are hashed together with the entity type and the actor, so who did something is protected by the chain too. Existing rows keep their original hash and still verify.
- **Error reporting.** Under Settings → Error reporting, an admin can send server errors to Sentry or GlitchTip, and optionally browser errors. No users, IP addresses, cookies, headers, request bodies or query strings are sent. Off by default.
- **Auditors read the audit log.** The audit log moves to `/audit-logs` and is open to admins and auditors. `/admin/audit-logs` redirects there.
- **Viewers can sign published SOPs.** The version page now offers the reader signature to viewers, as the API always allowed. Before, viewers had no way to sign.
- **Per-person sign-in limits.** Every request from SvelteKit reached the API as `127.0.0.1`, so a whole lab shared one sign-in limit: a few wrong passwords from anyone could block everyone. Limits now apply per visitor address. Behind Coolify, Traefik or another reverse proxy, set the new `TRUSTED_PROXIES`; see [Behind a reverse proxy](docs/ops/deployment.md#behind-a-reverse-proxy).
- **Per-account sign-in limit.** After ten failed password attempts at one email address, from any number of addresses, that account gets one more attempt a minute. Successful sign-ins do not count. Someone who knows a user's email can delay that user's sign-in this way, but cannot get in.
- **The audit log records who signed in from where.** Sign-in events store the visitor's IP address and browser. Before, they stored `127.0.0.1` and `node`. Audit entries cannot be deleted without breaking the chain; labs that keep records of personal data (GDPR) should list the audit log. See the [security model](docs/concepts/security-model.md).
- **Audit log order.** Events written in the same moment, such as a publish and the supersede it causes, now list in the order they happened.
- **Co-workers' details.** Signature lists and other shared views send other users' names and pictures only, no longer their email address, role or two-factor status.
- **Database.** Every database connection enforces foreign keys and waits for a busy database. Set the wait with `DB_BUSY_TIMEOUT` (default `5s`). At startup, the log warns about each table with rows that point at missing records. It repairs nothing.
- **Version changes** answer `409` when the version is in the wrong state and `404` when it does not exist, not `500`. A draft can no longer be rejected.
- **S3 backups.** Saving the settings no longer contacts S3. A failed automatic backup is retried after 1, 2, 4… minutes. Slow notifications no longer hold up "Back up now".
- **Public demo mode** (`DEMO_MODE=true`) runs a read-only demo, as at [demo.sopandgo.com](https://demo.sopandgo.com). It wipes its data at every start. Never set it on a lab's instance; see [Demo mode](docs/ops/deployment.md#demo-mode).
- Frontend dependencies are updated, including the security fixes in DOMPurify 3.4.17 and undici 8.12.3, and SvelteKit 3.2.0.

### Upgrading from 1.2.x

- Migrations 30 to 32 run on startup. Export a backup, then `docker compose pull` and `docker compose up -d`.
- New variables only reach the container when your `docker-compose.yml` passes them. Copy the new `docker-compose.yml` from this release, or add the lines you need, such as `- TRUSTED_PROXIES=${TRUSTED_PROXIES:-}`. A Coolify resource that reads the compose file from the repository picks it up on the next deploy.
- Behind a reverse proxy: set `TRUSTED_PROXIES` (`private_ranges` for Coolify on a server of its own), then sign in and check that the audit log shows your own IP address.
- Rename `AUDIT_BUSY_TIMEOUT` to `DB_BUSY_TIMEOUT`. The old name still works and logs a deprecation warning. A `docker-compose.yml` from an older release sets `AUDIT_BUSY_TIMEOUT=5s` itself, so the warning appears until you replace that line.
- Demo data is now opt-in. A new install seeds demo users and sample SOPs only with `SEED_DEMO_DATA=true`; before, an unset value seeded them. Existing installs are not affected.
- Bookmarks to `/admin/audit-logs` still work; they redirect to `/audit-logs`.

## 1.2.2

Publishes the 1.2.1 sign-in fix. The v1.2.1 image was not published: compiling translations for the arm64 image timed out under emulation.

- The frontend is compiled on the machine that runs the image build. That output is copied into the arm64 image.

### Upgrading from 1.2.0

- No migrations. Export a backup, then `docker compose pull` and `docker compose up -d`. There is no 1.2.1 image.

## 1.2.1

Signing in on a local Docker install works when SOPandGO is published on a port other than 80.

No container image was published for this tag. Use 1.2.2.

- Caddy keeps the browser host and port when no outer proxy sets `X-Forwarded-Host`. A login at `http://localhost:8087` is no longer rejected as a cross-site form. Coolify and other proxies that send `X-Forwarded-Host` are unchanged.

### Upgrading from 1.2.0

- No migrations. Export a backup, then `docker compose pull` and `docker compose up -d`.

## 1.2.0

Labs can require a second sign-in factor, archive SOPs that are no longer used, and brand SOPandGO with their name, logo, and colour.

- Users can add an authenticator app. Under Settings → General → Security, an admin chooses the organization's required second factor: none (the default), an email code or an app, or an app only. Authenticator secrets are sealed with `SECRET_ENCRYPTION_KEY`. Admins receive recovery codes. A locked-out admin is recovered on the host with `./sopandgo recover-admin`, which has no web page.
- An approver or admin can archive an SOP that is no longer used. Archiving deletes nothing. The SOP stays readable and becomes read-only, and the SOP list shows it under Archived. Unarchiving restores it as it was.
- Admins set the organization name, logo, and colour under Settings → Branding. Empty settings keep the SOPandGO defaults. The logo is stored in the database, so backups carry it. The sign-in page shows the name and logo.
- The home dashboard lists each person's own pending signatures, recent publishes, and favorites. It no longer lists who else in the lab still needs to sign.
- Alerts use a status tint and border so they stay distinct from the page behind them.
- The Markdown sanitizer is updated (`isomorphic-dompurify` 4.5.0).

### Upgrading from 1.1.x

- Migrations run on startup. Take a backup before pulling, as with any upgrade.
- Sign-in stays password-only until an admin sets a two-factor policy. Raising the policy needs `SECRET_ENCRYPTION_KEY` and an admin who already uses an authenticator app. The email level also needs a switched-on email transport.
- Reset a locked-out admin from a shell in the container with `./sopandgo recover-admin`. See [Deployment](docs/ops/deployment.md#locked-out-admin-break-glass).

## 1.1.1

Publishes the 1.1.0 changes. The v1.1.0 image was not published: the Caddy apt repository returned HTTP 402 during the build.

- Install Caddy from the official `caddy:2.11.7` image instead of the Cloudsmith apt repository.
- New signed-in shell: a sidebar, breadcrumbs, and an avatar menu for profile, theme, and sign out. `/` opens the dashboard or the login page.
- Users can set a profile picture. It is included in backups, and the avatar falls back to initials.
- Admin settings are split into Email, Integrations, and Backup. Email transports can be turned off; manual invite links remain the fallback.
- Scheduled S3 backups, a connection test, and run-now live under Settings → Backup. The secret is sealed with `SECRET_ENCRYPTION_KEY`. A staged restore keeps the running instance's S3 settings.
- Admin → Integrity scans every version, every asset, and the audit chain.
- A rejection stores the reason. The version page shows who rejected the version, when, and why.
- Users change their own password with the current password, and can sign out their other sessions.
- Czech and Slovak join the interface languages.
- A second reader acknowledgment of the same version returns 409 instead of 500.
- With `SEED_DEMO_DATA`, a first boot seeds six sample SOPs covering tags, favorites, a draft, a release candidate, and signature states.
- Frontend updates clear the undici and DOMPurify security advisories.

### Upgrading from 1.0.x

- `BACKUP_S3_*` environment variables are no longer read. After the upgrade, set scheduled S3 backups again under Admin → Settings → Backup.
- Only `SECRET_ENCRYPTION_KEY` is read. The `SMTP_SECRET_ENCRYPTION_KEY` name is no longer accepted.
- SvelteKit no longer reads `ORIGIN`. The Go API still uses it for invite links and the public URL. CSRF uses `HOST_HEADER` and `PROTOCOL_HEADER`, which the bundled compose file already sets.
- Migrations run on startup. Take a backup before pulling, as with any upgrade.

## 1.1.0

No container image was published for this tag. Use 1.1.1.

## 1.0.2

Standalone audit writes no longer race under concurrent SQLite writers.

- Serialize audit writes that run without a caller transaction, and take SQLite's write lock before reading the chain tip, so concurrent writers cannot fork the hash chain.
- Bound lock waits with `AUDIT_BUSY_TIMEOUT` (default `5s`); timed-out or failed audit writes are reported in the application log.
- Document the behavior and env var for operators and developers.

## 1.0.1

The interface, emails, notifications, and PDF chrome now ship in English, German, French, Spanish, Portuguese, Chinese, Italian, Dutch, Polish, Japanese, Korean, Turkish, and Swedish. SOP titles and Markdown stay in the language the author wrote.

- Each user can set a preferred language. Admins set the organization language used for shared notifications and PDF chrome.
- Profile includes a light, dark, or system theme preference.
- The change-password and settings screens use a layout that fits smaller windows.

## 1.0.0

First stable release for self-hosted labs and small research teams.

### Included

- Authentication (PASETO access tokens + refresh sessions), invite-only users, and first-login password change for the bootstrap admin
- Role-based access control for admin, editor, approver, and viewer workflows
- SOP containers with immutable version content, draft → RC → published (or rejected) lifecycle, and superseded history
- Acknowledgments tied to exact versions; training coverage for who still needs to reader-sign
- Home dashboard: pending signatures, favorites, recently published feed
- Tags, favorites, change summaries, and line diffs between versions
- Asset uploads, Markdown editing, Word (`.docx`) import, optional PDF export via Gotenberg
- Audit dashboard with filtering; mail (SMTP / Resend or manual invite links); publish-notice emails
- Outbound integrations: Slack Incoming Webhooks, Gotify, and generic HTTP webhooks
- Backup export, validate, and staged restore; optional scheduled S3 backup uploads
- Docker Compose deployment with optional `SEED_DEMO_DATA` for local evaluation

### Explicitly not in 1.0

- Pending-acknowledgment reminder digests
- Lifecycle emails for RC / reject / archive (dashboard and training coverage remain the nudge surfaces)
- SSO / LDAP, multi-tenant SaaS, interactive chat bots, LMS / quizzes, or QMS / compliance claims

### Upgrading

From 1.0.0 onward, upgrades are intended to be forward-compatible: take a backup, pull the new image, restart, and let append-only database migrations run. Prefer tagged releases. See [Upgrading](docs/ops/deployment.md#upgrading).
