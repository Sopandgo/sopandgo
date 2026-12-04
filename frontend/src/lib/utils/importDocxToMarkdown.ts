import mammoth from 'mammoth';
import { htmlToSopMarkdown } from '#lib/markdown/htmlToMarkdown.js';
import * as m from '#lib/paraglide/messages.js';

/** Shown in the editor where Word had an embedded image (no upload). */
function imagePlaceholderHtml(): string {
	return `<p><strong>${m.editor_word_image()}</strong> ${m.editor_word_image_help()} <code>![description](assets/filename)</code>.</p>`;
}

function replaceImagesWithPlaceholders(html: string): string {
	let out = html.replace(/<img\b[^>]*>/gi, imagePlaceholderHtml());
	out = out.replace(/<figure>\s*<\/figure>/gi, '');
	out = out.replace(/<p>\s*<\/p>/gi, '');
	return out;
}

/**
 * Converts HTML from Mammoth into markdown suitable for the SOP editor and backend validation:
 * images become placeholder paragraphs, then the shared HTML → markdown conversion
 * (`htmlToSopMarkdown` in lib/markdown/htmlToMarkdown.ts, also used by paste) writes the rest.
 * Exported for unit tests.
 */
export function mammothHtmlToSopMarkdown(html: string): string {
	return htmlToSopMarkdown(replaceImagesWithPlaceholders(html));
}

export interface ImportDocxResult {
	markdown: string;
	messages: string[];
}

/**
 * Converts a .docx file to markdown suitable for the SOP editor.
 * Embedded images are not extracted; each becomes a visible placeholder paragraph.
 */
export async function importDocxToMarkdown(file: File): Promise<ImportDocxResult> {
	const lower = file.name.toLowerCase();
	if (!lower.endsWith('.docx')) {
		throw new Error(m.error_import_docx_type());
	}

	const arrayBuffer = await file.arrayBuffer();
	const { value: html, messages } = await mammoth.convertToHtml({ arrayBuffer });
	const markdown = mammothHtmlToSopMarkdown(html);

	if (!markdown) {
		throw new Error(m.error_import_docx_empty());
	}

	return {
		markdown,
		messages: messages.map((note) => note.message)
	};
}
