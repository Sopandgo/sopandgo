import { insertBlock, type Edit, type TextState } from './edits';
import { pastedHtmlToSopMarkdown } from './htmlToMarkdown';
import { fromTsv, serializeTable } from './tables';

/*
 * Smart paste and drop in the draft editor (docs/dev/architecture.md → Draft
 * editor and preview). These functions decide what a paste or a drop becomes;
 * DraftPaste (components/editor/draftPaste.svelte.ts) only wires the textarea's
 * events to them and to DraftEditor.
 */

/** The parts of a DataTransfer that paste reads (plain objects in tests). */
export interface ClipboardLike {
	readonly types: readonly string[];
	getData(type: string): string;
	readonly files: ArrayLike<File>;
}

export type PasteDecision =
	/** Images and no text (a screenshot): upload each, then insert it. */
	| { kind: 'images'; files: File[] }
	/** Spreadsheet cells: a pipe table. `rows` counts the rows under the header. */
	| { kind: 'table'; markdown: string; plain: string; columns: number; rows: number }
	/** Formatted text (Word, Google Docs, a web page) converted to markdown. */
	| { kind: 'html'; markdown: string; plain: string }
	/** Leave it to the browser: plain text. */
	| { kind: 'default' };

/**
 * What a paste into the draft becomes, in this order:
 * 1. Image files with no text: a screenshot to upload. Excel and Word also put a
 *    picture of the copied cells on the clipboard, next to the text; then the text wins.
 * 2. Tab-separated text with two or more columns on every line: a table.
 * 3. HTML with headings, lists, tables or emphasis: converted markdown.
 * 4. Anything else, and everything with `plainOnly` (Ctrl+Shift+V): the browser's paste.
 */
export function classifyPaste(data: ClipboardLike, options: { plainOnly?: boolean } = {}): PasteDecision {
	if (options.plainOnly) return { kind: 'default' };
	const plain = data.getData('text/plain').replace(/\r\n?/g, '\n');

	const images = Array.from(data.files).filter((f) => droppedFileKind(f) === 'image');
	if (images.length > 0 && plain.trim() === '') return { kind: 'images', files: images };

	if (isTabSeparated(plain)) {
		const table = fromTsv(plain);
		if (table && table.header.length >= 2) {
			return {
				kind: 'table',
				markdown: serializeTable(table),
				plain,
				columns: table.header.length,
				rows: table.rows.length
			};
		}
	}

	const html = data.types.includes('text/html') ? data.getData('text/html') : '';
	if (html.trim()) {
		const markdown = pastedHtmlToSopMarkdown(html);
		if (markdown) return { kind: 'html', markdown, plain };
	}
	return { kind: 'default' };
}

/** Every line has a tab, and not only as indentation on every line (that is code). */
function isTabSeparated(text: string): boolean {
	const lines = text.replace(/\n$/, '').split('\n');
	if (lines.length === 0 || !lines.every((line) => line.includes('\t'))) return false;
	return !lines.every((line) => /^\s*\t/.test(line) && !/\S\t/.test(line));
}

const imageExtensions: Record<string, string> = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/gif': 'gif',
	'image/webp': 'webp',
	'image/bmp': 'bmp',
	'image/avif': 'avif'
};

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * A name for a pasted image: `screenshot-YYYY-MM-DD-HHmm.png` in local time, with
 * `-2`, `-3` … when the SOP already has that name (compared ignoring case, as the
 * preview finds files). Every pasted image is called image.png otherwise, and the
 * server refuses a second file with the same name.
 */
export function screenshotName(at: Date, type: string, existing: readonly string[]): string {
	const ext = imageExtensions[type] ?? 'png';
	const base = `screenshot-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}`;
	const taken = new Set(existing.map((n) => n.toLowerCase()));
	let name = `${base}.${ext}`;
	for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base}-${n}.${ext}`;
	return name;
}

/** Files the editor uploads on drop (the upload button's types): images and PDFs. */
export function droppedFileKind(file: File): 'image' | 'pdf' | null {
	const ext = /\.([^.]+)$/.exec(file.name)?.[1].toLowerCase() ?? '';
	if (file.type.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif', 'bmp'].includes(ext)) {
		return 'image';
	}
	if (file.type === 'application/pdf' || ext === 'pdf') return 'pdf';
	return null;
}

/** Dropped files, split into the ones the editor uploads (`droppedFileKind`) and the ones it refuses. */
export function sortDroppedFiles(files: readonly File[]): { accepted: File[]; refused: File[] } {
	const accepted: File[] = [];
	const refused: File[] = [];
	for (const file of files) (droppedFileKind(file) ? accepted : refused).push(file);
	return { accepted, refused };
}

/** A paste that `classifyPaste` turned into markdown. */
export type ConvertedPasteDecision = Extract<PasteDecision, { kind: 'table' | 'html' }>;

/**
 * Where a converted paste goes: a table, or anything with more than one line, is
 * set off as its own block (`insertBlock`); one line replaces the selection, with
 * the caret after it.
 */
export function convertedPasteEdit(s: TextState, decision: Pick<ConvertedPasteDecision, 'kind' | 'markdown'>): Edit {
	if (decision.kind === 'table' || decision.markdown.includes('\n')) return insertBlock(s, decision.markdown);
	const from = Math.min(s.start, s.end);
	const caret = from + decision.markdown.length;
	return { from, to: Math.max(s.start, s.end), insert: decision.markdown, selectStart: caret, selectEnd: caret };
}

/** A converted paste: where it went, what was written and the clipboard's plain text. */
export interface ConvertedPaste {
	from: number;
	markdown: string;
	plain: string;
}

/**
 * "Paste as plain text instead": replaces exactly the converted text with the plain
 * text. Null when that text is no longer where it was written.
 */
export function pastedAsPlainEdit(text: string, pasted: ConvertedPaste): Edit | null {
	const to = pasted.from + pasted.markdown.length;
	if (text.slice(pasted.from, to) !== pasted.markdown) return null;
	const caret = pasted.from + pasted.plain.length;
	return { from: pasted.from, to, insert: pasted.plain, selectStart: caret, selectEnd: caret };
}

/**
 * Removes an upload placeholder line (after a failed upload) with the blank line
 * that set it off. Null when the placeholder is no longer in the text.
 */
export function removePlaceholder(text: string, placeholder: string): Edit | null {
	let from = text.indexOf(placeholder);
	if (from < 0) return null;
	let to = from + placeholder.length;
	const following = /^\n{0,2}/.exec(text.slice(to))![0].length;
	if (following > 0 && to + following < text.length) {
		to += following;
	} else {
		to += following;
		while (from > 0 && text[from - 1] === '\n') from--;
	}
	return { from, to, insert: '', selectStart: from, selectEnd: from };
}
