/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { classifyPaste, convertedPasteEdit, droppedFileKind, pastedAsPlainEdit, removePlaceholder, screenshotName, sortDroppedFiles, type ClipboardLike } from './paste';

function clipboard(data: Record<string, string>, files: File[] = []): ClipboardLike {
	return {
		types: [...Object.keys(data), ...(files.length ? ['Files'] : [])],
		getData: (type) => data[type] ?? '',
		files
	};
}

const png = () => new File([new Uint8Array([1, 2, 3])], 'image.png', { type: 'image/png' });

describe('classifyPaste', () => {
	it('uploads a screenshot: an image with no text', () => {
		const shot = png();
		expect(classifyPaste(clipboard({}, [shot]))).toEqual({ kind: 'images', files: [shot] });
		// "Copy image" in a browser also puts an <img> on the clipboard as HTML
		expect(classifyPaste(clipboard({ 'text/html': '<img src="https://x.org/a.png">' }, [shot]))).toEqual({
			kind: 'images',
			files: [shot]
		});
	});

	it('pastes cells, not the picture of them that Excel and Word also put on the clipboard', () => {
		const result = classifyPaste(clipboard({ 'text/plain': 'A\tB\r\n1\t2\r\n' }, [png()]));
		expect(result).toEqual({
			kind: 'table',
			markdown: '| A | B |\n| --- | --- |\n| 1 | 2 |',
			plain: 'A\tB\n1\t2\n',
			columns: 2,
			rows: 1
		});
	});

	it('turns tab-separated cells from a spreadsheet into a table', () => {
		const result = classifyPaste(
			clipboard({
				'text/plain': 'Reagent\tAmount\tNote\nNaCl\t8 g\t\nKCl\t0.2 g\tdry | fine\n',
				'text/html': '<table><tr><td>Reagent</td></tr></table>'
			})
		);
		expect(result).toMatchObject({
			kind: 'table',
			markdown: '| Reagent | Amount | Note |\n| --- | --- | --- |\n| NaCl | 8 g |  |\n| KCl | 0.2 g | dry \\| fine |',
			columns: 3,
			rows: 2
		});
	});

	it('leaves text alone unless every line has two or more columns', () => {
		expect(classifyPaste(clipboard({ 'text/plain': 'A\tB\nplain line' }))).toEqual({ kind: 'default' });
		// Code indented with tabs is not a table
		expect(classifyPaste(clipboard({ 'text/plain': '\tif (x) {\n\t\ty();\n\t}' }))).toEqual({ kind: 'default' });
	});

	it('uses the HTML table when cells hold line breaks (quoted in the plain text)', () => {
		const result = classifyPaste(
			clipboard({
				'text/plain': 'Step\tCheck\n"Weigh\nsalt"\tyes\n',
				'text/html': '<table><tr><td>Step</td><td>Check</td></tr><tr><td>Weigh<br>salt</td><td>yes</td></tr></table>'
			})
		);
		expect(result).toMatchObject({ kind: 'html', markdown: '| Step | Check |\n| --- | --- |\n| Weigh salt | yes |' });
	});

	it('converts formatted HTML and keeps the plain text for "Paste as plain text"', () => {
		const result = classifyPaste(
			clipboard({ 'text/plain': 'Steps\nMix well', 'text/html': '<h1>Steps</h1><p>Mix <b>well</b></p>' })
		);
		expect(result).toEqual({ kind: 'html', markdown: '## Steps\n\nMix **well**', plain: 'Steps\nMix well' });
	});

	it('pastes plain sentences, HTML without structure, and anything with plainOnly as the browser does', () => {
		expect(classifyPaste(clipboard({ 'text/plain': 'Mix well.' }))).toEqual({ kind: 'default' });
		expect(classifyPaste(clipboard({ 'text/plain': 'Mix', 'text/html': '<span>Mix</span>' }))).toEqual({ kind: 'default' });
		expect(
			classifyPaste(clipboard({ 'text/plain': 'A\tB', 'text/html': '<h2>A</h2>' }, [png()]), { plainOnly: true })
		).toEqual({ kind: 'default' });
		expect(classifyPaste(clipboard({}))).toEqual({ kind: 'default' });
	});
});

describe('screenshotName', () => {
	const at = new Date(2026, 11, 3, 14, 2);

	it('names a pasted image by local date and time, with the extension of its type', () => {
		expect(screenshotName(at, 'image/png', [])).toBe('screenshot-2026-12-03-1402.png');
		expect(screenshotName(at, 'image/jpeg', [])).toBe('screenshot-2026-12-03-1402.jpg');
		expect(screenshotName(at, 'image/x-unknown', [])).toBe('screenshot-2026-12-03-1402.png');
	});

	it('adds -2, -3 … when the name is taken (in any case), because the server refuses duplicates', () => {
		const taken = ['Screenshot-2026-12-03-1402.png', 'screenshot-2026-12-03-1402-2.png'];
		expect(screenshotName(at, 'image/png', taken)).toBe('screenshot-2026-12-03-1402-3.png');
	});
});

describe('droppedFileKind', () => {
	it('accepts images and PDFs, by type or by extension', () => {
		expect(droppedFileKind(new File([], 'gel.PNG', { type: '' }))).toBe('image');
		expect(droppedFileKind(new File([], 'shot', { type: 'image/webp' }))).toBe('image');
		expect(droppedFileKind(new File([], 'sds.pdf', { type: 'application/pdf' }))).toBe('pdf');
		expect(droppedFileKind(new File([], 'notes.docx', { type: 'application/msword' }))).toBeNull();
	});
});

describe('sortDroppedFiles', () => {
	it('splits dropped files into the ones to upload and the ones refused, in drop order', () => {
		const gel = new File([], 'gel.png', { type: 'image/png' });
		const notes = new File([], 'notes.docx', { type: 'application/msword' });
		const sds = new File([], 'sds.pdf', { type: 'application/pdf' });
		const data = new File([], 'data.csv', { type: 'text/csv' });
		expect(sortDroppedFiles([gel, notes, sds, data])).toEqual({ accepted: [gel, sds], refused: [notes, data] });
		expect(sortDroppedFiles([])).toEqual({ accepted: [], refused: [] });
	});
});

describe('convertedPasteEdit', () => {
	const apply = (text: string, edit: { from: number; to: number; insert: string }) =>
		text.slice(0, edit.from) + edit.insert + text.slice(edit.to);

	it('writes one line of converted text in place of the selection, caret after it', () => {
		const text = 'Mix XX now';
		const edit = convertedPasteEdit({ text, start: 4, end: 6 }, { kind: 'html', markdown: '**well**' });
		expect(edit).toEqual({ from: 4, to: 6, insert: '**well**', selectStart: 12, selectEnd: 12 });
		expect(apply(text, edit)).toBe('Mix **well** now');
	});

	it('accepts a selection made backwards', () => {
		const edit = convertedPasteEdit({ text: 'Mix XX now', start: 6, end: 4 }, { kind: 'html', markdown: '_a_' });
		expect(edit).toEqual({ from: 4, to: 6, insert: '_a_', selectStart: 7, selectEnd: 7 });
	});

	it('sets off several lines of converted text as their own block', () => {
		const text = 'Intro';
		const edit = convertedPasteEdit({ text, start: 5, end: 5 }, { kind: 'html', markdown: '## Steps\n\nMix **well**' });
		expect(apply(text, edit)).toBe('Intro\n\n## Steps\n\nMix **well**\n\n');
	});

	it('sets off a table as its own block', () => {
		const text = 'Intro';
		const edit = convertedPasteEdit({ text, start: 5, end: 5 }, { kind: 'table', markdown: '| A | B |\n| --- | --- |' });
		expect(apply(text, edit)).toBe('Intro\n\n| A | B |\n| --- | --- |\n\n');
	});
});

describe('pastedAsPlainEdit', () => {
	it('replaces exactly the converted text with the plain text', () => {
		const text = 'Intro\n| A | B |\n| --- | --- |\nOutro';
		const pasted = { from: 6, markdown: '| A | B |\n| --- | --- |', plain: 'A\tB' };
		expect(pastedAsPlainEdit(text, pasted)).toEqual({ from: 6, to: 29, insert: 'A\tB', selectStart: 9, selectEnd: 9 });
	});

	it('does nothing once the converted text was changed', () => {
		expect(pastedAsPlainEdit('Intro\n| A | X |', { from: 6, markdown: '| A | B |', plain: 'A\tB' })).toBeNull();
	});
});

describe('removePlaceholder', () => {
	it('removes the placeholder line and the blank line it added', () => {
		const text = 'Step one.\n\nUploading screenshot.png…\n\nStep two.';
		const edit = removePlaceholder(text, 'Uploading screenshot.png…')!;
		expect(text.slice(0, edit.from) + edit.insert + text.slice(edit.to)).toBe('Step one.\n\nStep two.');
	});

	it('removes a placeholder at the end, and does nothing when it is gone', () => {
		const text = 'Step one.\n\nUploading a.png…';
		const edit = removePlaceholder(text, 'Uploading a.png…')!;
		expect(text.slice(0, edit.from) + edit.insert + text.slice(edit.to)).toBe('Step one.');
		expect(removePlaceholder('Step one.', 'Uploading a.png…')).toBeNull();
	});
});
