# 1. The demo's read-only guarantee is enforced in the Go API

Status: accepted (2026-11-19), amended (2026-12-06): visitors can read the admin area as a demo admin

## Context

The public demo (`DEMO_MODE=true`) lets anyone on the internet use SOPandGO without signing in. Every seeded account has a known password, and every instance has `admin`/`admin` until the first sign-in. Caddy exposes the Go API directly under `/sopandgo/*`, past the SvelteKit app. A lock that lives only in the UI, such as hidden buttons or SvelteKit actions that refuse, would stop nobody who calls the API with `curl`.

## Decision

The Go API enforces read-only on its own. A demo guard wraps the whole HTTP router in the API constructor, so `Serve()` and the tests run the same handler. It lets reads through, answers `/api/admin/*` only for the reads on its own list, and allows only four writes: opening a demo session, refreshing it, signing out, and rendering a notification preview (a POST that stores and sends nothing). Everything else gets `403` with the error kind `DemoReadOnly` and the code `demo_read_only`. Password sign-in, the 2FA steps and password reset are among the refused writes, so no token for an admin, editor or approver can be obtained.

The frontend only explains: it shows write controls disabled, with a tooltip, and turns the `demo_read_only` code into a readable message.

### Amendment: a read-only admin (2026-12-06)

Much of what SOPandGO does is only visible in the admin area: notification routing, integrity, anchoring, backup and the users' roles. With the area closed, the demo could not show it. A third demo account, `admin@demo.local`, can now be opened from the banner. It changes nothing about writes: the guard refuses them before routing, whatever the token's role.

The admin reads are an allowlist (`demoAdminReads`), not "every admin GET", so a later admin read that leaks or writes is closed until someone adds it on purpose. Two reads stay off it: the backup export, which is the whole database with password hashes, and the audit evidence bundle, a download that audits itself. The integrity check is on it, because it is one of the things worth showing, but it re-hashes every file and appends an audit event, so the guard limits it per visitor address. Every settings read already returns secrets masked, and the session list holds no addresses or browsers, so no visitor data is exposed beyond what the audit log redaction already covers.

To give the area something to show, the seeder also stores example settings, and the notification service in a demo still plans and previews from them: only queueing and sending are silenced. Before, every channel was skipped as "demo mode", which made the routing table and the preview empty.

## Consequences

- Routes added later are refused in demo mode by default, because the guard sits in front of the router and works from an allowlist. The API tests walk the route table, so a new write route is covered without editing a list.
- Admin reads that write (the integrity scan audits itself) or leak (the backup export) are covered by the same rule, without special cases.
- The demo session endpoint is a password-free sign-in path. It exists only when demo mode is on, maps to three fixed accounts, and a test asserts it is `404` otherwise.
- The API tests keep their own copy of the admin read list, so a route added to the guard's list without the test's fails the write sweep.
