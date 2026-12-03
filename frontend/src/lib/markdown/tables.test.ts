/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { mammothHtmlToSopMarkdown } from '#lib/utils/importDocxToMarkdown.js';
import { wordTableHtml } from '#lib/utils/importDocxToMarkdown.fixtures.js';
import {
	emptyTable,
	fromHtmlTable,
	fromTsv,
	parseTable,
	serializeTable,
	tableAt,
	type Table
} from './tables';

/** Joins lines with LF. Lines that contain backslashes use String.raw so they read like the markdown. */
const md = (...lines: string[]) => lines.join('\n');
const raw = String.raw;

describe('parseTable', () => {
	it('reads header, alignment and rows of a canonical table', () => {
		expect(parseTable(md('| A | B |', '| --- | --- |', '| 1 | 2 |'))).toEqual({
			header: ['A', 'B'],
			align: ['none', 'none'],
			rows: [['1', '2']]
		});
	});

	it('reads tables without leading and trailing pipes', () => {
		expect(parseTable(md('A | B', '--- | ---', '1 | 2'))).toEqual({
			header: ['A', 'B'],
			align: ['none', 'none'],
			rows: [['1', '2']]
		});
	});

	it('reads alignment markers of any length, including the short ones Word import writes', () => {
		expect(parseTable(md('| a | b | c | d |', '| - | :-- | --: | :-: |'))?.align).toEqual([
			'none',
			'left',
			'right',
			'center'
		]);
		expect(parseTable(md('|a|b|', '|:---------|---------:|'))?.align).toEqual(['left', 'right']);
	});

	it('keeps escaped pipes inside a cell and unescapes them in the model', () => {
		expect(parseTable(md('| A | B |', '| --- | --- |', raw`| x \| y | z |`))?.rows).toEqual([
			['x | y', 'z']
		]);
	});

	it('keeps an escaped pipe inside inline code in one cell', () => {
		expect(parseTable(md('| Command | Note |', '| --- | --- |', raw`| ${'`'}ls \| wc${'`'} | count |`))?.rows).toEqual([
			['`ls | wc`', 'count']
		]);
	});

	it('splits on a pipe that follows an escaped backslash, like the GFM spec', () => {
		expect(parseTable(md('| A | B |', '| --- | --- |', raw`| C:\\| D |`))?.rows).toEqual([[raw`C:\\`, 'D']]);
	});

	it('pads short rows and keeps extra cells', () => {
		expect(parseTable(md('| A | B |', '| --- | --- |', '| 1 |', '| 1 | 2 | 3 |'))?.rows).toEqual([
			['1', ''],
			['1', '2', '3']
		]);
	});

	it('reads empty cells and a header-only table', () => {
		expect(parseTable(md('|  | B |', '| --- | --- |'))).toEqual({
			header: ['', 'B'],
			align: ['none', 'none'],
			rows: []
		});
	});

	it('allows one trailing newline', () => {
		expect(parseTable('| A |\n| --- |\n| 1 |\n')?.rows).toEqual([['1']]);
	});

	it.each([
		['a single line', '| A | B |'],
		['a header and delimiter with different column counts', md('| A | B |', '| --- |')],
		['a setext heading', md('Title', '---')],
		['a delimiter row without dashes', md('| A |', '| :: |')],
		['a blank line between rows', md('| A |', '| --- |', '', '| 1 |')],
		['a row that starts another block', md('| A |', '| --- |', '# Heading')],
		['an indented code block', md('    | A |', '    | --- |')]
	])('returns null for %s', (_name, src) => {
		expect(parseTable(src)).toBeNull();
	});
});

describe('serializeTable', () => {
	it('writes leading and trailing pipes with one space around each cell', () => {
		const t: Table = { header: ['A', 'Long header'], align: ['none', 'none'], rows: [['1', '']] };
		expect(serializeTable(t)).toBe(md('| A | Long header |', '| --- | --- |', '| 1 |  |'));
	});

	it('writes alignment markers', () => {
		const t: Table = {
			header: ['a', 'b', 'c', 'd'],
			align: ['none', 'left', 'right', 'center'],
			rows: []
		};
		expect(serializeTable(t)).toBe(md('| a | b | c | d |', '| --- | :--- | ---: | :---: |'));
	});

	it('escapes pipes, also inside inline code, and leaves already escaped pipes alone', () => {
		const t: Table = { header: ['A'], align: ['none'], rows: [['x | y'], ['`a|b`'], [raw`p \| q`]] };
		expect(serializeTable(t)).toBe(
			md('| A |', '| --- |', raw`| x \| y |`, raw`| ${'`'}a\|b${'`'} |`, raw`| p \| q |`)
		);
	});

	it('escapes a pipe that follows a literal backslash so it cannot end the cell', () => {
		const t: Table = { header: ['A'], align: ['none'], rows: [[raw`C:\\|x`]] };
		expect(serializeTable(t)).toBe(md('| A |', '| --- |', raw`| C:\\\|x |`));
	});

	it('turns newlines in cells into spaces and trims cells', () => {
		const t: Table = { header: [' A '], align: ['none'], rows: [['line 1\nline 2\r\nline 3\n']] };
		expect(serializeTable(t)).toBe(md('| A |', '| --- |', '| line 1 line 2 line 3 |'));
	});

	it('writes short rows padded and keeps extra cells', () => {
		const t: Table = { header: ['A', 'B'], align: ['none', 'none'], rows: [['1'], ['1', '2', '3']] };
		expect(serializeTable(t)).toBe(md('| A | B |', '| --- | --- |', '| 1 |  |', '| 1 | 2 | 3 |'));
	});

	it('aligns columns with pad', () => {
		const t: Table = {
			header: ['Step', 'Time'],
			align: ['none', 'right'],
			rows: [
				['Mix', '5 min'],
				['Centrifuge at 4 °C', '10 min']
			]
		};
		expect(serializeTable(t, { pad: true })).toBe(
			md(
				'| Step               | Time   |',
				'| ------------------ | -----: |',
				'| Mix                | 5 min  |',
				'| Centrifuge at 4 °C | 10 min |'
			)
		);
	});

	it('counts wide characters as two columns with pad, so CJK text lines up', () => {
		const t: Table = {
			header: ['名前', 'x'],
			align: ['center', 'left'],
			rows: [
				['試薬', 'abc'],
				['a', '']
			]
		};
		expect(serializeTable(t, { pad: true })).toBe(
			md('| 名前  | x    |', '| :---: | :--- |', '| 試薬  | abc  |', '| a     |      |')
		);
	});
});

describe('tableAt', () => {
	const table = md('| A | B |', '| --- | --- |', '| 1 | 2 |');
	const doc = md('## Materials', '', 'Intro line', table, '', 'After.');
	const from = doc.indexOf('| A');
	const to = from + table.length;

	it('finds the table around the cursor, from the first character to the end of the last line', () => {
		for (const offset of [from, from + 3, doc.indexOf('| ---'), to - 1, to]) {
			expect(tableAt(doc, offset)).toEqual({
				from,
				to,
				table: { header: ['A', 'B'], align: ['none', 'none'], rows: [['1', '2']] }
			});
		}
	});

	it('returns null outside the table', () => {
		expect(tableAt(doc, from - 1)).toBeNull();
		expect(tableAt(doc, to + 1)).toBeNull();
		expect(tableAt(doc, 0)).toBeNull();
		expect(tableAt(doc, doc.length)).toBeNull();
	});

	it('finds a table at the very start and end of the text', () => {
		expect(tableAt(table, 0)?.from).toBe(0);
		expect(tableAt(table, table.length)?.to).toBe(table.length);
	});

	it('ends the table at a line that starts another block', () => {
		const text = md(table, '- item');
		expect(tableAt(text, 0)?.to).toBe(table.length);
		expect(tableAt(text, text.length)).toBeNull();
	});

	it('includes a following line without pipes, as the renderers do', () => {
		const text = md(table, 'lazy');
		expect(tableAt(text, 0)?.table.rows).toEqual([
			['1', '2'],
			['lazy', '']
		]);
	});

	it.each(['```', '~~~~'])('returns null inside a %s fenced code block', (fence) => {
		const text = md('Before', '', fence + 'md', table, fence, '', 'After');
		expect(tableAt(text, text.indexOf('| 1'))).toBeNull();
	});

	it('finds a table after a fenced code block', () => {
		const text = md('```', '| x |', '```', '', table);
		expect(tableAt(text, text.length)?.from).toBe(text.length - table.length);
	});

	it('does not close a fence with a shorter or different fence', () => {
		const text = md('````', '```', '~~~', table, '````');
		expect(tableAt(text, text.indexOf('| 1'))).toBeNull();
	});
});

describe('fromTsv', () => {
	it('turns spreadsheet cells into a table with the first row as header', () => {
		expect(fromTsv('Reagent\tAmount\r\nNaCl\t5 g\r\nWater\t1 L\r\n')).toEqual({
			header: ['Reagent', 'Amount'],
			align: ['none', 'none'],
			rows: [
				['NaCl', '5 g'],
				['Water', '1 L']
			]
		});
	});

	it('reads quoted cells with tabs, line breaks and doubled quotes, as Excel copies them', () => {
		expect(fromTsv('A\tB\n"line 1\nline 2"\t"say ""hi""\tnow"')?.rows).toEqual([
			['line 1\nline 2', 'say "hi"\tnow']
		]);
	});

	it('pads ragged rows to the widest row', () => {
		expect(fromTsv('A\tB\n1\n1\t2\t3')).toEqual({
			header: ['A', 'B', ''],
			align: ['none', 'none', 'none'],
			rows: [
				['1', '', ''],
				['1', '2', '3']
			]
		});
	});

	it('escapes markdown characters so cell text stays text and passes the server policy', () => {
		const bt = '`';
		const bs = '\\';
		expect(fromTsv(`<b>x</b>\t*a* _b_ [c](javascript:x) ${bt}d${bt} ~~e~~ f${bs}g`)?.header).toEqual([
			`${bs}<b>x${bs}</b>`,
			`${bs}*a${bs}* ${bs}_b${bs}_ ${bs}[c${bs}](javascript:x) ${bs}${bt}d${bs}${bt} ${bs}~${bs}~e${bs}~${bs}~ f${bs}${bs}g`
		]);
	});

	it.each([
		['empty text', ''],
		['text without tabs', 'just a line\nanother line']
	])('returns null for %s', (_name, tsv) => {
		expect(fromTsv(tsv)).toBeNull();
	});
});

describe('fromHtmlTable', () => {
	it('reads the first table, with the header row from thead', () => {
		const html = `<p>Copied</p><table>
			<thead><tr><th>Reagent</th><th>Amount</th></tr></thead>
			<tbody><tr><td>NaCl</td><td>5 g</td></tr></tbody>
		</table><table><tr><td>second</td></tr></table>`;
		expect(fromHtmlTable(html)).toEqual({
			header: ['Reagent', 'Amount'],
			align: ['none', 'none'],
			rows: [['NaCl', '5 g']]
		});
	});

	it('uses the first row as header when there is none, and flattens Word cell paragraphs', () => {
		const html = `<table><tbody>
			<tr><td><p>DESCRIPTION</p></td><td><p>DEFINITION</p></td></tr>
			<tr><td><p>Catastrophic</p><p>(5)</p></td><td>Results<br>to death</td></tr>
		</tbody></table>`;
		expect(fromHtmlTable(html)).toEqual({
			header: ['DESCRIPTION', 'DEFINITION'],
			align: ['none', 'none'],
			rows: [['Catastrophic (5)', 'Results to death']]
		});
	});

	it('pads ragged rows and spreads colspan over empty cells', () => {
		const html = '<table><tr><td colspan="2">Wide</td><td>C</td></tr><tr><td>1</td></tr></table>';
		expect(fromHtmlTable(html)).toEqual({
			header: ['Wide', '', 'C'],
			align: ['none', 'none', 'none'],
			rows: [['1', '', '']]
		});
	});

	it('keeps the text of a nested table in its outer cell, not as extra rows', () => {
		const html = '<table><tr><td>A</td></tr><tr><td><table><tr><td>in</td></tr></table></td></tr></table>';
		expect(fromHtmlTable(html)?.rows).toEqual([['in']]);
	});

	it('escapes markdown characters in cell text', () => {
		const html = '<table><tr><th>&lt;tag&gt; *x*</th></tr></table>';
		expect(fromHtmlTable(html)?.header).toEqual(['\\<tag> \\*x\\*']);
	});

	it.each([
		['no table', '<p>Hello</p>'],
		['an empty table', '<table></table>']
	])('returns null for %s', (_name, html) => {
		expect(fromHtmlTable(html)).toBeNull();
	});
});

describe('emptyTable', () => {
	it('makes a table of empty rows with the given header labels', () => {
		expect(emptyTable(2, 3, (i) => `Column ${i + 1}`)).toEqual({
			header: ['Column 1', 'Column 2', 'Column 3'],
			align: ['none', 'none', 'none'],
			rows: [
				['', '', ''],
				['', '', '']
			]
		});
	});

	it('serializes to a table that parses back', () => {
		const src = serializeTable(emptyTable(1, 2, (i) => `H${i}`));
		expect(src).toBe(md('| H0 | H1 |', '| --- | --- |', '|  |  |'));
		expect(parseTable(src)).toEqual(emptyTable(1, 2, (i) => `H${i}`));
	});
});

describe('tables from Word import', () => {
	it.each([
		['headerless', ['One', 'Two'], [['Three', 'Four']]],
		['paragraphCells', ['DESCRIPTION', 'DEFINITION'], [['Catastrophic (5)', 'Results to death']]],
		['withHeader', ['A', 'B'], [['1', '2']]]
	] as const)('parses the %s fixture and writes it back unchanged', (name, header, rows) => {
		const markdown = mammothHtmlToSopMarkdown(wordTableHtml[name]);
		const found = tableAt(markdown, markdown.indexOf('|'));
		expect(found?.table).toEqual({ header, align: ['none', 'none'], rows });
		const { from, to, table } = found!;
		expect(serializeTable(table)).toBe(markdown.slice(from, to));
	});
});

describe('marked and goldmark agree on serialized tables', () => {
	// Shared with backend/internal/markdown/table_shapes_test.go, which renders the same
	// markdown with goldmark and expects the same cells.
	const fixture = JSON.parse(
		readFileSync(resolve(process.cwd(), '..', 'backend/internal/markdown/testdata/table_shapes.json'), 'utf8')
	) as { cases: { name: string; table: Table; pad: boolean; markdown: string; cells: string[][] }[] };

	const renderedCells = (markdown: string) => {
		const html = marked.parse(markdown, { async: false });
		const doc = new DOMParser().parseFromString(html, 'text/html');
		expect(doc.querySelectorAll('table')).toHaveLength(1);
		return Array.from(doc.querySelectorAll('tr')).map((tr) =>
			Array.from(tr.querySelectorAll('th, td')).map((cell) => (cell.textContent ?? '').trim())
		);
	};

	it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
		expect(serializeTable(c.table, { pad: c.pad })).toBe(c.markdown);
		expect(renderedCells(c.markdown)).toEqual(c.cells);
		expect(serializeTable(parseTable(c.markdown) as Table, { pad: c.pad })).toBe(c.markdown);
	});
});

describe('round trip', () => {
	it.each([
		['plain', md('| A | Long header |', '| --- | --- |', '| 1 | 2 |')],
		['aligned', md('| a | b | c | d |', '| --- | :--- | ---: | :---: |', '| 1 | 2 | 3 | 4 |')],
		['escaped pipes and code', md('| A | B |', '| --- | --- |', raw`| x \| y | ${'`'}a\|b${'`'} |`)],
		['empty cells', md('|  | B |', '| --- | --- |', '| 1 |  |')],
		['header only', md('| A |', '| --- |')],
		['extra cells', md('| A |', '| --- |', '| 1 | 2 |')],
		['backslashes', md('| A |', '| --- |', raw`| C:\\\|x |`)]
	])('keeps a canonical %s table byte-for-byte', (_name, src) => {
		const t = parseTable(src);
		expect(t).not.toBeNull();
		expect(serializeTable(t as Table)).toBe(src);
	});

	it('keeps a padded canonical table byte-for-byte with pad', () => {
		const src = md('| Step | Time  |', '| ---- | ----: |', '| Mix  | 5 min |');
		expect(serializeTable(parseTable(src) as Table, { pad: true })).toBe(src);
	});
});
