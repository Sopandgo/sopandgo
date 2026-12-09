# Versioning and Signatures

This document describes how SOP versions and acknowledgments are handled in SOPandGO,
and which guarantees the system provides.

It is intended for lab managers, technical staff, and auditors who want to understand
how SOP changes and confirmations are tracked.

---

## Core principles

SOPandGO is built around the following principles:

- SOP **content** history is **append-only**
- Past version **content and assets** are **immutable**
- Acknowledgments are tied to **specific versions**
- Changes are **explicit and traceable**
- Publishing goes through an explicit **lifecycle** (draft → release candidate → published)

Convenience is deliberately traded for clarity and auditability.

---

## SOP versions

An SOP in SOPandGO consists of one or more **versions**.

Each version holds a complete snapshot of the SOP content at a point in time.

A version includes:
- Structured SOP content (Markdown)
- Referenced assets (images, diagrams, attachments)
- Metadata (author, timestamp, change summary)
- A cryptographic content hash
- A **lifecycle status** (`draft`, `rc`, `published`, `rejected`, or `superseded`)

**Content** (Markdown file and assets) is never rewritten after creation. **Status** may change as the version moves through the lifecycle; those transitions are recorded in `sop_version_states`.

A new version starts in the editor from the published version's text (or from the newest version's text if nothing is published yet), so the Changes view shows only what the editor changed.

---

## Version lifecycle

Creating a version does **not** publish it. The flow is:

```text
draft  --promote-->  rc  --approve-->  published
                       |
                       +--reject-->  rejected
```

| State | Meaning |
| --- | --- |
| `draft` | Editable workflow state after create. Content on disk is already fixed; the version is not yet under review. |
| `rc` | Release candidate. Promoted by an editor (`sop:write`). Waiting for an approver. |
| `published` | Current official version. Approving an RC publishes it and records an **approver** acknowledgment. |
| `rejected` | RC declined by an approver (reason required). |
| `superseded` | A previously published version automatically moved aside when a newer version is published. |

API (scopes abbreviated):

- `POST /api/sops/{sopID}` — create a **draft** (`sop:write`); requires `change_summary`; **404** if the SOP does not exist, **409** while a release candidate is pending for it
- `POST .../versions/{id}/promote` — draft → RC (`sop:write`); **404** if the version does not exist, **409** if it is not a draft or another RC is pending for the SOP
- `POST .../versions/{id}/approve` — RC → published (`sop:sign:approver`); returns `{"id"}` (approver ack); **404** if the version does not exist, **409** if it is not an RC
- `POST .../versions/{id}/reject` — body `{"reason"}` required, at most 500 characters (`sop:sign:approver`); **400** if it is missing or too long, **404** if the version does not exist, **409** if it is not an RC
- `POST .../versions/{id}/add-reader` — reader acknowledgment (`sop:sign:reader`); **404** if the version does not exist, **409** unless the version is `published` or if you already signed it

The state is checked inside the change's transaction, so a version that changes state while the request runs also answers **409**. Only a release candidate can be rejected, whichever way the request arrives; a draft is never rejected.

Author acknowledgments are recorded when the version is created. Approver acknowledgments are recorded only by **approve**. There is no separate endpoint for either.

The approver does not have to be a different person from the author: an admin or approver can take their own version through all three steps. Both acknowledgments record who it was.

Every role with `sop:sign:reader` can sign published versions as a reader: admins, approvers, editors and viewers. The version page offers each of them the reader signature. Auditors read SOPs and never sign. Who *owes* a signature is narrower when the SOP has groups; see [Who owes a signature](#who-owes-a-signature).

The reject reason is stored on the `rejected` state row and in that transition's audit event, and `GET .../versions/{id}/summary` returns it as `rejection` (`reason`, `actor_user_id`, `actor_name`, `created_at`; `null` unless the version is rejected). The version page shows who rejected the version, when, and why. Rejections recorded before reasons were stored have `reason: null`; their reason went only to the channel notifications of the time and cannot be recovered.

Only one RC per SOP may be open at a time. When a new version is published, the previously published version becomes `superseded`.

Only one version is **current** at a time: the published one. `GET /api/sops/{sopID}` names it in `published_version` and `published_version_id`, and the newest version of any state in `latest_version` (`id`, `version`, `status`, `created_at`); each is `null` until such a version exists. These are worked out from `sop_version_states` on every read, never stored on the SOP, so they always agree with the version list and with `GET .../version-latest`. The version page uses them to point from a draft, release candidate, rejected or superseded version to the current one, and to tell editors and approvers on the published version that a newer draft or release candidate is waiting. Each row in the SOP list (`/sops`) opens the latest version; a versions button next to the favorite star opens the SOP page (`/sops/{sop_id}`) with every version. The list shows the newest version's status as a badge when it is a draft or release candidate, or when nothing is published yet. A version rejected after a published one gets no badge there, because readers still see the published version. The SOP page lists the rejected version.

The change summary is stored on the version and shown in the version list, on the version page, and in the dashboard’s recent-publishes list. The version page also shows a line diff against the previous published version (or the previous version, if nothing is published yet) on its **Changes** tab, beside the document. `?view=changes` opens that tab directly; an approver opening a release candidate lands on it. Added and removed lines that embed an uploaded image (`![…](assets/…)`) show that image under the line. Assets belong to the SOP, file names are unique per SOP and files are never rewritten, so a removed line shows exactly the image the older version showed.

When an email transport is switched on (not manual links), the lifecycle sends email to the people each step concerns: **promoting** to a release candidate emails everyone who can approve, with a link to the changes; **publishing** emails everyone who owes a reader signature on the SOP (see [Who owes a signature](#who-owes-a-signature); auditors read SOPs but are not emailed); **rejecting** emails the version's author with the reason. The person who took the step is not emailed about it, and each email is in the recipient's language. Approvers and authors can switch their emails off under Account settings; the publish notice cannot be switched off. Admins choose under Settings → Notifications which of these events also go to Slack, Gotify or the generic webhook, and can preview who an event would reach. Every notice is queued and sent after the change is committed, so a slow or failing channel never delays or rolls back the lifecycle action. PDF export follows the same rule. Create, promote, approve and reject generate the PDF for the new state after the change is committed. If rendering fails (for example, Gotenberg is unreachable), the request still succeeds, the failure goes to the application log, and the PDF backfill at the next start creates the missing file. Until then, downloading that PDF returns **404**. Reminder digests for pending acknowledgments and emails for an archive are not sent. The home dashboard lists each person's own pending signatures.

---

## Archiving an SOP

An SOP that is no longer used, such as a replaced procedure or retired equipment, can be **archived**. Archiving applies to the SOP as a whole, not to a version, and it deletes nothing.

- **Who:** approvers and admins (`sop:sign:approver`), the same people who decide what readers use. They archive from the SOP page and must give a reason (at most 500 characters).
- **Precondition:** no release candidate may be waiting for review. Approve or reject it first, so no review is left on a frozen SOP. Drafts may stay; they stay drafts.
- **Read-only:** while archived, the SOP takes no new versions, promotions, approvals, rejections, reader signatures or asset uploads. Those requests answer **409** with `{"error": "sop_archived"}`. Tags and favorites can still change, because they only help people find the SOP.
- **Out of the way:** the SOP list (`/sops`) shows SOPs in use by default; its **Active / Archived** switch (`?archived=only`) shows the archived ones with an "archived" badge. Archived SOPs leave the signature status (`GET /api/auth/me/signature-status`), so nobody is asked to sign them, and the team overview (`GET /api/training/coverage`). They leave the dashboard's favorites too. The per-SOP coverage (`GET /api/sops/{sopID}/training`) still answers, as history.
- **Still readable:** every version, its signatures, PDFs and assets stay available. The SOP page and its version pages show who archived the SOP, when and why. The recent-publishes list is history and is not filtered.
- **Unarchive:** an approver or admin can bring the SOP back from its page. It returns exactly as it was archived.

API:

- `POST /api/sops/{sopID}/archive` — body `{"reason"}` (`sop:sign:approver`); **204**, **400** `invalid_archive_reason`, **404**, or **409** if it is already archived or a release candidate is pending
- `DELETE /api/sops/{sopID}/archive` — unarchive (`sop:sign:approver`); **204**, or **409** if it is not archived
- `GET /api/sops?archived=only|all` — the default lists SOPs in use; each row carries `archived_at` (`null` while in use)
- `GET /api/sops/{sopID}` returns `archive` (`reason`, `actor_user_id`, `actor_name`, `archived_at`; `null` while in use)

The archive state lives on the `sops` row (`archived_at`, `archived_by`, `archive_reason`) and describes only the current archive. Each archive and unarchive is in the audit log as `sop_archived` (with the reason) or `sop_unarchived`, so earlier archives remain traceable.

---

## Immutability guarantees

After a version is created:

- SOP **content files** for that version are treated as read-only
- **Asset files** for that version are treated as read-only
- Content and asset **hashes** in the database are not rewritten
- **Lifecycle state** may change; each transition is appended to `sop_version_states` with actor and timestamp

The system records a content hash for each version. Whenever an SOP is retrieved, the system recalculates this hash. If files are modified outside the application, the mismatch is detected and flagged immediately.

This allows SOPandGO to proactively identify integrity issues without silently serving corrupted content.

Users can also re-check a version's checksum or an asset file from the version page without reloading it. A failed check distinguishes a **corrupt** file (hash mismatch) from a **missing** file and from a check that **could not run**. Admins can scan all versions, assets, and the audit chain at once from **Admin → Integrity**.

---

## Acknowledgments and signatures

Users do not sign an SOP in general.
They acknowledge **a specific SOP version**.

An acknowledgment records:
- the SOP version identifier
- the user who acknowledged it
- the timestamp
- the acknowledgment type: **`author`**, **`approver`**, or **`reader`**

Approving a release candidate both publishes the version and writes an **approver** acknowledgment in the same transaction.

If a new version of an SOP is published:
- previous acknowledgments remain valid **only** for the older version
- users must explicitly acknowledge the new published version if required

This avoids ambiguity about which procedure was acknowledged.

---

## Who owes a signature

A **required reader** owes a reader signature on an SOP's published version. Groups decide who that is ([ADR 5](../adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md)):

- **No groups:** every active user who can sign as a reader owes it. This is how every SOP works until someone assigns a group, so an install that never creates one sees no change.
- **With groups:** the members of any of the SOP's groups owe it, if they are active and can sign. Auditors and deactivated accounts can stay members but owe nothing.
- **Groups with no one who can sign:** no one owes it, and the SOP page's signature coverage says so. It never falls back to every reader.
- **Not a restriction:** anyone with reader access can still read the SOP and sign it voluntarily. Coverage lists them under "Signed, not required".

Groups belong to the SOP itself, not to a version. Approvers and admins set them on the SOP page at any time, including before the first publish and while the SOP is archived, so the first publish email already reaches the right people. The SOP page says how many people owe it, and the picker shows the number for the groups ticked before they are saved, with a warning when that is no one (`GET /api/groups/signers`). The approve panel shows who publishing will ask to sign. The unarchive card shows the groups and the count, so an SOP whose only group was deleted while it was archived visibly comes back owed by every reader. The publish email is planned when the version is published; a retry later does not ask the groups again. A change applies at once, is not versioned, and is not part of what anyone signs; the audit log records the groups before and after, by name.

Admins create groups and choose members under **Admin → Groups**, or from a person's row under **Admin → Users**. Membership changes apply at once: someone who joins owes the group's published SOPs straight away, and someone who leaves owes nothing more. Signatures they already gave stay. Removing the last person who can sign from a group that SOPs in use have asks for confirmation first, on the group's page and under **Admin → Users**, because those SOPs are then owed by no one. A group that an SOP in use still has cannot be deleted; archived SOPs lose it, and the audit event names them.

`group.Duties.Owes` in `backend/internal/group` is the only code that decides this. Signature coverage, each person's signature status, the publish email and the SOP list's filter all ask it; the filter uses `group.OwedCondition`, its SQL form, which a test keeps in step with it.

**Required for me:** the SOP list (`/sops`) has a **Required for me** button (`?required_for_me=true`, `GET /api/sops?required_for_me=true`). It narrows the list to what the signed-in person still has to sign: SOPs in use that they owe, whose published version they have not signed as a reader yet. That is the same set the dashboard lists as pending, and a reader signature takes an SOP off both. It is off by default and never hides an SOP from anyone: turned off, the list shows every SOP again. Auditors, who owe nothing, don't see it, and the archive view drops it.

## Tracking signature status

The app compares each user’s acknowledgment history to the **currently published** SOP versions and exposes that as a list you can read from **`GET /api/auth/me/signature-status`**.

In the UI, the same breakdown appears on:

- the **home dashboard** (`/dashboard`) — summary, “action required” lists, and links to sign the latest version; see `docs/concepts/home-dashboard.md`
- **Your profile** (`/profile`) — full **Training / Signatures** card. Language, appearance, and password are on `/profile/settings`.

This view is personal, and it counts reader signatures only, as coverage and the version page do. Writing or approving a version is not reading it as published: the author and the approver of a version still owe it a reader signature, and the version page offers them one. Each row carries `required`: whether the user owes a signature on that SOP. The dashboard's count and its action-required card use only the required rows. The profile lists the other SOPs last, under "Other SOPs you may sign", and shows the user's groups.

Approvers and admins see each SOP's signature coverage on its page: who owes a signature and has not signed, who has, and (collapsed) who signed without owing it. The API returns the same to them (`GET /api/sops/{sopID}/training`, and `GET /api/training/coverage` for every SOP, scope `training:read`). There is no screen that lists coverage for all SOPs at once.

The categories are:

- **Up to Date:** The user has signed the latest published version as a reader.
- **Action Required:** The user owes a signature and signed an older version as a reader, but a new version has since been published.
- **Not Started:** The user owes a signature and has never signed any version of the SOP as a reader.
- **Other SOPs you may sign:** The user does not owe a signature (the SOP's groups leave them out) and has not signed the latest version as a reader.

---

## What acknowledgments mean

An acknowledgment in SOPandGO means:

> “This user confirmed awareness of this exact SOP version at this time.”

It does **not** imply:
- regulatory compliance
- correctness of the SOP
- enforcement of behavior

Interpretation of acknowledgments remains the responsibility of the organization.

---

## User lifecycle and acknowledgments

User accounts may be disabled or removed from active use.

- Past acknowledgments are never deleted
- Historical records continue to reference the original user identity
- Disabled users cannot create new acknowledgments
- Disabled users keep their group memberships but owe no signatures; reactivating them brings the duty back

This preserves historical traceability even as team members change.

---

## Auditability

At any point, SOPandGO can answer questions such as:
- Which version of an SOP was active (published) at a given time?
- Who promoted, approved, or rejected a version, and why was it rejected?
- Who acknowledged that version (and as author, approver, or reader)?
- When was the SOP last changed, and by whom?
- Who archived or unarchived an SOP, when, and why?
- What changed between versions?

These answers are derived from:
- version content records and hashes
- lifecycle state history
- acknowledgment records
- tamper-evident audit logs (cryptographically chained)

No reconstruction or inference is required.

---

## Non-goals

SOPandGO does not attempt to:
- automatically enforce SOP usage
- infer compliance status
- replace formal training systems
- satisfy regulatory validation requirements

It provides **traceability**, not certification.

---

## Summary

SOPandGO treats SOPs as living documents with a permanent, inspectable history.

Versioning and acknowledgments are explicit by design, favoring clarity and
accountability over silent updates or implicit assumptions. Publishing is a
deliberate approve step after draft and release-candidate review.
