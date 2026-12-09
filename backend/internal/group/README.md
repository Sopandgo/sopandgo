# Group Package

Decides who owes a reader signature on an SOP. A **group** is a named set of people; an SOP with groups is owed by their members, an SOP without groups by every reader. A group never limits who can read or sign an SOP. Why: [`docs/adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md`](../../../docs/adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md). Terms: [`GLOSSARY.md`](../../../GLOSSARY.md).

## The rule

`Duties.Owes(sopID, user)` is the only place it lives:

1. Only active users whose role has `sop:sign:reader` can owe a signature (`CanSign`). Auditors and deactivated accounts never do, even as members.
2. An SOP with no groups is owed by all of them.
3. An SOP with groups is owed by the members of any of them.
4. If none of its groups has a member who can sign, no one owes it. It does not fall back to rule 2.

Callers load a `Duties` snapshot once (`Service.Duties`) and ask it about many SOPs or people, or call `Service.RequiredReaders(sopID, users)` for one SOP. These ask it:

| Caller | What it shows |
| --- | --- |
| `sop.Service.TrainingCoverage` | required readers who signed and did not, and who signed without owing it |
| `sop.Service.GetSignatureStatusByUser` | `required` on each of a user's rows (dashboard count, profile) |
| `api.NotifyDirectory.RequiredReaders` | who the `sop_published` email goes to (`notify`) |
| `sop` list query, through `OwedCondition` | the SOP list's **Required for me** filter (`required_for_me=true`): owed and not yet signed as a reader |

`Service.Signers(users)` (`GET /api/groups/signers`) lists who can sign overall and per group, so the SOP page can count the people a choice of groups reaches before it is saved: everyone for no groups, else each member of the chosen groups once.

`OwedCondition(sopIDColumn, user)` is the same rule as an SQL condition, for queries over many SOPs. `TestOwedCondition_AgreesWithOwes` checks the two agree for every person and SOP; change both together.

Reminders, when they come, must ask it too, not add another rule.

## Pieces

| File | Role |
| --- | --- |
| **`duties.go`** | `Duties` (the snapshot and the rule), `CanSign`, `Service.RequiredReaders` |
| **`groups.go`** | Create, update and delete groups, members, and an SOP's groups; every change writes its audit event in the same transaction |

## Behaviour

- **Names** are trimmed, at most 80 characters, and unique regardless of case. Uniqueness is the `name_key` column (the name case-folded in Go with `golang.org/x/text/cases`, so ß matches SS), because SQLite's `NOCASE` folds only ASCII. A clash is `ErrNameTaken` (conflict).
- **An SOP's groups** belong to the SOP, not to a version: `SetSOPGroups` replaces the set at once, nothing is versioned, and nothing is part of what is signed. The same set again is not a change and logs nothing.
- **Membership** changes apply at once. `AddMember` of someone already in the group, and `RemoveMember` of someone not in it, do nothing and log nothing. Signatures are never touched.
- **Delete** answers `*InUseError` (a conflict listing the SOPs) while an SOP that is not archived has the group. Otherwise the group goes, with its `group_members` and `sop_groups` rows (`ON DELETE CASCADE`); `group_deleted` names the archived SOPs that lost it.

## Audit events

| Event | Entity | Payload |
| --- | --- | --- |
| `group_created` | group | `name`, `description` |
| `group_updated` | group | `old_name`, `new_name`, `old_description`, `new_description` |
| `group_deleted` | group | `name`, `archived_sops` |
| `group_member_added` / `group_member_removed` | group | `group_name`, `user_id`, `display_name` |
| `sop_groups_changed` | sop | `before`, `after` (each a list of `{id, name}`, so a later rename does not change what the entry says) |

## Storage

Migration 34: `groups`, `group_members` and `sop_groups`. The tables travel with backups like every other table.

HTTP surface: `/api/groups*`, `PUT /api/sops/{sopID}/groups` and `GET /api/auth/me/groups` in `backend/internal/api/handle_groups.go`; see `docs/dev/api-reference.md`.
