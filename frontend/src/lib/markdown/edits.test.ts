import { describe, expect, it } from 'vitest';
import {
    continueList,
    indentLines,
    insertBlock,
    setHeading,
    toggleInline,
    toggleLinePrefix,
    type Edit,
    type InlineMarker,
    type TextState
} from './edits';

/** Applies an edit the way the textarea would, and returns the new state. */
function apply(s: TextState, e: Edit): TextState {
    return { text: s.text.slice(0, e.from) + e.insert + s.text.slice(e.to), start: e.selectStart, end: e.selectEnd };
}

/**
 * Builds a state from text with `|` marking the caret, or the first `[` and the
 * last `]` marking a selection.
 */
function state(marked: string): TextState {
    const caret = marked.indexOf('|');
    if (caret !== -1) return { text: marked.slice(0, caret) + marked.slice(caret + 1), start: caret, end: caret };
    const open = marked.indexOf('[');
    const close = marked.lastIndexOf(']');
    const text = marked.slice(0, open) + marked.slice(open + 1, close) + marked.slice(close + 1);
    return { text, start: open, end: close - 1 };
}

/** Renders a state back to the `|` / `[ ]` notation. */
function show(s: TextState): string {
    if (s.start === s.end) return s.text.slice(0, s.start) + '|' + s.text.slice(s.start);
    return s.text.slice(0, s.start) + '[' + s.text.slice(s.start, s.end) + ']' + s.text.slice(s.end);
}

describe('toggleInline', () => {
    it('replaces only the selected word plus the markers', () => {
        const s = state('A long line of text where [word] sits in the middle of it.');
        const e = toggleInline(s, '**');
        expect(e).toMatchObject({ from: 26, to: 30, insert: '**word**' });
        expect(show(apply(s, e))).toBe('A long line of text where **[word]** sits in the middle of it.');
    });

    const cases: Array<[string, InlineMarker, string]> = [
        ['Mix the [buffer] well.', '_', 'Mix the _[buffer]_ well.'],
        ['Mix the [buffer] well.', '~~', 'Mix the ~~[buffer]~~ well.'],
        ['Run [npm ci] first.', '`', 'Run `[npm ci]` first.'],
        ['Mix the buf|fer well.', '**', 'Mix the **buf|fer** well.'],
        ['Mix the |', '**', 'Mix the **|**'],
        ['[Mix the ]buffer', '**', '**[Mix the]** buffer'],
        ['## [Safety notes]', '**', '## **[Safety notes]**'],
        ['[- first\n- second]', '**', '- [**first**\n- **second**]'],
        ['[one\n\ntwo]', '_', '[_one_\n\n_two_]'],
        ['[**one**\ntwo]', '**', '[**one**\n**two**]']
    ];
    it.each(cases)('%j with %s gives %j', (input, marker, expected) => {
        const s = state(input);
        expect(show(apply(s, toggleInline(s, marker)))).toBe(expected);
    });

    const roundTrips: Array<[string, InlineMarker]> = [
        ['A long line of text where [word] sits.', '**'],
        ['A long line of text where [word ]sits.', '**'],
        ['A long line of text where wo|rd sits.', '_'],
        ['Empty |', '~~'],
        ['[- first\n- second]', '**'],
        ['1. [first]', '`'],
        ['> [quoted words]', '~~']
    ];
    it.each(roundTrips)('restores %j when %s is applied twice', (input, marker) => {
        const s = state(input);
        const once = apply(s, toggleInline(s, marker));
        const twice = apply(once, toggleInline(once, marker));
        expect(twice.text).toBe(s.text);
    });

    it('removes markers around a selection that includes them', () => {
        const s = state('Mix the [**buffer**] well.');
        expect(show(apply(s, toggleInline(s, '**')))).toBe('Mix the [buffer] well.');
    });

    it('does not leave a carriage return inside the new markers', () => {
        const s = state('[one\r\ntwo]\r\nthree');
        const out = apply(s, toggleInline(s, '**'));
        expect(out.text).toBe('**one**\n**two**\r\nthree');
        expect(out.text).not.toMatch(/\r(?!\n)/);
    });
});

describe('setHeading', () => {
    it('inserts only the heading marker in front of the line', () => {
        const s = state('Intro\nSafe|ty\nOutro');
        const e = setHeading(s, 2);
        expect(e).toMatchObject({ from: 6, to: 6, insert: '## ' });
        expect(show(apply(s, e))).toBe('Intro\n## Safe|ty\nOutro');
    });

    const cases: Array<[string, 0 | 2 | 3 | 4, string]> = [
        ['## Safe|ty', 3, '### Safe|ty'],
        ['#### Safe|ty', 0, 'Safe|ty'],
        ['# Ti|tle', 2, '## Ti|tle'],
        ['|', 2, '## |'],
        ['[one\n\ntwo]', 4, '[#### one\n\n#### two]'],
        ['## Safe|ty', 2, '## Safe|ty'],
        ['#hashtag|', 2, '## #hashtag|']
    ];
    it.each(cases)('%j at level %i gives %j', (input, level, expected) => {
        const s = state(input);
        expect(show(apply(s, setHeading(s, level)))).toBe(expected);
    });

    it('never writes a level 1 heading', () => {
        for (const level of [0, 2, 3, 4] as const) {
            const s = state('Ti|tle');
            expect(apply(s, setHeading(s, level)).text).not.toMatch(/^# /m);
        }
    });

    it('keeps CRLF line endings intact', () => {
        const s = state('[one\r\ntwo]\r\n');
        expect(apply(s, setHeading(s, 2)).text).toBe('## one\r\n## two\r\n');
    });
});

describe('toggleLinePrefix', () => {
    type Kind = 'bullet' | 'ordered' | 'task' | 'quote';

    it('inserts only the list marker', () => {
        const s = state('Intro\nWear gloves|\nOutro');
        expect(toggleLinePrefix(s, 'bullet')).toMatchObject({ from: 6, to: 6, insert: '- ' });
    });

    const cases: Array<[string, Kind, string]> = [
        ['Wear gloves|', 'bullet', '- Wear gloves|'],
        ['|', 'task', '- [ ] |'],
        ['|', 'quote', '> |'],
        ['[one\ntwo\nthree]', 'ordered', '[1. one\n2. two\n3. three]'],
        ['[one\n\ntwo]', 'bullet', '[- one\n\n- two]'],
        ['[one\n\ntwo]', 'quote', '[> one\n>\n> two]'],
        // Switching kinds replaces the marker instead of stacking.
        ['[- one\n* two]', 'ordered', '[1. one\n2. two]'],
        ['[1. one\n2. two]', 'task', '[- [ ] one\n- [ ] two]'],
        ['[- [x] one\n- [ ] two]', 'bullet', '[- one\n- two]'],
        ['[*   one\n*   two]', 'task', '[* [ ] one\n* [ ] two]'],
        // Mixed selections are brought to the chosen kind.
        ['[- one\ntwo]', 'bullet', '[- one\n- two]'],
        // Ordered lists renumber from the first selected item's number.
        ['[3. one\n- two\nthree]', 'ordered', '[3. one\n4. two\n5. three]'],
        ['[1. one\n  - sub\n  - sub\n7. two]', 'ordered', '[1. one\n  1. sub\n  2. sub\n2. two]'],
        // Indentation and quotes stay where they are.
        ['  nested|', 'bullet', '  - nested|'],
        ['> [one\n> two]', 'bullet', '> - [one\n> - two]'],
        ['- [one\n- two]', 'bullet', '[one\ntwo]'],
        ['1.  Word import|', 'ordered', 'Word import|'],
        ['> [one\n>\n> two]', 'quote', '[one\n\ntwo]']
    ];
    it.each(cases)('%j as %s gives %j', (input, kind, expected) => {
        const s = state(input);
        expect(show(apply(s, toggleLinePrefix(s, kind)))).toBe(expected);
    });

    const roundTrips: Array<[string, Kind]> = [
        ['Wear gloves|', 'bullet'],
        ['[one\ntwo\n\nthree]', 'ordered'],
        ['[one\ntwo]', 'task'],
        ['[one\n  indented\n\n> quoted]', 'quote'],
        ['  nested|', 'bullet'],
        ['|', 'quote'],
        ['|', 'task']
    ];
    it.each(roundTrips)('restores %j when %s is applied twice', (input, kind) => {
        const s = state(input);
        const once = apply(s, toggleLinePrefix(s, kind));
        expect(once.text).not.toBe(s.text);
        const twice = apply(once, toggleLinePrefix(once, kind));
        expect(twice.text).toBe(s.text);
    });

    it('keeps CRLF line endings intact', () => {
        const s = state('[one\r\ntwo]\r\nthree');
        const out = apply(s, toggleLinePrefix(s, 'ordered')).text;
        expect(out).toBe('1. one\r\n2. two\r\nthree');
    });
});

describe('indentLines', () => {
    it('inserts only the indentation', () => {
        const s = state('- one\n- tw|o');
        expect(indentLines(s, 1)).toMatchObject({ from: 6, to: 6, insert: '  ' });
    });

    const cases: Array<[string, 1 | -1, string]> = [
        // Indenting nests the item under the one above, at that item's text.
        ['- one\n- tw|o', 1, '- one\n  - tw|o'],
        ['1. one\n2. tw|o', 1, '1. one\n   2. tw|o'],
        ['- one\n  - two\n  - thr|ee', 1, '- one\n  - two\n    - thr|ee'],
        ['- one\n[- two\n  - sub]', 1, '- one\n[  - two\n    - sub]'],
        ['> - one\n> - tw|o', 1, '> - one\n>   - tw|o'],
        // Outdenting moves the item back to its parent's level.
        ['- one\n  - tw|o', -1, '- one\n- tw|o'],
        ['1. one\n   - tw|o', -1, '1. one\n- tw|o'],
        ['- one\n  - two\n    - thr|ee', -1, '- one\n  - two\n  - thr|ee'],
        // Nothing to nest under, or nothing to move back to: no change.
        ['- on|e', 1, '- on|e'],
        ['- one\n  - tw|o', 1, '- one\n  - tw|o'],
        ['- on|e', -1, '- on|e'],
        ['Plain te|xt', 1, 'Plain te|xt']
    ];
    it.each(cases)('%j by %i gives %j', (input, dir, expected) => {
        const s = state(input);
        expect(show(apply(s, indentLines(s, dir)))).toBe(expected);
    });

    it('restores the text when indented and outdented again', () => {
        const s = state('1. one\n[2. two\n   - sub\n\n   more]\n3. three');
        const once = apply(s, indentLines(s, 1));
        expect(once.text).not.toBe(s.text);
        expect(apply(once, indentLines(once, -1)).text).toBe(s.text);
    });

    it('keeps CRLF line endings intact', () => {
        const s = state('- one\r\n- tw|o\r\n');
        expect(apply(s, indentLines(s, 1)).text).toBe('- one\r\n  - two\r\n');
    });
});

describe('insertBlock', () => {
    const table = '| A | B |\n| --- | --- |\n|  |  |';

    const cases: Array<[string, string]> = [
        ['Intro|', 'Intro\n\nBLOCK\n\n|'],
        ['Intro\n|', 'Intro\n\nBLOCK\n\n|'],
        ['Intro\n\n|', 'Intro\n\nBLOCK\n\n|'],
        ['|', 'BLOCK\n\n|'],
        ['Intro\n\n|\n\nOutro', 'Intro\n\nBLOCK\n\n|Outro'],
        ['Intro\n|\nOutro', 'Intro\n\nBLOCK\n\n|Outro'],
        ['Intro\n\n\n|\n\n\nOutro', 'Intro\n\n\nBLOCK\n\n|\nOutro'],
        ['Intro [replace me] outro', 'Intro\n\nBLOCK\n\n|outro']
    ];
    it.each(cases)('%j gives %j', (input, expected) => {
        const s = state(input);
        expect(show(apply(s, insertBlock(s, 'BLOCK')))).toBe(expected);
    });

    it('does not add a third blank line around the cursor', () => {
        const s = state('Intro\n\n|\n\nOutro');
        const out = apply(s, insertBlock(s, table)).text;
        expect(out).toBe(`Intro\n\n${table}\n\nOutro`);
        expect(out).not.toMatch(/\n\n\n/);
    });

    it('turns CRLF in the block into LF and drops its surrounding blank lines', () => {
        const s = state('Intro\r\n|');
        const e = insertBlock(s, '\r\n| A |\r\n| --- |\r\n\r\n');
        expect(e.insert).not.toContain('\r');
        expect(apply(s, e).text).toBe('Intro\r\n\n| A |\n| --- |\n\n');
    });

    it('counts CRLF blank lines as blank lines', () => {
        const s = state('Intro\r\n\r\n|\r\n\r\nOutro');
        expect(apply(s, insertBlock(s, 'BLOCK')).text).toBe('Intro\r\n\r\nBLOCK\r\n\r\nOutro');
    });

    it('can select a placeholder inside the block instead of moving past it', () => {
        const s = state('Intro\n|\nOutro');
        const e = insertBlock(s, '![Caption](assets/filename.png)', [18, 30]);
        expect(show(apply(s, e))).toBe('Intro\n\n![Caption](assets/[filename.png])\n\nOutro');
    });

    it('measures the placeholder from the block without its leading blank lines', () => {
        const s = state('|');
        const e = insertBlock(s, '\n\n| A |\n| --- |', [2, 3]);
        expect(show(apply(s, e))).toBe('| [A] |\n| --- |\n\n');
    });
});

describe('continueList', () => {
    it('inserts only the line break and the next marker', () => {
        const s = state('Intro\n- one|\nOutro');
        expect(continueList(s)).toMatchObject({ from: 11, to: 11, insert: '\n- ' });
    });

    const cases: Array<[string, string]> = [
        ['- one|', '- one\n- |'],
        ['* one|', '* one\n* |'],
        ['+ one|', '+ one\n+ |'],
        ['1. one|', '1. one\n2. |'],
        ['9) one|', '9) one\n10) |'],
        ['- [ ] one|', '- [ ] one\n- [ ] |'],
        ['- [x] done|', '- [x] done\n- [ ] |'],
        ['* [X] done|', '* [X] done\n* [ ] |'],
        ['> quoted|', '> quoted\n> |'],
        ['  - nested|', '  - nested\n  - |'],
        ['> - in a quote|', '> - in a quote\n> - |'],
        ['1.  Word import|', '1.  Word import\n2.  |'],
        ['-   Word import|', '-   Word import\n-   |'],
        ['- one| two', '- one\n- |two'],
        // An empty item ends the list: the marker goes, and no new line is added.
        ['- |', '|'],
        ['Intro\n- [ ] |', 'Intro\n|'],
        ['1. one\n2. |', '1. one\n|'],
        ['  - |', '|'],
        ['> - |', '> |'],
        ['> |', '|']
    ];
    it.each(cases)('%j gives %j', (input, expected) => {
        const s = state(input);
        const e = continueList(s);
        expect(e).not.toBeNull();
        expect(show(apply(s, e!))).toBe(expected);
    });

    it.each(['Plain text|', '## Heading|', '-| one', '[- one]', ''])('leaves Enter alone in %j', (input) => {
        expect(continueList(state(input || '|'))).toBeNull();
    });

    it('does not leave a stray carriage return', () => {
        for (const input of ['- one|\r\n- two', '- |\r\nnext', '- [x] done|\r\n']) {
            const s = state(input);
            const e = continueList(s)!;
            expect(e.insert).not.toContain('\r');
            expect(apply(s, e).text).not.toMatch(/\r(?!\n)/);
        }
    });
});
