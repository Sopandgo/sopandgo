# Demo data

`cmd/seed-demo-data` inserts these SOPs, plus three demo users, when `app.db` does not exist yet and `SEED_DEMO_DATA` is `true`. Docker runs it from the entrypoint; local `air` runs the same command as a `pre_cmd` before each build. [docs/ops/evaluating.md](../../docs/ops/evaluating.md) describes what an evaluator sees.

## Layout

Each folder under `sops/` is one SOP. The folder name is not used as the SOP ID.

```
sops/<folder>/
  version-1.md     # first line must be "# Title"; the title comes from version-1.md
  version-2.md     # optional further versions, created in file name order
  assets/          # optional images referenced from the Markdown as assets/<file>
  sop.json         # optional, see below

avatars/
  manager.jpg      # profile picture for manager@demo.local
  qa.jpg           # profile picture for qa@demo.local
  researcher.jpg   # profile picture for researcher@demo.local
  ATTRIBUTIONS.md  # origin of the avatar files
```

## sop.json

All fields are optional. Without the file, every version is published and nothing else is set.

```json
{
  "tags": ["Safety"],
  "groups": ["Equipment owners"],
  "final_state": "rc",
  "change_summaries": ["Initial release", "Added cycle log"],
  "read_by": { "researcher": [1] },
  "favorited_by": ["researcher"]
}
```

| Field | Meaning |
| --- | --- |
| `tags` | Tags attached to the SOP. A tag is created the first time any SOP uses it. The seeder always adds `Demo` as well. |
| `final_state` | Where the last version stops: `published` (default), `rc`, or `draft`. Earlier versions are always published. |
| `change_summaries` | One change summary per version, in file order. Missing entries default to "Updated procedure". |
| `read_by` | Demo user key to the version numbers that user signed as a reader. A version must be published to be signed. |
| `favorited_by` | Demo user keys that favorite the SOP. |
| `groups` | Demo groups whose members owe a reader signature on the SOP. Without it, every reader does. The groups are defined in `cmd/seed-demo-data/main.go`: `Molecular Biology bench` (researcher, manager) and `Equipment owners` (manager, qa). The QA officer sets them before the first publish. |

Demo user keys are `manager` (editor, authors every version), `qa` (approver, publishes every version), and `researcher` (viewer). With `DEMO_MODE=true` the seeder also creates `auditor@demo.local` and `admin@demo.local`, the accounts the demo banner switches to; `sop.json` cannot name them. It creates the bootstrap admin first, because the API only does so while no admin exists. It also seeds example admin settings (`cmd/seed-demo-data/demo_config.go`): notification routing, an ops address, an email the manager switched off, and a deactivated `former@demo.local` who stays a member of the Molecular Biology bench. With `SECRET_ENCRYPTION_KEY` set, it adds SMTP, Slack and a signed webhook on `.invalid` hosts, and records the deliveries the seeded promotions and publications would have made, with the Slack message about the waiting release candidate failed. Without the key, email and integrations stay unconfigured. The bootstrap admin is not given a demo avatar. When `avatars/<key>.jpg` is present, the seeder uploads it through the same profile-picture pipeline as the product (four JPEG sizes under `DATA_DIR/users/`).

The seeder rejects unknown fields and invalid values. `go test ./cmd/seed-demo-data` seeds this folder into a temporary directory, so run it after changing demo data.

## Content

Keep demo SOPs short, mark the title with "(Demo)", and include the disclaimer line used in the existing files. Use original text and original images: every figure in `sops/*/assets/` was drawn for the demo and falls under the repository's license, so the demo data needs no third-party credits. Do not add third-party images. Keep a figure's caption inside the image and refer to it as Figure N in the text. Number captioned tables as `*Table N: ...*` below the table.
