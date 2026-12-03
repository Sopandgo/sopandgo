/**
 * GFM table model: read and write pipe tables without hand-built string code in each caller.
 *
 * The rules follow what both renderers do (`marked` in the preview, goldmark on the server):
 * - A pipe preceded by an odd number of backslashes is part of the cell, everywhere in the
 *   row, including inside inline code. An unescaped pipe always ends a cell. (goldmark only
 *   looks at the one character before the pipe, so `\\|` written by hand reads differently
 *   there; the serializer always writes an odd count, which both read the same way.)
 * - Cells are trimmed. `\|` in the source becomes `|` in the model, and the serializer
 *   escapes it again.
 * - Rows with fewer cells than the header are padded with empty cells. Rows with more cells
 *   keep them in the model (the renderers drop them), so draft checks can report them.
 *
 * Canonical form, which `serializeTable` writes and `parseTable` round-trips exactly:
 * `| A | B |`, then `| --- | :--- | ---: | :---: |`, then one line per row, with leading and
 * trailing pipes and one space around each cell. With `pad`, each column is filled with
 * spaces (and its delimiter with dashes) to the widest cell. Other spellings (no outer pipes,
 * short markers such as `:--` from Word import) are read, but written back in canonical form.
 * `backend/internal/markdown/testdata/table_shapes.json` checks that goldmark and `marked`
 * render serialized tables with the same cells.
 */

export type Align = 'none' | 'left' | 'center' | 'right';

export interface Table {
	header: string[];
	align: Align[];
	rows: string[][];
}

/**
 * Splits a row line into trimmed cells, unescaping `\|`. The cell count is the row as
 * written, before `parseTable` pads short rows (draft checks compare it with the header).
 */
export function splitRow(line: string): string[] {
	let s = line.trim();
	if (s.startsWith('|')) s = s.slice(1);
	if (s.endsWith('|') && !pipeIsEscaped(s, s.length - 1)) s = s.slice(0, -1);
	const cells: string[] = [];
	let start = 0;
	for (let i = 0; i < s.length; i++) {
		if (s[i] === '|' && !pipeIsEscaped(s, i)) {
			cells.push(s.slice(start, i));
			start = i + 1;
		}
	}
	cells.push(s.slice(start));
	return cells.map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** True when the pipe at `index` follows an odd number of backslashes. */
function pipeIsEscaped(s: string, index: number): boolean {
	let n = 0;
	for (let i = index - 1; i >= 0 && s[i] === '\\'; i--) n++;
	return n % 2 === 1;
}

function leadingSpaces(line: string): number {
	return line.length - line.trimStart().length;
}

/** Parses a delimiter row (`| --- | :-: |`) into alignments, or null if it is not one. */
function parseDelimiter(line: string): Align[] | null {
	if (leadingSpaces(line) > 3) return null;
	const t = line.trim();
	if (!/^[|:\-\s]+$/.test(t) || !/[|:]/.test(t)) return null;
	let inner = t;
	if (inner.startsWith('|')) inner = inner.slice(1);
	if (inner.endsWith('|')) inner = inner.slice(0, -1);
	const align: Align[] = [];
	for (const raw of inner.split('|')) {
		const c = raw.trim();
		if (!/^:?-+:?$/.test(c)) return null;
		const left = c.startsWith(':');
		const right = c.endsWith(':');
		align.push(left && right ? 'center' : left ? 'left' : right ? 'right' : 'none');
	}
	return align;
}

/**
 * Parses a block of text that is exactly one table: header line, delimiter line, then rows.
 * A single trailing newline is allowed. Returns null when the text is not one table.
 */
export function parseTable(src: string): Table | null {
	const lines = src.replace(/\r?\n$/, '').split(/\r?\n/);
	if (lines.length < 2) return null;
	const align = parseDelimiter(lines[1]);
	if (!align || !isHeaderLine(lines[0])) return null;
	const header = splitRow(lines[0]);
	if (header.length !== align.length) return null;
	const rows: string[][] = [];
	for (const line of lines.slice(2)) {
		if (line.trim() === '' || startsOtherBlock(line)) return null;
		const cells = splitRow(line);
		while (cells.length < header.length) cells.push('');
		rows.push(cells);
	}
	return { header, align, rows };
}

function isHeaderLine(line: string): boolean {
	return line.trim() !== '' && leadingSpaces(line) <= 3 && !startsOtherBlock(line);
}

/**
 * Finds the table that contains `offset` (from the first character of its header line to the
 * end of its last row, both included). Returns null when the cursor is not in a table or the
 * table is inside a fenced code block.
 *
 * Like `marked` and goldmark, the table starts at the line above the delimiter row (text
 * directly above it stays a paragraph) and continues to the first blank line or line that
 * starts another block. A following line without pipes is a one-cell row.
 */
export function tableAt(
	text: string,
	offset: number
): { from: number; to: number; table: Table } | null {
	const lines = text.split('\n');
	const starts: number[] = [];
	let pos = 0;
	for (const line of lines) {
		starts.push(pos);
		pos += line.length + 1;
	}
	const lineEnd = (i: number) => starts[i] + lines[i].length;

	let fence: { char: string; len: number } | null = null;
	for (let i = 0; i < lines.length; i++) {
		if (starts[i] > offset) return null;
		const line = lines[i];
		if (fence) {
			const close = /^ {0,3}(`+|~+)\s*$/.exec(line);
			if (close && close[1][0] === fence.char && close[1].length >= fence.len) fence = null;
			continue;
		}
		const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
		if (open) {
			fence = { char: open[1][0], len: open[1].length };
			continue;
		}
		if (i + 1 >= lines.length || !isHeaderLine(line)) continue;
		const align = parseDelimiter(lines[i + 1]);
		if (!align || splitRow(line).length !== align.length) continue;

		let last = i + 1;
		while (last + 1 < lines.length && lines[last + 1].trim() !== '' && !startsOtherBlock(lines[last + 1])) {
			last++;
		}
		const from = starts[i];
		const to = lineEnd(last);
		if (offset >= from && offset <= to) {
			const table = parseTable(text.slice(from, to));
			return table ? { from, to, table } : null;
		}
		i = last;
	}
	return null;
}

/**
 * Writes a table in canonical form (see the module comment). Newlines in cells become
 * spaces, cells are trimmed, and every pipe in a cell is escaped. Rows shorter than the header
 * are padded; longer rows are written in full.
 */
export function serializeTable(t: Table, opts: { pad?: boolean } = {}): string {
	const cols = t.header.length;
	const header = t.header.map(cellToMarkdown);
	const rows = t.rows.map((row) => {
		const cells = row.map(cellToMarkdown);
		while (cells.length < cols) cells.push('');
		return cells;
	});
	const align = Array.from({ length: cols }, (_, i) => t.align[i] ?? 'none');

	if (!opts.pad) {
		return [header, align.map((a) => delimiter(a, 0)), ...rows].map(rowLine).join('\n');
	}

	const widths: number[] = [];
	for (const cells of [header, ...rows]) {
		cells.forEach((c, i) => {
			widths[i] = Math.max(widths[i] ?? 0, stringWidth(c));
		});
	}
	align.forEach((a, i) => {
		widths[i] = Math.max(widths[i], delimiter(a, 0).length);
	});
	const padCells = (cells: string[]) => cells.map((c, i) => c + ' '.repeat(widths[i] - stringWidth(c)));
	return [padCells(header), align.map((a, i) => delimiter(a, widths[i])), ...rows.map(padCells)]
		.map(rowLine)
		.join('\n');
}

function rowLine(cells: string[]): string {
	return '| ' + cells.join(' | ') + ' |';
}

/** Delimiter cell for an alignment, at least `width` wide and with at least three dashes. */
function delimiter(a: Align, width: number): string {
	const colons = a === 'center' ? 2 : a === 'none' ? 0 : 1;
	const dashes = '-'.repeat(Math.max(3, width - colons));
	if (a === 'left') return ':' + dashes;
	if (a === 'right') return dashes + ':';
	if (a === 'center') return ':' + dashes + ':';
	return dashes;
}

/** One cell's markdown on one line, with every pipe escaped (odd number of backslashes before it). */
function cellToMarkdown(cell: string): string {
	const s = cell.replace(/\r?\n|\r/g, ' ').trim();
	let out = '';
	for (let i = 0; i < s.length; i++) {
		if (s[i] === '|' && !pipeIsEscaped(s, i)) out += '\\';
		out += s[i];
	}
	return out;
}

/**
 * Display width in a monospace editor: East Asian wide and fullwidth characters count 2,
 * combining marks count 0. Good enough to line up CJK text, not a full Unicode width table.
 */
function stringWidth(s: string): number {
	let w = 0;
	for (const ch of s) {
		const cp = ch.codePointAt(0) ?? 0;
		if ((cp >= 0x300 && cp <= 0x36f) || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0xfe00 && cp <= 0xfe0f)) {
			continue;
		}
		w += isWide(cp) ? 2 : 1;
	}
	return w;
}

function isWide(cp: number): boolean {
	return (
		(cp >= 0x1100 && cp <= 0x115f) ||
		(cp >= 0x2e80 && cp <= 0x303e) ||
		(cp >= 0x3041 && cp <= 0x33ff) ||
		(cp >= 0x3400 && cp <= 0x4dbf) ||
		(cp >= 0x4e00 && cp <= 0x9fff) ||
		(cp >= 0xa000 && cp <= 0xa4cf) ||
		(cp >= 0xac00 && cp <= 0xd7a3) ||
		(cp >= 0xf900 && cp <= 0xfaff) ||
		(cp >= 0xfe30 && cp <= 0xfe4f) ||
		(cp >= 0xff00 && cp <= 0xff60) ||
		(cp >= 0xffe0 && cp <= 0xffe6) ||
		(cp >= 0x1f300 && cp <= 0x1f64f) ||
		(cp >= 0x1f900 && cp <= 0x1f9ff) ||
		(cp >= 0x20000 && cp <= 0x3fffd)
	);
}

/**
 * Cells copied from Excel or Google Sheets (tab-separated, quoted when a cell holds a tab, a
 * line break or a quote). The first row becomes the header, and ragged rows are padded to the
 * widest row. Returns null when the text has no tab, so a plain paste stays plain text.
 */
export function fromTsv(tsv: string): Table | null {
	if (!tsv.includes('\t')) return null;
	const grid = parseTsv(tsv.replace(/\r?\n$/, ''));
	return tableFromGrid(grid.map((row) => row.map(escapeCellText)));
}

function parseTsv(s: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let i = 0;
	while (i <= s.length) {
		let cell = '';
		if (s[i] === '"') {
			i++;
			while (i < s.length) {
				if (s[i] === '"' && s[i + 1] === '"') {
					cell += '"';
					i += 2;
				} else if (s[i] === '"') {
					i++;
					break;
				} else {
					cell += s[i++];
				}
			}
		}
		while (i < s.length && s[i] !== '\t' && s[i] !== '\n' && s[i] !== '\r') cell += s[i++];
		row.push(cell);
		if (s[i] === '\t') {
			i++;
			continue;
		}
		rows.push(row);
		row = [];
		if (s[i] === '\r' && s[i + 1] === '\n') i++;
		i++;
	}
	return rows;
}

/**
 * The first table in HTML copied from Word or a web page (via DOMParser, so browser only).
 * The first row becomes the header, whether or not it uses `<th>`. Cell paragraphs and line
 * breaks become spaces, a cell with `colspan` is followed by empty cells, and ragged rows are
 * padded. Returns null when there is no table with rows.
 */
export function fromHtmlTable(html: string): Table | null {
	if (typeof DOMParser === 'undefined') return null;
	const table = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
	if (!table) return null;
	const grid = Array.from(table.rows).map((tr) =>
		Array.from(tr.cells).flatMap((cell) => [
			escapeCellText(cellText(cell)),
			...Array<string>(Math.max(0, cell.colSpan - 1)).fill('')
		])
	);
	return tableFromGrid(grid.filter((row) => row.length > 0));
}

const blockTags = new Set([
	'P',
	'DIV',
	'LI',
	'UL',
	'OL',
	'TABLE',
	'TR',
	'TD',
	'TH',
	'H1',
	'H2',
	'H3',
	'H4',
	'H5',
	'H6'
]);

/** Text of a cell on one line: block elements and line breaks become spaces. */
function cellText(cell: Element): string {
	const parts: string[] = [];
	const walk = (node: Node) => {
		if (node.nodeType === 3) {
			parts.push(node.textContent ?? '');
			return;
		}
		if (node.nodeType !== 1) return;
		const tag = (node as Element).tagName;
		if (tag === 'BR') {
			parts.push(' ');
			return;
		}
		const block = blockTags.has(tag);
		if (block) parts.push(' ');
		node.childNodes.forEach(walk);
		if (block) parts.push(' ');
	};
	cell.childNodes.forEach(walk);
	return parts.join('').replace(/\s+/g, ' ').trim();
}

/** Empty rows under the given header labels, for a newly inserted table. */
export function emptyTable(rows: number, cols: number, headerLabel: (i: number) => string): Table {
	return {
		header: Array.from({ length: cols }, (_, i) => headerLabel(i)),
		align: Array<Align>(cols).fill('none'),
		rows: Array.from({ length: rows }, () => Array<string>(cols).fill(''))
	};
}

function tableFromGrid(grid: string[][]): Table | null {
	if (grid.length === 0) return null;
	const cols = Math.max(...grid.map((r) => r.length));
	const padded = grid.map((r) => [...r, ...Array<string>(cols - r.length).fill('')]);
	return {
		header: padded[0],
		align: Array<Align>(cols).fill('none'),
		rows: padded.slice(1)
	};
}

/**
 * Plain text to markdown for a cell: escapes the characters that would start formatting, a
 * link or raw HTML (which the server rejects). Pipes are left to `serializeTable`.
 */
function escapeCellText(text: string): string {
	return text.replace(/[\\`*_[\]<~]/g, '\\$&');
}

/** Lines that end a table (and a paragraph) because they start another block. */
function startsOtherBlock(line: string): boolean {
	if (leadingSpaces(line) > 3) return false;
	const t = line.trimStart();
	return (
		/^#{1,6}(\s|$)/.test(t) ||
		t.startsWith('>') ||
		/^(`{3,}|~{3,})/.test(t) ||
		/^([-*+])(\s|$)/.test(t) ||
		/^\d{1,9}[.)](\s|$)/.test(t) ||
		/^(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(t) ||
		t.startsWith('<')
	);
}
