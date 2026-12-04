# SOPandGO

Website: [sopandgo.com](https://sopandgo.com) · Try the read-only demo: [demo.sopandgo.com](https://demo.sopandgo.com)

A self-hosted home for a lab's procedures: write them, review and publish a version, have people sign the one they read, and show later who signed what.

---

## What this is

SOPandGO keeps each **standard operating procedure (SOP)** as a versioned document with a clear history. It is for academic labs, core facilities, and early-stage research teams. It runs with Docker Compose on your own server, keeps its data in SQLite and plain files, and is open source under the MIT license.

- Version content is immutable. Publishing follows **draft → release candidate → published**.
- Acknowledgments are tied to an exact version, so a new version needs a new signature.
- The audit log is a hash chain, and recorded file hashes show when a version or attachment changed on disk.
- All data stays on the host unless an admin connects an outside service, such as email, S3 backups, a timestamp authority, or error reporting.

## What a lab does with it

### Write procedures

- Write without knowing Markdown. A toolbar and dialogs add headings, lists, checklists, tables, links, and images. Wide screens can show the finished page beside the text, and problems that would block publishing are listed by line while you type.
- Bring existing material along. Import a Word document, paste formatted text or spreadsheet cells and get headings, lists, and tables, or paste a screenshot or drop images and PDFs onto the editor.
- Start a new SOP from an outline. Start a revision from the published text, so the comparison shows only what you changed.

### Review, publish, and sign

- Send a draft for review. An approver publishes it or rejects it with a reason, and can see the changes line by line first.
- Read the published version in the app or download it as a PDF.
- The home page shows each person what they still need to sign, what was just published, and their favorite procedures.
- Find procedures by title or tag. Archive the ones no longer used: they become read-only, and nothing is deleted.
- Announce a new version by email. Send publish, review, and rejection notices to Slack, Gotify, or your own webhook.

### Show what happened

- Every version lists its signatures: who signed, when, and whether as author, approver, or reader.
- The audit log records sign-ins, lifecycle changes, and admin actions. An auditor role reads SOPs and that log without changing anything.
- One integrity check, run by an admin, re-hashes every version and attachment and verifies the audit chain.
- Optionally, a timestamp authority signs the audit trail at intervals, so a later rewrite can be detected. An auditor can [check those receipts without SOPandGO](docs/ops/verifying-anchors.md).

### Run it for your lab

- Invite people by email or with a link you pass on. Each person sets their own password. Five roles (admin, approver, editor, viewer, auditor) decide who drafts, who approves, and who reads and signs.
- Offer or require a second sign-in factor: an authenticator app or an emailed code.
- Export a backup from **Settings** and rehearse a restore, or schedule backups to an S3 bucket.
- Show your organization's name, logo, and colour. The interface ships in 15 languages, in light and dark.
- Optionally send server errors to Sentry or GlitchTip.

From **1.0.0** onward, upgrades are intended to be forward-compatible. See [Upgrading](docs/ops/deployment.md#upgrading).

## What this is not

- Not a Quality Management System (QMS)
- Not compliance or validation software
- Not a word processor: SOPs are Markdown, without a WYSIWYG view or live co-editing
- Not a training system: no quizzes, and no reminder emails for missing signatures
- Not connected to your identity provider: no SSO or LDAP
- Not cloud-hosted

SOPandGO does not claim to make an organization compliant with GMP, GLP, ISO, or any other regulatory framework. It is a tooling aid for the people who run the lab.

## Run it

```bash
cp .env.example .env
```

Set `ORIGIN` to the URL you open in the browser, and set `SECRET_ENCRYPTION_KEY` (`openssl rand -base64 32`). Then:

```bash
docker compose pull && docker compose up -d
```

Open that URL (default [http://localhost:8087](http://localhost:8087)). Sign in as `admin` / `admin` and set a new password. The rest of the app stays locked until you do.

Trying it with sample SOPs: [Evaluating SOPandGO](docs/ops/evaluating.md). A real lab: [Deployment](docs/ops/deployment.md), including the [first-week checklist](docs/ops/deployment.md#first-week-checklist).

## Read next

- [Evaluating](docs/ops/evaluating.md) — the online demo, and a local trial with sample data
- [Deployment](docs/ops/deployment.md) — environment, mail, backups, and upgrades
- [Backup and restore](docs/ops/backup-and-restore.md)
- [Security model](docs/concepts/security-model.md)
- [Versioning and signatures](docs/concepts/versioning-and-signatures.md)
- [Architecture](docs/dev/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Changelog](CHANGELOG.md) — what each release added

## Disclaimer

This software is provided as-is, without warranty of any kind.

It is not validated for regulated environments and does not replace institutional, legal, or regulatory responsibilities. You are responsible for deciding whether it fits your lab.

## License

MIT License  
© 2025-2026 Leopold Dürrauer

This is an independent open-source project and is not affiliated with any employer or institution.

### Third-Party Assets

Demo data includes media used under other licenses. Credits and links are in `backend/demo/sops/87de1162-589b-4c91-8c37-8fae346a1ccc/assets/ATTRIBUTIONS.md`. The Gopher image is based on the Go Gopher created by Renee French, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
