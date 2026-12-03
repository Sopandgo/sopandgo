import { describe, expect, it } from 'vitest';
import type { Edit, TextState } from './edits';
import {
    actionEdit,
    isApplePlatform,
    keyAction,
    rovingIndex,
    shortcutLabel,
    toolbarGroups,
    type KeyLike,
    type Placeholders,
    type ToolbarAction
} from './toolbar';

function apply(s: TextState, e: Edit): TextState {
    return { text: s.text.slice(0, e.from) + e.insert + s.text.slice(e.to), start: e.selectStart, end: e.selectEnd };
}

/** `|` marks the caret; the first `[` and the last `]` mark a selection. */
function state(marked: string): TextState {
    const caret = marked.indexOf('|');
    if (caret !== -1) return { text: marked.slice(0, caret) + marked.slice(caret + 1), start: caret, end: caret };
    const open = marked.indexOf('[');
    const close = marked.lastIndexOf(']');
    const text = marked.slice(0, open) + marked.slice(open + 1, close) + marked.slice(close + 1);
    return { text, start: open, end: close - 1 };
}

/** Like `state`, but uses `{` `}` for a selection so markdown brackets stay readable. */
function show(s: TextState): string {
    if (s.start === s.end) return s.text.slice(0, s.start) + '|' + s.text.slice(s.start);
    return s.text.slice(0, s.start) + '{' + s.text.slice(s.start, s.end) + '}' + s.text.slice(s.end);
}

const placeholders: Placeholders = {
    linkText: 'Link text',
    imageCaption: 'Caption',
    tableColumn: (n) => `Column ${n}`
};

function run(marked: string, action: ToolbarAction): string {
    const s = state(marked);
    return show(apply(s, actionEdit(s, action, placeholders)));
}

describe('actionEdit', () => {
    const cases: Array<[ToolbarAction, string, string]> = [
        ['bold', 'Mix [well] now', 'Mix **{well}** now'],
        ['italic', 'Mix [well] now', 'Mix _{well}_ now'],
        ['strike', 'Mix [well] now', 'Mix ~~{well}~~ now'],
        ['code', 'Set [37 °C] now', 'Set `{37 °C}` now'],
        ['heading2', 'Purpose|', '## Purpose|'],
        ['heading3', 'Purpose|', '### Purpose|'],
        ['heading4', 'Purpose|', '#### Purpose|'],
        ['normal', '## Purpose|', 'Purpose|'],
        ['bullet', 'Gloves|', '- Gloves|'],
        ['ordered', 'Dissolve|', '1. Dissolve|'],
        ['task', 'Gloves|', '- [ ] Gloves|'],
        ['quote', 'Caution|', '> Caution|'],
        ['indent', '- one\n- two|', '- one\n  - two|'],
        ['outdent', '- one\n  - two|', '- one\n- two|'],
        ['divider', 'Intro|', 'Intro\n\n---\n\n|']
    ];
    it.each(cases)('%s: %j gives %j', (action, input, expected) => {
        expect(run(input, action)).toBe(expected);
    });

    it('turns the selected text into a link and selects the address to type over', () => {
        expect(run('See [the manual] first', 'link')).toBe('See [the manual]({https://}) first');
    });

    it('inserts a link with its text selected when nothing is selected', () => {
        expect(run('See | first', 'link')).toBe('See [{Link text}](https://) first');
    });

    it('does not put a selection over several lines inside a link', () => {
        expect(run('[one\ntwo]', 'link')).toBe('one\ntwo[{Link text}](https://)');
    });

    it('inserts an image as its own block with the file name selected', () => {
        expect(run('Intro|\nOutro', 'image')).toBe('Intro\n\n![Caption](assets/{filename.png})\n\nOutro');
    });

    it('inserts a three by three table with the first header cell selected', () => {
        expect(run('Intro|', 'table')).toBe(
            'Intro\n\n| {Column 1} | Column 2 | Column 3 |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |\n\n'
        );
    });
});

function key(k: string, mods: Partial<KeyLike> = {}): KeyLike {
    return { key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...mods };
}

describe('keyAction', () => {
    const ctrl = { ctrlKey: true };
    const cases: Array<[string, KeyLike, ReturnType<typeof keyAction>]> = [
        ['Ctrl+B', key('b', ctrl), 'bold'],
        ['Ctrl+B with caps lock', key('B', ctrl), 'bold'],
        ['Ctrl+I', key('i', ctrl), 'italic'],
        ['Ctrl+K', key('k', ctrl), 'link'],
        ['Ctrl+]', key(']', ctrl), 'indent'],
        ['Ctrl+[', key('[', ctrl), 'outdent'],
        ['Enter', key('Enter'), 'enter'],
        ['plain b', key('b'), null],
        ['Tab', key('Tab'), null],
        ['Shift+Tab', key('Tab', { shiftKey: true }), null],
        ['Ctrl+Tab', key('Tab', ctrl), null],
        ['Ctrl+Shift+K (browser console)', key('K', { ctrlKey: true, shiftKey: true }), null],
        // AltGr is Ctrl+Alt on Windows: AltGr+9 types `]` on a German keyboard.
        ['AltGr+]', key(']', { ctrlKey: true, altKey: true }), null],
        ['Shift+Enter', key('Enter', { shiftKey: true }), null],
        ['Ctrl+Enter', key('Enter', ctrl), null],
        ['Enter while composing (IME)', key('Enter', { isComposing: true }), null],
        ['Cmd+B off Apple', key('b', { metaKey: true }), null]
    ];
    it.each(cases)('%s', (_name, e, expected) => {
        expect(keyAction(e, false)).toBe(expected);
    });

    it('uses Cmd instead of Ctrl on Apple devices', () => {
        expect(keyAction(key('b', { metaKey: true }), true)).toBe('bold');
        expect(keyAction(key('b', { ctrlKey: true }), true)).toBeNull();
    });
});

describe('shortcutLabel', () => {
    it('names the key with the local word for Ctrl', () => {
        expect(shortcutLabel('B', false, 'Ctrl')).toBe('Ctrl+B');
        expect(shortcutLabel(']', false, 'Strg')).toBe('Strg+]');
    });

    it('uses the command sign on Apple devices', () => {
        expect(shortcutLabel('K', true, 'Ctrl')).toBe('⌘K');
    });
});

describe('isApplePlatform', () => {
    it.each([
        ['MacIntel', true],
        ['macOS', true],
        ['iPhone', true],
        ['iPad', true],
        ['Win32', false],
        ['Linux x86_64', false],
        ['', false],
        [undefined, false]
    ])('%j is %s', (platform, expected) => {
        expect(isApplePlatform(platform)).toBe(expected);
    });
});

describe('rovingIndex', () => {
    it.each([
        ['ArrowRight', 0, 1],
        ['ArrowRight', 4, 0],
        ['ArrowLeft', 0, 4],
        ['ArrowLeft', 3, 2],
        ['Home', 3, 0],
        ['End', 1, 4],
        ['ArrowDown', 1, null],
        ['Tab', 1, null]
    ])('%s from %i goes to %s', (k, from, expected) => {
        expect(rovingIndex(from, k, 5)).toBe(expected);
    });
});

describe('toolbarGroups', () => {
    const items = toolbarGroups.flat();

    it('keeps Heading, Bold, the three lists, Table and Image on a phone', () => {
        expect(items.filter((i) => i.phone).map((i) => i.id)).toEqual([
            'heading',
            'bold',
            'bullet',
            'ordered',
            'task',
            'image',
            'table'
        ]);
    });

    it('offers every action that has no menu of its own', () => {
        expect(items.map((i) => i.id)).toEqual([
            'heading',
            'bold',
            'italic',
            'strike',
            'bullet',
            'ordered',
            'task',
            'quote',
            'outdent',
            'indent',
            'link',
            'image',
            'table',
            'code',
            'divider'
        ]);
    });
});
