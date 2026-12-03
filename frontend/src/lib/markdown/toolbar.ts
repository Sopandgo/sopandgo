/**
 * What the draft editor's formatting toolbar and shortcuts do, without the DOM.
 *
 * `MarkdownToolbar.svelte` maps buttons, menu items and key presses to a
 * `ToolbarAction`, asks `actionEdit` for the `Edit`, and hands it to
 * `applyEdit`. Layout facts (which buttons stay on a phone, which keys are
 * shortcuts) live here too, so they are tested in one place.
 */

import {
    indentLines,
    insertBlock,
    setHeading,
    toggleInline,
    toggleLinePrefix,
    type Edit,
    type TextState
} from './edits';
import { emptyTable, serializeTable } from './tables';

export type ToolbarAction =
    | 'heading2'
    | 'heading3'
    | 'heading4'
    | 'normal'
    | 'bold'
    | 'italic'
    | 'strike'
    | 'bullet'
    | 'ordered'
    | 'task'
    | 'quote'
    | 'outdent'
    | 'indent'
    | 'link'
    | 'image'
    | 'table'
    | 'code'
    | 'divider';

/** Translated text that the templates put in for the person to type over. */
export interface Placeholders {
    linkText: string;
    imageCaption: string;
    /** Header label of the n-th column (from 1) of a new table. */
    tableColumn: (n: number) => string;
}

/** The address a new link starts with, selected so typing replaces it. */
const LINK_ADDRESS = 'https://';
/** The asset file name a new image starts with, selected so typing replaces it. */
const IMAGE_FILE = 'filename.png';
const NEW_TABLE_ROWS = 2;
const NEW_TABLE_COLUMNS = 3;

function linkEdit(s: TextState, p: Placeholders): Edit {
    let start = Math.min(s.start, s.end);
    let end = Math.max(s.start, s.end);
    const selected = s.text.slice(start, end);
    if (selected.includes('\n')) start = end;
    while (start < end && /\s/.test(s.text[start])) start++;
    while (end > start && /\s/.test(s.text[end - 1])) end--;

    if (start === end) {
        const insert = `[${p.linkText}](${LINK_ADDRESS})`;
        return { from: start, to: end, insert, selectStart: start + 1, selectEnd: start + 1 + p.linkText.length };
    }
    const text = s.text.slice(start, end);
    const insert = `[${text}](${LINK_ADDRESS})`;
    const address = start + text.length + 3;
    return { from: start, to: end, insert, selectStart: address, selectEnd: address + LINK_ADDRESS.length };
}

function imageEdit(s: TextState, p: Placeholders): Edit {
    const head = `![${p.imageCaption}](assets/`;
    return insertBlock(s, `${head}${IMAGE_FILE})`, [head.length, head.length + IMAGE_FILE.length]);
}

function tableEdit(s: TextState, p: Placeholders): Edit {
    const table = emptyTable(NEW_TABLE_ROWS, NEW_TABLE_COLUMNS, (i) => p.tableColumn(i + 1));
    const block = serializeTable(table);
    // The first header cell sits right after the opening `| `.
    const firstCell = serializeTable({ ...table, header: [table.header[0]], align: ['none'], rows: [] })
        .split('\n')[0]
        .slice(2, -2);
    return insertBlock(s, block, [2, 2 + firstCell.length]);
}

// ---------------------------------------------------------------------------
// Layout

/** A toolbar button: `heading` opens the heading menu, the rest run their action. */
export type ToolbarButtonId = 'heading' | Exclude<ToolbarAction, 'heading2' | 'heading3' | 'heading4' | 'normal'>;

export interface ToolbarItem {
    id: ToolbarButtonId;
    /** Shown on a phone (below `sm`); the rest move into the "More" menu there. */
    phone: boolean;
}

const item = (id: ToolbarButtonId, phone = false): ToolbarItem => ({ id, phone });

/** Buttons in their groups, in order: structure, emphasis, lists, things from elsewhere, extras. */
export const toolbarGroups: ToolbarItem[][] = [
    [item('heading', true)],
    [item('bold', true), item('italic'), item('strike')],
    [item('bullet', true), item('ordered', true), item('task', true), item('quote'), item('outdent'), item('indent')],
    [item('link'), item('image', true), item('table', true)],
    [item('code'), item('divider')]
];

/** The heading menu, top to bottom. There is no level 1: the page already shows the SOP title. */
export const headingChoices: Array<{ action: ToolbarAction; marker: string }> = [
    { action: 'heading2', marker: '##' },
    { action: 'heading3', marker: '###' },
    { action: 'heading4', marker: '####' },
    { action: 'normal', marker: '' }
];

// ---------------------------------------------------------------------------
// Keyboard

/** The key that goes with Ctrl (Cmd on Apple devices) for each shortcut. */
export const shortcutKeys: Partial<Record<ToolbarAction, string>> = {
    bold: 'B',
    italic: 'I',
    link: 'K',
    indent: ']',
    outdent: '['
};

/** The parts of a `KeyboardEvent` that decide what a key press does. */
export interface KeyLike {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    isComposing: boolean;
}

/**
 * What a key press in the textarea does: a toolbar action, `enter` (continue
 * the list), or null for the browser's own handling. Tab is never taken, so
 * focus can always leave the textarea. Shortcuts with Alt are ignored, because
 * AltGr reports Ctrl+Alt and types `[` and `]` on many keyboards.
 */
export function keyAction(e: KeyLike, apple: boolean): ToolbarAction | 'enter' | null {
    if (e.isComposing || e.altKey || e.shiftKey) return null;
    const mod = apple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (e.key === 'Enter') return e.ctrlKey || e.metaKey ? null : 'enter';
    if (!mod) return null;
    const pressed = e.key.toUpperCase();
    for (const [action, k] of Object.entries(shortcutKeys)) {
        if (k === pressed) return action as ToolbarAction;
    }
    return null;
}

/** How a shortcut is written in titles and hints: `Ctrl+B` (with the local word for Ctrl), or `⌘B`. */
export function shortcutLabel(key: string, apple: boolean, ctrlWord: string): string {
    return apple ? `⌘${key}` : `${ctrlWord}+${key}`;
}

/** Whether `navigator.platform` (or `userAgentData.platform`) names an Apple device. */
export function isApplePlatform(platform: string | undefined): boolean {
    return /mac|iphone|ipad|ipod/i.test(platform ?? '');
}

/** Whether this browser runs on an Apple device (Cmd shortcuts). False during server rendering. */
export function browserIsApple(): boolean {
    if (typeof navigator === 'undefined') return false;
    const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
    return isApplePlatform(data?.platform || navigator.platform);
}

/** Roving tabindex: where an arrow, Home or End key moves focus among `count` buttons, or null. */
export function rovingIndex(current: number, key: string, count: number): number | null {
    if (count === 0) return null;
    switch (key) {
        case 'ArrowRight':
            return (current + 1) % count;
        case 'ArrowLeft':
            return (current - 1 + count) % count;
        case 'Home':
            return 0;
        case 'End':
            return count - 1;
        default:
            return null;
    }
}

// ---------------------------------------------------------------------------
// Edits

/** The edit a toolbar button or shortcut makes to the text and selection. */
export function actionEdit(s: TextState, action: ToolbarAction, p: Placeholders): Edit {
    switch (action) {
        case 'heading2':
            return setHeading(s, 2);
        case 'heading3':
            return setHeading(s, 3);
        case 'heading4':
            return setHeading(s, 4);
        case 'normal':
            return setHeading(s, 0);
        case 'bold':
            return toggleInline(s, '**');
        case 'italic':
            return toggleInline(s, '_');
        case 'strike':
            return toggleInline(s, '~~');
        case 'code':
            return toggleInline(s, '`');
        case 'bullet':
        case 'ordered':
        case 'task':
        case 'quote':
            return toggleLinePrefix(s, action);
        case 'indent':
            return indentLines(s, 1);
        case 'outdent':
            return indentLines(s, -1);
        case 'divider':
            return insertBlock(s, '---');
        case 'link':
            return linkEdit(s, p);
        case 'image':
            return imageEdit(s, p);
        case 'table':
            return tableEdit(s, p);
    }
}
