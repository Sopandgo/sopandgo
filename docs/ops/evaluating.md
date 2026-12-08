# Evaluating SOPandGO

Use this guide if you want to try SOPandGO before deploying it for a lab.

## Look first: the online demo

[demo.sopandgo.com](https://demo.sopandgo.com) is a read-only demo with sample SOPs. There is nothing to install and no password. You browse as a researcher, and a banner switches to an auditor, who reads the audit log, or to an admin, who looks around users, integrity and settings. Nothing can be saved there: writing, signing, and saving settings are switched off. To try those, run SOPandGO on your own machine with the steps below.

## Prerequisites

- Docker and Docker Compose
- About 10 minutes

## Quick start

1. Clone the repository:

```bash
git clone https://github.com/Sopandgo/sopandgo.git
cd sopandgo
```

2. Copy environment defaults and set the encryption key:

```bash
cp .env.example .env
```

Edit `.env` and set at least:

- **`ORIGIN`** — must match the URL you open in the browser (default `http://localhost:8087`)
- **`SECRET_ENCRYPTION_KEY`** — 32-byte AES key as base64 or hex (`openssl rand -base64 32`)
- Set **`SEED_DEMO_DATA=true`** in `.env` before the first boot, so it inserts demo users and sample SOPs. The default is `false`.

3. Start the stack. This pulls the published image. You do not set a version, check out a tag, or build from source.

```bash
docker compose pull
docker compose up -d
```

4. Open **`ORIGIN`** (default [http://localhost:8087](http://localhost:8087)). It opens on the sign-in form.

## Who to sign in as

| Account | Credentials | Role | Use for |
| --- | --- | --- | --- |
| Bootstrap admin | `admin` / `admin` | Admin | Settings, users, backup, audit. **Must change password on first login** (current password: `admin`) before the rest of the app unlocks. |
| Demo Lab Manager | `manager@demo.local` / `12345` | Editor | Drafts and authoring |
| Demo QA Officer | `qa@demo.local` / `12345` | Approver | Review / publish path |
| Demo Research Assistant | `researcher@demo.local` / `12345` | Viewer | Reading and acknowledgments |

The three demo accounts ship with profile pictures; the bootstrap admin does not. Demo accounts are for local exploration only. A real lab leaves `SEED_DEMO_DATA` at its default, `false`. Changing the flag later does not remove data already seeded.

## What the demo data contains

Six short sample SOPs, each tagged *Demo* plus topic tags (*Molecular Biology*, *Safety*, *Equipment*, *Quality*), in different lifecycle states:

| SOP | State | For the researcher |
| --- | --- | --- |
| Agarose Gel Electrophoresis | v2 published | Signed, favorite |
| Chemical Spill Response | v2 published | Signed v1 only, so v2 needs a new signature; favorite |
| Pipette Performance Check | v1 published | Not signed yet, and not required (not in *Equipment owners*) |
| Lab Waste Segregation | v1 published | Signed |
| Autoclave Operation | v1 published, v2 waiting for approval (RC) | Signed v1 |
| Bacterial Glycerol Stock Preparation | v1 draft | Nothing to sign yet |

Two groups decide who owes a signature: *Molecular Biology bench* (researcher and manager) on *Agarose Gel Electrophoresis* and *Bacterial Glycerol Stock Preparation*, and *Equipment owners* (manager and QA officer) on *Autoclave Operation* and *Pipette Performance Check*. *Chemical Spill Response* and *Lab Waste Segregation* have no group, so every reader owes them. Groups never hide an SOP: the researcher can still read and sign the pipette check, and their profile lists it under SOPs they may sign. Admins manage groups under **Admin → Groups**.

Every SOP has at least one figure and a few tables, such as a flowchart, a loading plan, or an example log, so the reader, the editor, and the version comparison all have images and tables to show. Where an SOP has two versions, the new figures and tables arrive in v2, so comparing v1 with v2 shows them as a change.

## Ten-minute tour

1. Sign in as **`researcher@demo.local`** (or change the admin password, then explore as admin).
2. Open the **home dashboard** — one SOP waits for a signature, plus favorites and recently published versions.
3. Browse the **library** (`/sops`), filter by a tag or turn on **Required for me**: the researcher owes three published SOPs (*Agarose Gel Electrophoresis*, *Chemical Spill Response*, *Lab Waste Segregation*), signed or not. Then open a seeded SOP. On *Chemical Spill Response*, compare v1 with v2.
4. Open a published version: read the Markdown, and check acknowledgments if your role allows it.
5. Sign in as **`manager@demo.local`** and continue the *Bacterial Glycerol Stock Preparation* **draft**: a new version opens with the draft's text. Add a table or a link from the toolbar, paste a few spreadsheet cells, or drop an image onto the text. On a wide screen, **Side by side** shows the finished page while you type. To try Word import, use **Replace with Word document…** in the editor's sidebar. A new SOP's first version instead opens with start choices: an SOP outline, **Import from Word**, or an empty document.
6. Sign in as **`qa@demo.local`** (or admin) and approve the waiting *Autoclave Operation* release candidate. The manager, who is in *Equipment owners*, then has a new SOP version to sign; the researcher may sign it but does not owe it. Open the SOP to see its groups and its signature coverage.
7. As **admin**, skim **Settings** (language, the required second factor, email, branding, optional Slack / Gotify / webhook integrations, **Notifications** (who gets which email or message, with a preview and a delivery log), optional error reporting to Sentry or GlitchTip, and **Backup** — export a `.zip` once so you know the path works), **Audit**, and **Integrity** (run the system check once; it re-hashes every file and verifies the audit chain).

You do not need real SMTP for a first look: with no email transport switched on, inviting another user gives you a **manual link** to share.

To try audit anchoring, you need an S3 bucket and outbound internet access. A local MinIO works for the bucket: create it with Object Lock enabled, for example `mc mb --with-lock local/sopandgo-trial`. Save it under **Settings → Backup** with the MinIO endpoint and path-style addressing. Then open **Settings → Audit anchoring** and enter a public TSA such as `https://freetsa.org/tsr`. Confirm the certificate fingerprint and choose **Anchor now**. Under **Integrity**, run the check and download the evidence bundle. [Verifying audit anchors](./verifying-anchors.md) shows how to check it with OpenSSL and the bundled script. Only a hash is sent to the TSA, never demo data.

To try two-factor authentication, set `SECRET_ENCRYPTION_KEY` in `.env` and restart, then set it up under **Account settings** with any authenticator app. As admin, keep the recovery codes; if you lock yourself out of a trial anyway, run `docker compose exec sopandgo ./sopandgo recover-admin --email admin`.

Before sign-in, the top bar has a language menu and a light/dark toggle. Supported locales include English, German, French, Spanish, Portuguese, Chinese, Italian, Dutch, Polish, Japanese, Korean, Turkish, Swedish, Czech, and Slovak. The appearance choice stays in the browser until sign-in. After sign-in, the avatar menu at the top right switches appearance (light, dark, or system) and links to **Account settings** (`/profile/settings`), where you can also change your language and set a profile picture (crop, then upload). Admins set the organization language on **Settings**; that language is used for shared notifications and PDF chrome. The seeded sample SOPs stay in the English Markdown they were written in.

## After the trial

- Tear down with `docker compose down` (add `-v` only if you also want to remove named volumes; the default bind mount `./backend/data` remains on disk until you delete it).
- For a real deployment, start from a clean data directory with `SEED_DEMO_DATA` unset or `false`, set a strong admin password, and follow the [first-week checklist](./deployment.md#first-week-checklist) in [Deployment](./deployment.md).

## Related docs

- [Deployment](./deployment.md) — environment variables and day-two ops
- [Security model](../concepts/security-model.md) — auth and invitation assumptions
- [Verifying audit anchors](./verifying-anchors.md) — checking the audit log against TSA receipts
- [Versioning and signatures](../concepts/versioning-and-signatures.md) — draft → RC → published
- [Home dashboard](../concepts/home-dashboard.md) — what the landing page after login shows
