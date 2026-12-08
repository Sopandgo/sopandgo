# Glossary

The words SOPandGO uses for its domain. Use them as defined here in code, docs, issues and tests.

## Group

A named set of people whose members owe a reader signature on the SOPs the group is assigned to. Admins create groups and choose their members; approvers and admins assign groups to an SOP. A group never limits who can read or sign an SOP. See [ADR 5](docs/adr/0005-groups-decide-who-owes-a-signature-not-who-can-read.md).

_Avoid_: team, role, audience, tag. Tags help people find SOPs and create no duty.

## Required reader

A person who owes a reader signature on an SOP's published version: an active account that can sign as a reader, and, when the SOP has groups, a member of one of them. When the SOP has no groups, every such account is a required reader. `group.Duties.Owes` is the only code that decides it; `RequiredReaders` applies it to a list of people.

_Avoid_: expected reader, assignee, trainee.
