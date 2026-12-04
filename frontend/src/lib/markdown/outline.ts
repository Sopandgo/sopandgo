/**
 * The starter outline offered for an SOP's first version (`EditorStart.svelte`).
 *
 * It starts at `## Purpose`, with no `#` title heading, because the page already
 * shows the SOP title. Every place the person should fill in holds a hint: a
 * quote, a checklist item, a numbered step or a bullet. Draft checks warn while
 * a hint is still in the text (`outline_hint_left`), so the editor passes
 * `hints` to `checkDraft`.
 *
 * `backend/internal/markdown/testdata/outline.json` checks that the outline
 * passes the server policy and that goldmark (PDF) and marked (preview) render
 * the same blocks.
 */

import * as m from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime.js';
import { emptyTable, serializeTable } from './tables';

/** Translated words the outline is built from. */
export interface OutlineText {
    purpose: string;
    purposeHint: string;
    scope: string;
    scopeHint: string;
    safety: string;
    safetyHint: string;
    materials: string;
    /** Column names of the materials table. */
    materialsColumns: string[];
    procedure: string;
    procedureHint: string;
    references: string;
    referencesHint: string;
}

export interface Outline {
    markdown: string;
    /** Text the person should replace before Publish, in document order. */
    hints: string[];
}

/** One line of text: a translation must not start a new block. */
function line(s: string): string {
    return s.replace(/\s+/g, ' ').trim();
}

export function buildOutline(t: OutlineText): Outline {
    const columns = t.materialsColumns.map(line);
    const materials = serializeTable(emptyTable(1, columns.length, (i) => columns[i]));
    const hints = [t.purposeHint, t.scopeHint, t.safetyHint, t.procedureHint, t.referencesHint].map(line);
    const [purposeHint, scopeHint, safetyHint, procedureHint, referencesHint] = hints;
    const sections = [
        `## ${line(t.purpose)}`,
        `> ${purposeHint}`,
        `## ${line(t.scope)}`,
        `> ${scopeHint}`,
        `## ${line(t.safety)}`,
        `- [ ] ${safetyHint}`,
        `## ${line(t.materials)}`,
        materials,
        `## ${line(t.procedure)}`,
        `1. ${procedureHint}`,
        `## ${line(t.references)}`,
        `- ${referencesHint}`,
    ];
    return { markdown: `${sections.join('\n\n')}\n`, hints };
}

/** The outline in `locale` (default: the current locale). */
export function sopOutline(locale?: Locale): Outline {
    const o = locale ? { locale } : {};
    return buildOutline({
        purpose: m.editor_outline_purpose({}, o),
        purposeHint: m.editor_outline_purpose_hint({}, o),
        scope: m.editor_outline_scope({}, o),
        scopeHint: m.editor_outline_scope_hint({}, o),
        safety: m.editor_outline_safety({}, o),
        safetyHint: m.editor_outline_safety_hint({}, o),
        materials: m.editor_outline_materials({}, o),
        materialsColumns: [
            m.editor_outline_materials_item({}, o),
            m.editor_outline_materials_amount({}, o),
            m.editor_outline_materials_notes({}, o),
        ],
        procedure: m.editor_outline_procedure({}, o),
        procedureHint: m.editor_outline_procedure_hint({}, o),
        references: m.editor_outline_references({}, o),
        referencesHint: m.editor_outline_references_hint({}, o),
    });
}
