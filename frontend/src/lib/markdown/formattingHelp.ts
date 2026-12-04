/**
 * Rows of the formatting help popover (`FormattingHelp.svelte`): what you type,
 * and the toolbar action its button runs. The popover draws "what you get"
 * from `words`. Table and Link open the toolbar's dialogs when they exist.
 */

import * as m from '#lib/paraglide/messages.js';
import type { Locale } from '#lib/paraglide/runtime.js';
import { serializeTable } from './tables';
import type { ToolbarAction } from './toolbar';

export type HelpRowId = 'heading' | 'bold' | 'italic' | 'numbered' | 'checklist' | 'table' | 'link' | 'quote';

/** Translated sample words shown in the examples. */
export interface HelpWords {
    heading: string;
    bold: string;
    italic: string;
    steps: [string, string];
    check: string;
    link: string;
    quote: string;
}

export interface HelpRow {
    id: HelpRowId;
    /** The markdown a person would type. */
    source: string;
    action: ToolbarAction;
    /** True when the button opens a dialog (Table…, Link…) instead of inserting. */
    opensDialog: boolean;
}

/** The sample table; letters and digits read the same in every language. */
export const helpTable = { header: ['A', 'B'], rows: [['1', '2']] };

export function helpRows(w: HelpWords): HelpRow[] {
    const row = (id: HelpRowId, source: string, action: ToolbarAction, opensDialog = false): HelpRow => ({
        id,
        source,
        action,
        opensDialog,
    });
    const table = serializeTable({ ...helpTable, align: ['none', 'none'] });
    return [
        row('heading', `## ${w.heading}`, 'heading2'),
        row('bold', `**${w.bold}**`, 'bold'),
        row('italic', `_${w.italic}_`, 'italic'),
        row('numbered', `1. ${w.steps[0]}\n2. ${w.steps[1]}`, 'ordered'),
        row('checklist', `- [ ] ${w.check}`, 'task'),
        row('table', table, 'table', true),
        row('link', `[${w.link}](https://…)`, 'link', true),
        row('quote', `> ${w.quote}`, 'quote'),
    ];
}

/** Sample words in `locale` (default: the current locale). */
export function helpWords(locale?: Locale): HelpWords {
    const o = locale ? { locale } : {};
    return {
        heading: m.editor_outline_safety({}, o),
        bold: m.editor_help_sample_bold({}, o),
        italic: m.editor_help_sample_italic({}, o),
        steps: [m.editor_help_sample_step1({}, o), m.editor_help_sample_step2({}, o)],
        check: m.editor_help_sample_check({}, o),
        link: m.editor_help_sample_link({}, o),
        quote: m.editor_help_sample_quote({}, o),
    };
}

export function formattingHelpRows(locale?: Locale): HelpRow[] {
    return helpRows(helpWords(locale));
}
