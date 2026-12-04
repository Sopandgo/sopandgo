import { describe, expect, it } from 'vitest';
import type { Edit, TextState } from './edits';
import {
    addColumn,
    addRow,
    cellPaste,
    cellStep,
    deleteColumn,
    deleteRow,
    finishTableEdit,
    insertTableEdit,
    pickerStep,
    placeCells,
    rowBelowEdit,
    setAlign,
    startTableEdit,
    tableSize,
    tidyTableEdit
} from './tableEditor';
import type { Table } from './tables';

const column = (n: number) => `Column ${n}`;

/** `^` marks the caret (tables are full of `|`). */
function at(marked: string): TextState {
    const caret = marked.indexOf('^');
    return { text: marked.slice(0, caret) + marked.slice(caret + 1), start: caret, end: caret };
}

/** The text after the edit, with `^` at the caret or `{…}` around the selection. */
function after(text: string, e: Edit): string {
    const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
    if (e.selectStart === e.selectEnd) return out.slice(0, e.selectStart) + '^' + out.slice(e.selectStart);
    return out.slice(0, e.selectStart) + '{' + out.slice(e.selectStart, e.selectEnd) + '}' + out.slice(e.selectEnd);
}

const lines = (...l: string[]) => l.join('\n');

describe('insertTableEdit', () => {
    it('inserts the picked size, counting the header as a row, with the first header cell selected', () => {
        const s = at('Intro^');
        expect(after(s.text, insertTableEdit(s, { columns: 2, rows: 3 }, column))).toBe(
            'Intro\n\n| {Column 1} | Column 2 |\n| --- | --- |\n|  |  |\n|  |  |\n\n'
        );
    });

    it('inserts a header-only table when one row is picked', () => {
        const s = at('^');
        expect(after(s.text, insertTableEdit(s, { columns: 1, rows: 1 }, column))).toBe('| {Column 1} |\n| --- |\n\n');
    });
});

describe('startTableEdit and finishTableEdit', () => {
    it('writes nothing when Update is chosen without changes', () => {
        const sources = [
            lines('| A | B |', '| --- | ---: |', '| 1 | 2 |'),
            lines('A | B', ':-- | --:', '1 | 2'),
            lines('|A|B|', '|-|-|', '|1|2|'),
            lines('| Reagent | Amount |', '| ------- | -----: |', '| NaCl    |  8.0 g |')
        ];
        for (const src of sources) {
            const { session, table } = startTableEdit(src)!;
            expect(finishTableEdit(session, table), src).toBeNull();
        }
    });

    it('writes the whole table in canonical form after a change', () => {
        const { session, table } = startTableEdit(lines('A | B', ':-- | --:', '1 | 2'))!;
        table.rows[0][1] = 'two | three';
        expect(finishTableEdit(session, table)).toBe(lines('| A | B |', '| :--- | ---: |', '| 1 | two \\| three |'));
    });

    it('keeps a tidied table tidy', () => {
        const { session, table } = startTableEdit(lines('| A   | B   |', '| --- | --- |', '| one | two |'))!;
        table.rows[0][0] = 'eleven';
        expect(finishTableEdit(session, table)).toBe(lines('| A      | B   |', '| ------ | --- |', '| eleven | two |'));
    });

    it('shows extra cells and removes them on Update, even without other changes', () => {
        const opened = startTableEdit(lines('| A | B |', '| --- | --- |', '| 1 | 2 |', '| 3 | 4 | x | y |'))!;
        expect(opened.extras).toEqual([{ row: 2, cells: ['x', 'y'] }]);
        expect(opened.table.rows).toEqual([
            ['1', '2'],
            ['3', '4']
        ]);
        expect(finishTableEdit(opened.session, opened.table)).toBe(
            lines('| A | B |', '| --- | --- |', '| 1 | 2 |', '| 3 | 4 |')
        );
    });

    it('fills in missing cells on Update', () => {
        const { session, table, extras } = startTableEdit(lines('| A | B |', '| --- | --- |', '| 1 |'))!;
        expect(extras).toEqual([]);
        expect(finishTableEdit(session, table)).toBe(lines('| A | B |', '| --- | --- |', '| 1 |  |'));
    });

    it('turns line breaks in cells into spaces', () => {
        const { session, table } = startTableEdit(lines('| A |', '| --- |', '| 1 |'))!;
        table.rows[0][0] = 'one\ntwo';
        expect(finishTableEdit(session, table)).toBe(lines('| A |', '| --- |', '| one two |'));
    });

    it('returns null for text that is not a table', () => {
        expect(startTableEdit('just text')).toBeNull();
    });
});

describe('grid operations', () => {
    const base = (): Table => ({ header: ['A', 'B'], align: ['none', 'right'], rows: [['1', '2']] });

    it('adds an empty row at the end', () => {
        expect(addRow(base()).rows).toEqual([
            ['1', '2'],
            ['', '']
        ]);
    });

    it('adds a column with the next header label', () => {
        expect(addColumn(base(), column)).toEqual({
            header: ['A', 'B', 'Column 3'],
            align: ['none', 'right', 'none'],
            rows: [['1', '2', '']]
        });
    });

    it('deletes a data row', () => {
        expect(deleteRow(base(), 0).rows).toEqual([]);
    });

    it('deletes a column but never the last one', () => {
        const one = deleteColumn(base(), 0);
        expect(one).toEqual({ header: ['B'], align: ['right'], rows: [['2']] });
        expect(deleteColumn(one, 0)).toEqual(one);
    });

    it('sets an alignment, and pressing the pressed one again clears it', () => {
        expect(setAlign(base(), 0, 'center').align).toEqual(['center', 'right']);
        expect(setAlign(base(), 1, 'right').align).toEqual(['none', 'none']);
    });

    it('does not change the table it is given', () => {
        const t = base();
        addRow(t);
        addColumn(t, column);
        deleteRow(t, 0);
        deleteColumn(t, 0);
        setAlign(t, 0, 'left');
        expect(t).toEqual(base());
    });
});

describe('cellPaste', () => {
    it('leaves a plain one-line paste to the browser', () => {
        expect(cellPaste('just text')).toBeNull();
    });

    it('reads tab-separated cells as a block', () => {
        expect(cellPaste('a\tb\r\nc\td\r\n')).toEqual({
            kind: 'cells',
            grid: [
                ['a', 'b'],
                ['c', 'd']
            ],
            lineBreaks: false
        });
    });

    it('turns line breaks inside a quoted spreadsheet cell into spaces', () => {
        expect(cellPaste('"one\ntwo"\tb')).toEqual({ kind: 'cells', grid: [['one two', 'b']], lineBreaks: true });
    });

    it('pastes lines without tabs as one cell, joined with spaces', () => {
        expect(cellPaste('one\ntwo\n')).toEqual({ kind: 'text', text: 'one two', lineBreaks: true });
    });
});

describe('placeCells', () => {
    it('fills cells from the one pasted into, rightwards and down', () => {
        const t: Table = { header: ['A', 'B'], align: ['none', 'none'], rows: [['1', '2'], ['3', '4']] };
        expect(placeCells(t, 1, 1, [['x'], ['y']], column).rows).toEqual([
            ['1', 'x'],
            ['3', 'y']
        ]);
    });

    it('grows the table when the block does not fit, labelling new columns', () => {
        const t: Table = { header: ['A'], align: ['left'], rows: [['1']] };
        expect(
            placeCells(
                t,
                1,
                0,
                [
                    ['a', 'b'],
                    ['c', 'd']
                ],
                column
            )
        ).toEqual({
            header: ['A', 'Column 2'],
            align: ['left', 'none'],
            rows: [
                ['a', 'b'],
                ['c', 'd']
            ]
        });
    });

    it('writes into the header when pasted into it', () => {
        const t: Table = { header: ['A'], align: ['none'], rows: [] };
        expect(placeCells(t, 0, 0, [['H1', 'H2'], ['v1', 'v2']], column)).toEqual({
            header: ['H1', 'H2'],
            align: ['none', 'none'],
            rows: [['v1', 'v2']]
        });
    });
});

describe('pickerStep', () => {
    const max = { columns: 8, rows: 6 };
    const cases: Array<[string, { columns: number; rows: number }, { columns: number; rows: number } | null]> = [
        ['ArrowRight', { columns: 3, rows: 3 }, { columns: 4, rows: 3 }],
        ['ArrowLeft', { columns: 3, rows: 3 }, { columns: 2, rows: 3 }],
        ['ArrowDown', { columns: 3, rows: 3 }, { columns: 3, rows: 4 }],
        ['ArrowUp', { columns: 3, rows: 3 }, { columns: 3, rows: 2 }],
        ['ArrowLeft', { columns: 1, rows: 1 }, { columns: 1, rows: 1 }],
        ['ArrowRight', { columns: 8, rows: 6 }, { columns: 8, rows: 6 }],
        ['ArrowDown', { columns: 8, rows: 6 }, { columns: 8, rows: 6 }],
        ['Home', { columns: 5, rows: 4 }, { columns: 1, rows: 4 }],
        ['End', { columns: 5, rows: 4 }, { columns: 8, rows: 4 }],
        ['a', { columns: 5, rows: 4 }, null]
    ];
    for (const [key, from, to] of cases) {
        it(`${key} from ${from.columns} × ${from.rows}`, () => {
            expect(pickerStep(key, from, max)).toEqual(to);
        });
    }
});

describe('cellStep', () => {
    const size = { rows: 3, columns: 2 };
    const middle = { atStart: false, atEnd: false };
    const start = { atStart: true, atEnd: false };
    const end = { atStart: false, atEnd: true };
    const cases: Array<[string, string, { row: number; column: number }, typeof middle, { row: number; column: number } | null]> = [
        ['moves up', 'ArrowUp', { row: 1, column: 0 }, middle, { row: 0, column: 0 }],
        ['stops at the header', 'ArrowUp', { row: 0, column: 0 }, middle, null],
        ['moves down', 'ArrowDown', { row: 1, column: 1 }, middle, { row: 2, column: 1 }],
        ['stops at the last row', 'ArrowDown', { row: 2, column: 1 }, middle, null],
        ['Enter moves down like a spreadsheet', 'Enter', { row: 0, column: 1 }, middle, { row: 1, column: 1 }],
        ['left only from the start of the text', 'ArrowLeft', { row: 1, column: 1 }, middle, null],
        ['left from the start', 'ArrowLeft', { row: 1, column: 1 }, start, { row: 1, column: 0 }],
        ['right only from the end of the text', 'ArrowRight', { row: 1, column: 0 }, start, null],
        ['right from the end', 'ArrowRight', { row: 1, column: 0 }, end, { row: 1, column: 1 }],
        ['stops at the last column', 'ArrowRight', { row: 1, column: 1 }, end, null],
        ['ignores other keys', 'x', { row: 1, column: 1 }, middle, null]
    ];
    for (const [name, key, from, caret, to] of cases) {
        it(name, () => {
            expect(cellStep(key, from, size, caret)).toEqual(to);
        });
    }
});

describe('tableSize', () => {
    it('counts the header as a row', () => {
        expect(tableSize({ header: ['A', 'B', 'C'], align: ['none', 'none', 'none'], rows: [[], [], []] })).toEqual({
            columns: 3,
            rows: 4
        });
    });
});

/** Applies an edit found at the caret of a `^`-marked text. */
function barAction(marked: string, action: (text: string, offset: number) => Edit | null): string | null {
    const s = at(marked);
    const e = action(s.text, s.start);
    return e ? after(s.text, e) : null;
}

describe('tidyTableEdit', () => {
    it('lines up the columns of the table at the cursor and keeps the caret in its cell', () => {
        expect(barAction(lines('Intro', '', '| A | Long |', '| --- | --- |', '| x^ | y |', '', 'End'), tidyTableEdit)).toBe(
            lines('Intro', '', '| A   | Long |', '| --- | ---- |', '| x^   | y    |', '', 'End')
        );
    });

    it('only touches the table', () => {
        const s = at(lines('a  |  b', '', '| A |', '| - |', '| x^ |', '', 'c  |  d'));
        const e = tidyTableEdit(s.text, s.start)!;
        expect(s.text.slice(0, e.from)).toBe('a  |  b\n\n');
        expect(s.text.slice(e.to)).toBe('\n\nc  |  d');
    });

    it('changes nothing in a table that is already tidy', () => {
        const s = at(lines('| A   | Long |', '| --- | ---- |', '| x^   | y    |'));
        const e = tidyTableEdit(s.text, s.start)!;
        expect(e.insert).toBe(s.text.slice(e.from, e.to));
    });

    it('returns null outside a table', () => {
        expect(barAction('Just text^', tidyTableEdit)).toBeNull();
    });
});

describe('rowBelowEdit', () => {
    it('adds an empty row below the cursor row with the caret in its first cell', () => {
        expect(barAction(lines('| A | B |', '| --- | --- |', '| 1^ | 2 |', '| 3 | 4 |'), rowBelowEdit)).toBe(
            lines('| A | B |', '| --- | --- |', '| 1 | 2 |', '| ^ |  |', '| 3 | 4 |')
        );
    });

    it('adds the first data row when the cursor is in the header', () => {
        expect(barAction(lines('| A^ | B |', '| --- | --- |', '| 1 | 2 |'), rowBelowEdit)).toBe(
            lines('| A | B |', '| --- | --- |', '| ^ |  |', '| 1 | 2 |')
        );
    });

    it('pads the new row in a tidy table', () => {
        expect(barAction(lines('| A   | Long |', '| --- | ---- |', '| x   | y^    |'), rowBelowEdit)).toBe(
            lines('| A   | Long |', '| --- | ---- |', '| x   | y    |', '| ^    |      |')
        );
    });

    it('returns null outside a table', () => {
        expect(barAction('Just text^', rowBelowEdit)).toBeNull();
    });
});
