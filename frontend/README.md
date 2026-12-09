# SOPandGO frontend

SvelteKit 3 + Svelte 5 application (Node adapter in production). UI uses Tailwind CSS v4 and DaisyUI. Kit config lives in `vite.config.ts` (`sveltekit({...})`); there is no `svelte.config.*`.

## Scripts

| Command | Purpose |
|--------|---------|
| `npm run dev` | Local dev server |
| `npm run build` | Production build |
| `npm run preview` | Preview production build |
| `npm run check` | `svelte-check --tsgo`, type checking with TypeScript 7 (requires env such as `BACKEND_URL` where used) |
| `npm test` | Vitest |

Two TypeScript versions are installed on purpose. `@typescript/native` is an alias for TypeScript 7, which `npm run check` uses. `typescript` stays on 6 because SvelteKit and `svelte-check` still need its JavaScript API and do not accept 7 as a peer dependency.

`overrides` in `package.json` raises `postcss-selector-parser` under `@tailwindcss/typography` to `^6.1.5`. The plugin pins exactly `6.0.10`, which is affected by [GHSA-rj75-hqrm-r3gf](https://github.com/advisories/GHSA-rj75-hqrm-r3gf), and Dependabot cannot move an exact pin. The parser only runs during the build, on this project's own CSS, and the built CSS is the same byte for byte. Remove the override once a typography release allows a fixed version ([tailwindcss-typography#430](https://github.com/tailwindlabs/tailwindcss-typography/issues/430)).

## Creating a new SOP version

Route: **`/sops/[sop_id]/new`** (`src/routes/(app)/sops/[sop_id]/new/`). The page holds the draft text and shares it between two components:

- **`SopVersionEditor`**: publish form, formatting toolbar and dialogs, **Edit**, **Preview** and **Side by side** (from `xl`) tabs, draft checks, and the start choices on an SOP's first version.
- **`SopEditorAssetSidebar`**: Word (`.docx`) import, which asks before replacing a draft that has text, and the asset list with upload and insert.

Behaviour, paste handling, undo and the rules shared with the server are described in [Architecture → Draft editor and preview](../docs/dev/architecture.md#draft-editor-and-preview-new-sop-version). Change that section when the editor changes.

## Notable paths

| Path | Role |
|------|------|
| `src/lib/sdk/` | Typed API client used from `hooks` / `+page.server` |
| `src/lib/components/editor/` | New-version editor, toolbar, dialogs and asset sidebar |
| `src/lib/markdown/` | Pure, tested editor logic: edits, tables, links, paste, draft checks, rendering |
| `src/lib/components/MarkdownRenderer.svelte` | Markdown → HTML for SOP bodies (viewer + editor preview) |
| `src/lib/security/sanitizeSopHtml.ts` | DOMPurify profile for `{@html}` SOP output |
| `src/lib/components/Card.svelte` | Every card: flat `base-100` with a `base-300` border, no shadow; optional `title`, `description`, `actions` header |
| `src/lib/components/Alert.svelte` | Every alert, always soft; `type`, optional `title`, `message` or children for markup |
| `src/lib/components/ListRow.svelte` | Row in a `<ul class="list">`; with `href` the title is a stretched link and `trailing` actions stay clickable; `attention` for rows that need action |
| `src/lib/components/ListHeading.svelte` | Group heading between rows in a list |
| `src/lib/components/SopVersionStatusBadge.svelte` | The only place that maps a version status to a badge |
| `src/lib/components/Combobox.svelte` | Accessible searchable select (WAI-ARIA combobox), used by the audit-log filters |

The look follows [`docs/design/style-guide.md`](../docs/design/style-guide.md); themes `sop-light` and `sop-dark` live in `src/routes/layout.css`. Use these components instead of writing `card` or `alert` classes by hand. All components use `<script lang="ts">`.

## Icons

The Gopher image (`static/logo_512.webp`) is based on the Go Gopher created by Renee French, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
