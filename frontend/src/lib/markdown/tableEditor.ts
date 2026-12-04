/**
 * Editing tables in the draft without typing pipes: the toolbar's size picker,
 * the table dialog and the "cursor in table" bar. Pure functions over the
 * `tables.ts` model; the Svelte components only wire events to them.
 *
 * Rows are counted the way people see a table: the header is a row. The picker
 * and the bar say "Rows: 4" for a header and three data rows.
 */

import { insertBlock, type Edit, type TextState } from './edits';
import { emptyTable, fromTsv, parseTable, serializeTable, splitRow, tableAt, type Align, type Table } from './tables';

/** Columns × rows (the header included). */
export interface TableSize {
    columns: number;
    rows: number;
}

/**
 * Inserts an empty table of the given size as its own block, with the first
 * header cell selected so typing replaces it.
 */
export function insertTableEdit(s: TextState, size: TableSize, headerLabel: (n: number) => string): Edit {
    const table = emptyTable(Math.max(0, size.rows - 1), Math.max(1, size.columns), (i) => headerLabel(i + 1));
    const block = serializeTable(table);
    // The first header cell sits right after the opening `| `.
    const firstCell = serializeTable({ header: [table.header[0]], align: ['none'], rows: [] })
        .split('\n')[0]
        .slice(2, -2);
    return insertBlock(s, block, [2, 2 + firstCell.length]);
}

// ---------------------------------------------------------------------------
// Table dialog

/** Cells beyond the header's columns in one data row (1-based), which no renderer shows. */
export interface ExtraCells {
    row: number;
    cells: string[];
}

/** What the dialog remembers about the table it opened, to tell whether Update changes anything. */
export interface TableEditSession {
    /** The grid as opened (rectangular). */
    original: Table;
    /** A row has more or fewer cells than the header, so Update rewrites the table even unchanged. */
    ragged: boolean;
    /** The source was tidied (padded columns), so a rewrite stays tidy. */
    padded: boolean;
}

/**
 * Opens a table's source text for the dialog: a rectangular grid to edit (short
 * rows filled with empty cells, extra cells left out) and the extra cells, which
 * the dialog lists because Update removes them. Null when the text is not one table.
 */
export function startTableEdit(src: string): { session: TableEditSession; table: Table; extras: ExtraCells[] } | null {
    const parsed = parseTable(src);
    if (!parsed) return null;
    const columns = parsed.header.length;
    const extras: ExtraCells[] = [];
    parsed.rows.forEach((row, i) => {
        if (row.length > columns) extras.push({ row: i + 1, cells: row.slice(columns) });
    });
    // parseTable pads short rows, so count the cells as written.
    const written = src.replace(/\r?\n$/, '').split(/\r?\n/).slice(2);
    const ragged = written.some((line) => splitRow(line).length !== columns);
    const table: Table = {
        header: [...parsed.header],
        align: [...parsed.align],
        rows: parsed.rows.map((row) => row.slice(0, columns))
    };
    const padded = serializeTable(parsed, { pad: true }) === src.replace(/\r?\n$/, '');
    return { session: { original: cloneTable(table), ragged, padded }, table, extras };
}

/**
 * The text that replaces the table when the dialog's Update is chosen, or null
 * when nothing changes. A table that was not ragged and is unchanged is left
 * exactly as written, however it was spelled; anything else is written out in
 * canonical form (tidied when the source was tidy). Line breaks in cells become spaces.
 */
export function finishTableEdit(session: TableEditSession, edited: Table): string | null {
    const table = normalizeTable(edited);
    if (!session.ragged && sameTable(table, session.original)) return null;
    return serializeTable(table, { pad: session.padded });
}

function cloneTable(t: Table): Table {
    return { header: [...t.header], align: [...t.align], rows: t.rows.map((r) => [...r]) };
}

/** One-line, trimmed cells in a rectangular grid. */
function normalizeTable(t: Table): Table {
    const columns = t.header.length;
    const cell = (c: string | undefined) => singleLine(c ?? '').text.trim();
    return {
        header: t.header.map(cell),
        align: Array.from({ length: columns }, (_, i) => t.align[i] ?? 'none'),
        rows: t.rows.map((row) => Array.from({ length: columns }, (_, i) => cell(row[i])))
    };
}

function sameTable(a: Table, b: Table): boolean {
    return JSON.stringify(a) === JSON.stringify(b);
}

/** A cell's text on one line: line breaks become spaces. `changed` says whether there were any. */
export function singleLine(text: string): { text: string; changed: boolean } {
    const out = text.replace(/\r\n|\r|\n/g, ' ');
    return { text: out, changed: out !== text };
}

// Grid operations. Each returns a new table and leaves the one it is given alone.

/** Adds an empty row at the end. */
export function addRow(t: Table): Table {
    return { ...cloneTable(t), rows: [...t.rows.map((r) => [...r]), Array<string>(t.header.length).fill('')] };
}

/** Adds a column at the end, its header labelled like a new table's ("Column 3"). */
export function addColumn(t: Table, headerLabel: (n: number) => string): Table {
    return {
        header: [...t.header, headerLabel(t.header.length + 1)],
        align: [...t.align, 'none'],
        rows: t.rows.map((r) => [...r, ''])
    };
}

/** Deletes a data row (0-based, the header is not a data row). */
export function deleteRow(t: Table, row: number): Table {
    return { ...cloneTable(t), rows: t.rows.filter((_, i) => i !== row).map((r) => [...r]) };
}

/** Deletes a column. A table keeps at least one column. */
export function deleteColumn(t: Table, column: number): Table {
    if (t.header.length <= 1) return cloneTable(t);
    const keep = (_: unknown, i: number) => i !== column;
    return {
        header: t.header.filter(keep),
        align: t.align.filter(keep),
        rows: t.rows.map((r) => r.filter(keep))
    };
}

/** Sets a column's alignment; choosing the one it already has clears it (no alignment). */
export function setAlign(t: Table, column: number, align: Align): Table {
    const next = cloneTable(t);
    next.align[column] = t.align[column] === align ? 'none' : align;
    return next;
}

/** What pasting into a cell does: spread a block of cells, insert one line of text, or (null) the browser's own paste. */
export type CellPaste =
    | { kind: 'cells'; grid: string[][]; lineBreaks: boolean }
    | { kind: 'text'; text: string; lineBreaks: true };

/**
 * Reads clipboard text pasted into a dialog cell. Tab-separated text (copied from
 * Excel, Google Sheets or a Word table) becomes a block of cells; other text with
 * line breaks becomes one line, because a table cell can't hold a line break.
 */
export function cellPaste(text: string): CellPaste | null {
    const table = fromTsv(text);
    if (table) {
        let lineBreaks = false;
        const grid = [table.header, ...table.rows].map((row) =>
            row.map((cell) => {
                const one = singleLine(cell);
                if (one.changed) lineBreaks = true;
                return one.text;
            })
        );
        return { kind: 'cells', grid, lineBreaks };
    }
    const trimmed = text.replace(/(?:\r\n|\r|\n)+$/, '');
    const one = singleLine(trimmed);
    return one.changed ? { kind: 'text', text: one.text, lineBreaks: true } : null;
}

/**
 * Writes a block of cells into the grid from row `row` (0 is the header) and
 * column `column`, adding rows and columns when the block does not fit. New
 * columns get a header label unless the block itself fills the header.
 */
export function placeCells(
    t: Table,
    row: number,
    column: number,
    grid: string[][],
    headerLabel: (n: number) => string
): Table {
    let next = cloneTable(t);
    const width = Math.max(0, ...grid.map((r) => r.length));
    while (next.header.length < column + width) next = addColumn(next, headerLabel);
    while (next.rows.length < row + grid.length - 1) next = addRow(next);
    grid.forEach((cells, dr) => {
        const target = row + dr === 0 ? next.header : next.rows[row + dr - 1];
        cells.forEach((value, dc) => {
            target[column + dc] = value;
        });
    });
    return next;
}

// ---------------------------------------------------------------------------
// Keyboard

/** The picker grid's size: eight columns, six rows (the header included). */
export const PICKER_SIZE: TableSize = { columns: 8, rows: 6 };

/** Where an arrow, Home or End key moves the size picker's highlight, or null. It stops at the edges. */
export function pickerStep(key: string, at: TableSize, max: TableSize = PICKER_SIZE): TableSize | null {
    const clamp = (n: number, top: number) => Math.min(top, Math.max(1, n));
    switch (key) {
        case 'ArrowRight':
            return { columns: clamp(at.columns + 1, max.columns), rows: at.rows };
        case 'ArrowLeft':
            return { columns: clamp(at.columns - 1, max.columns), rows: at.rows };
        case 'ArrowDown':
            return { columns: at.columns, rows: clamp(at.rows + 1, max.rows) };
        case 'ArrowUp':
            return { columns: at.columns, rows: clamp(at.rows - 1, max.rows) };
        case 'Home':
            return { columns: 1, rows: at.rows };
        case 'End':
            return { columns: max.columns, rows: at.rows };
        default:
            return null;
    }
}

/** A cell in the dialog grid. Row 0 is the header. */
export interface CellPosition {
    row: number;
    column: number;
}

/**
 * Where a key moves focus in the dialog grid, or null to leave the key to the
 * input. Up, Down and Enter change rows; Left and Right change columns only from
 * the start or end of the cell's text, so they still move the caret inside it.
 * `size.rows` counts the header.
 */
export function cellStep(
    key: string,
    at: CellPosition,
    size: TableSize,
    caret: { atStart: boolean; atEnd: boolean }
): CellPosition | null {
    switch (key) {
        case 'ArrowUp':
            return at.row > 0 ? { row: at.row - 1, column: at.column } : null;
        case 'ArrowDown':
        case 'Enter':
            return at.row < size.rows - 1 ? { row: at.row + 1, column: at.column } : null;
        case 'ArrowLeft':
            return caret.atStart && at.column > 0 ? { row: at.row, column: at.column - 1 } : null;
        case 'ArrowRight':
            return caret.atEnd && at.column < size.columns - 1 ? { row: at.row, column: at.column + 1 } : null;
        default:
            return null;
    }
}

// ---------------------------------------------------------------------------
// Cursor-in-table bar

/** Columns and rows for "Columns: 3 · Rows: 4" (the header counts as a row). */
export function tableSize(t: Table): TableSize {
    return { columns: t.header.length, rows: t.rows.length + 1 };
}

/**
 * "Tidy columns": pads the cells of the table at `offset` so its pipes line up.
 * Only the table's own lines change, and the caret stays in the same cell.
 * Null when `offset` is not in a table.
 */
export function tidyTableEdit(text: string, offset: number): Edit | null {
    const found = tableAt(text, offset);
    if (!found) return null;
    const src = text.slice(found.from, found.to);
    const insert = serializeTable(found.table, { pad: true });
    const caret = found.from + moveCaret(src, offset - found.from, insert);
    return { from: found.from, to: found.to, insert, selectStart: caret, selectEnd: caret };
}

/**
 * "Row below": adds an empty row under the cursor's row (under the delimiter row
 * when the cursor is in the header) with the caret in its first cell. The row is
 * padded like the others when the table is tidy. Null when `offset` is not in a table.
 */
export function rowBelowEdit(text: string, offset: number): Edit | null {
    const found = tableAt(text, offset);
    if (!found) return null;
    const src = text.slice(found.from, found.to);
    const line = lineIndexAt(src, offset - found.from);
    // Data row index the new row gets: right after the cursor's row, or first.
    const index = Math.max(0, line - 1);
    const rows = found.table.rows.map((r) => [...r]);
    rows.splice(index, 0, Array<string>(found.table.header.length).fill(''));
    const padded = serializeTable(found.table, { pad: true }) === src;
    const newLine = serializeTable({ ...found.table, rows }, { pad: padded }).split('\n')[2 + index];
    const srcLines = src.split('\n');
    const at = found.from + srcLines.slice(0, index + 2).reduce((n, l) => n + l.length + 1, 0) - 1;
    const caret = at + 1 + 2;
    return { from: at, to: at, insert: '\n' + newLine, selectStart: caret, selectEnd: caret };
}

/** Line (0-based) of an offset in `src`. */
function lineIndexAt(src: string, offset: number): number {
    let line = 0;
    for (let i = 0; i < offset && i < src.length; i++) if (src[i] === '\n') line++;
    return line;
}

/** Offsets where each cell's text starts and ends on a row line, as written. */
function cellSpans(line: string): Array<[number, number]> {
    const spans: Array<[number, number]> = [];
    const pipes: number[] = [];
    for (let i = 0; i < line.length; i++) {
        if (line[i] === '|' && !escapedAt(line, i)) pipes.push(i);
    }
    const lead = line.trimStart().startsWith('|');
    const bounds = lead ? pipes : [-1, ...pipes];
    for (let k = 0; k < bounds.length; k++) {
        let a = bounds[k] + 1;
        let b = k + 1 < bounds.length ? bounds[k + 1] : line.length;
        if (a > line.length) break;
        while (a < b && line[a] === ' ') a++;
        while (b > a && line[b - 1] === ' ') b--;
        spans.push([a, b]);
    }
    return spans;
}

function escapedAt(s: string, index: number): boolean {
    let n = 0;
    for (let i = index - 1; i >= 0 && s[i] === '\\'; i--) n++;
    return n % 2 === 1;
}

/** Maps a caret in `src` to the same cell (and place in its text) in `next`, a rewrite of the same table. */
function moveCaret(src: string, offset: number, next: string): number {
    const srcLines = src.split('\n');
    const nextLines = next.split('\n');
    const line = Math.min(lineIndexAt(src, offset), nextLines.length - 1);
    const col = offset - srcLines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    const spans = cellSpans(srcLines[line] ?? '');
    let cell = spans.findIndex(([, b], k) => col <= b || k === spans.length - 1);
    if (cell < 0) cell = 0;
    const inCell = spans[cell] ? Math.max(0, Math.min(col - spans[cell][0], spans[cell][1] - spans[cell][0])) : 0;
    const nextSpans = cellSpans(nextLines[line]);
    const target = nextSpans[Math.min(cell, nextSpans.length - 1)] ?? [0, 0];
    const lineStart = nextLines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
    return lineStart + Math.min(target[0] + inCell, target[1]);
}
