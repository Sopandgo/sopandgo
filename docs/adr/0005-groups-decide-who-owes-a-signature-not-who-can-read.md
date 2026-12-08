# 5. Groups decide who owes a signature, not who can read

Status: accepted (2026-12-08)

## Context

Every active user who can sign as a reader owed a signature on every published SOP. Labs with several teams want a narrower duty: the bench team signs the bench SOPs, and the people who look after the equipment sign the equipment SOPs.

Four places decided who has to sign, each with its own copy of the rule: signature coverage (`sop/training.go`), each person's signature status (`GET /api/auth/me/signature-status`), the publish email (`AudienceReaders` in `notify/routing.go`), and the reminders still to come. If groups reached only some of them, different pages would show different numbers.

Many people assume a "group" on a document limits who can see it.

## Decision

- **One rule.** `group.Duties` / `RequiredReaders` in `backend/internal/group` is the only place that decides who owes a reader signature. Coverage, signature status and the publish email ask it, and reminders will too.
  - Only active users with `sop:sign:reader` can owe a signature. Auditors and deactivated accounts never do.
  - An SOP with no groups is owed by all of them, as before groups existed. There is no setting, and an install that never creates a group sees no change.
  - An SOP with groups is owed by the members of any of them. If none of its groups has a member who can sign, no one owes it, and coverage says so. It never falls back to every reader.
  - No role gets an exception. An approver owes a signature through a group like anyone else.
- **Duty, not access.** A group never limits who can read or sign an SOP. Anyone with reader access still reads every SOP and may sign it voluntarily. Coverage lists those signatures as "signed, not required".
- **Groups belong to the SOP itself, not to a version.** They are not versioned, are not part of what is signed, and are not in the integrity hash. Approvers and admins (`sop:sign:approver`) set them at any time, drafts included, so the first publish email already goes to the right people. The audit log (`sop_groups_changed`, with names before and after) is the history.
- **Admins manage groups and members** (`admin:integrity`). Membership changes apply at once: a new member owes the group's published SOPs straight away, and someone who leaves owes nothing more. Signatures already given stay.
- **Deleting a group is refused** while an SOP that is not archived has it. Archived SOPs lose it; the `group_deleted` event names them, and the unarchive card shows the SOP's groups.
- **Tags stay separate.** Tags help people find SOPs. If adding a tag created a duty to sign, people would be surprised.

## Consequences

- The numbers agree across pages, because they come from one function.
- "Why wasn't Anna asked to sign?" is answered from the audit log: membership changes and SOP group changes are both recorded.
- Because a group's history lives only in the audit log, coverage shows who owes a signature now, not who owed one on a past date.
- The notification matrix can no longer give one number for "SOP published" once groups exist. It shows "up to N".
- Groups are not a confidentiality boundary, and `docs/concepts/security-model.md` says so.
