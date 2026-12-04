import TurndownService from 'turndown';
import { gfm } from 'turndown-plugin-gfm';
import { escapeHtml } from '#lib/htmlAttribute.js';
import { checkDraft } from './checks';
import { checkLinkTarget } from './links';
import { fromHtmlTable, serializeTable } from './tables';

/*
 * HTML → SOP markdown, shared by Word import (utils/importDocxToMarkdown.ts, on
 * Mammoth's HTML) and paste (pastedHtmlToSopMarkdown, on the clipboard's HTML).
 * The output must pass the server's markdown.Validate: turndown never keeps raw
 * HTML (tables are always written as pipe tables) and text that looks like a tag
 * is escaped.
 */

const textEscape = TurndownService.prototype.escape;

function createTurndownForSop(): TurndownService {
	const turndown = new TurndownService({
		headingStyle: 'atx',
		codeBlockStyle: 'fenced',
		bulletListMarker: '-'
	});
	turndown.use(gfm);
	// turndown-plugin-gfm uses `keep()` for tables without a GFM header row, which embeds raw
	// HTML in the markdown. Our API forbids raw HTML — register a rule that runs first (addRule
	// prepends) so every table is converted to pipe-style markdown instead of kept as HTML.
	turndown.addRule('sopAllTablesToMarkdown', {
		filter: 'table',
		replacement(content) {
			const c = content.replace('\n\n', '\n');
			return '\n\n' + c + '\n\n';
		}
	});
	// The page shows the SOP title, so nothing writes a `#` heading: <h1> becomes `##`,
	// <h2> `###`, and so on, capped at `######`.
	turndown.addRule('sopHeadingsOneLevelDown', {
		filter: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
		replacement(content, node) {
			const level = Math.min(6, Number(node.nodeName.charAt(1)) + 1);
			return '\n\n' + '#'.repeat(level) + ' ' + content + '\n\n';
		}
	});
	// Text such as "the <br> tag" would otherwise be raw HTML in the markdown.
	turndown.escape = (text: string) => textEscape.call(turndown, text).replace(/<(?=[A-Za-z/!?])/g, '\\<');
	return turndown;
}

function cellDepth(el: Element): number {
	let d = 0;
	for (let p = el.parentElement; p; p = p.parentElement) d++;
	return d;
}

/**
 * Mammoth puts &lt;p&gt;, &lt;br&gt;, lists, etc. inside &lt;td&gt;/&lt;th&gt;. Turndown turns
 * each &lt;p&gt; into block breaks, so pipe rows split across many lines (broken GFM tables).
 * Collapse each cell to one line of plain text before Turndown.
 */
function flattenTableCells(html: string): string {
	if (typeof DOMParser !== 'undefined') {
		try {
			const doc = new DOMParser().parseFromString(`<div id="sop-import-root">${html}</div>`, 'text/html');
			const root = doc.getElementById('sop-import-root');
			if (root) {
				const cells = Array.from(root.querySelectorAll('td, th'));
				cells.sort((a, b) => cellDepth(b) - cellDepth(a));
				for (const cell of cells) {
					const t = (cell.textContent || '').replace(/\s+/g, ' ').trim();
					cell.textContent = t;
				}
				return root.innerHTML;
			}
		} catch {
			/* fall through */
		}
	}
	return flattenTableCellsRegex(html);
}

function decodeBasicEntities(s: string): string {
	const safeCodePoint = (n: number) => {
		try {
			if (n < 0 || n > 0x10ffff) return '�';
			return String.fromCodePoint(n);
		} catch {
			return '�';
		}
	};
	return s
		.replace(/&nbsp;/gi, ' ')
		.replace(/&#(\d+);/g, (_, n) => safeCodePoint(Number.parseInt(n, 10)))
		.replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(Number.parseInt(h, 16)))
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"');
}

function cellInnerToPlain(inner: string): string {
	const decoded = decodeBasicEntities(inner);
	return decoded
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<\/p>\s*<p\b[^>]*>/gi, ' ')
		.replace(/<\/div>\s*<div\b[^>]*>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** Innermost &lt;td&gt;/&lt;th&gt; first (no nested table cells), for Node / tests without DOMParser. */
function flattenTableCellsRegex(html: string): string {
	let cur = html;
	let prev = '';
	while (cur !== prev) {
		prev = cur;
		cur = cur.replace(/<(td|th)(\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (full, tag: string, attrs: string, inner: string) => {
			if (/<(td|th)\b/i.test(inner)) {
				return full;
			}
			const plain = cellInnerToPlain(inner);
			return `<${tag}${attrs ?? ''}>${escapeHtml(plain)}</${tag}>`;
		});
	}
	return cur;
}

function isPipeTableRow(line: string): boolean {
	const t = line.trim();
	if (!t.startsWith('|') || !t.endsWith('|') || t.length < 3) return false;
	return (t.match(/\|/g) ?? []).length >= 2;
}

function isGfmAlignmentRow(line: string): boolean {
	const t = line.trim();
	if (!t.startsWith('|') || !t.endsWith('|')) return false;
	const inner = t.slice(1, -1).split('|');
	return (
		inner.length > 0 &&
		inner.every((cell) => {
			const c = cell.trim();
			return /^:?-{3,}:?$/.test(c);
		})
	);
}

function separatorRowForHeaderRow(headerRow: string): string | null {
	const t = headerRow.trim();
	const inner = t.slice(1, -1);
	const cells = inner.split('|');
	if (cells.length === 0) return null;
	return '|' + cells.map(() => ' --- ').join('|') + '|';
}

/**
 * Word tables without &lt;th&gt; become pipe rows without a GFM `| --- |` line, so many
 * renderers show plain text instead of a grid. Insert that row when missing (only affects
 * contiguous `| ... |` blocks, not fenced code — rare in Word imports).
 */
function insertMissingGfmTableSeparators(markdown: string): string {
	const lines = markdown.split(/\r?\n/);
	const out: string[] = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (!isPipeTableRow(line)) {
			out.push(line);
			i++;
			continue;
		}
		const block: string[] = [];
		while (i < lines.length && isPipeTableRow(lines[i])) {
			block.push(lines[i]);
			i++;
		}
		const secondIsSep = block.length >= 2 && isGfmAlignmentRow(block[1]);
		if (!secondIsSep) {
			const sep = separatorRowForHeaderRow(block[0]);
			if (sep) {
				out.push(block[0], sep, ...block.slice(1));
			} else {
				out.push(...block);
			}
		} else {
			out.push(...block);
		}
	}
	return out.join('\n');
}

/**
 * HTML (from Mammoth or the clipboard) as SOP markdown: each heading one level down
 * (`<h1>` is `##`, `<h2>` is `###`, capped at `######`; never a `#` title heading),
 * `-` bullets, fenced code, and every table as a pipe table with one line per row.
 */
export function htmlToSopMarkdown(html: string): string {
	const tableSafe = flattenTableCells(html);
	const raw = createTurndownForSop().turndown(tableSafe).trim();
	return insertMissingGfmTableSeparators(raw);
}

// ---------------------------------------------------------------------------
// Paste

/** Elements that make pasted HTML worth converting; anything else pastes as plain text. */
const structureSelector = 'h1, h2, h3, h4, h5, h6, ul, ol, table, b, strong, i, em, blockquote, pre';

/**
 * Formatted text from the clipboard (Word, Google Docs, LibreOffice, a web page) as SOP
 * markdown, or null when it has no headings, lists, tables or emphasis (then the plain
 * text is the better paste). Images are dropped (they are not uploaded files), links the
 * server would refuse keep only their text, and each table is written by the table model
 * (tables.ts). Browser only (DOMParser).
 */
export function pastedHtmlToSopMarkdown(html: string): string | null {
	if (typeof DOMParser === 'undefined') return null;
	const body = new DOMParser().parseFromString(html, 'text/html').body;
	cleanPastedHtml(body);
	if (!body.querySelector(structureSelector)) return null;

	const turndown = createTurndownForSop();
	turndown.addRule('sopPastedTable', {
		filter: 'table',
		replacement(_content, node) {
			const table = fromHtmlTable((node as HTMLElement).outerHTML);
			return table ? '\n\n' + serializeTable(table) + '\n\n' : '';
		}
	});
	const markdown = turndown.turndown(body).trim();
	// Belt and braces: never paste something the server refuses as raw HTML.
	if (!markdown || checkDraft(markdown).some((c) => c.code === 'raw_html')) return null;
	return markdown;
}

function cleanPastedHtml(body: HTMLElement): void {
	body.querySelectorAll('style, script, meta, link, title, template, img, picture, svg').forEach((el) => el.remove());
	for (const a of body.querySelectorAll('a')) {
		const href = a.getAttribute('href') ?? '';
		if (!href || href.startsWith('#') || checkLinkTarget(href).status !== 'ok') a.replaceWith(...a.childNodes);
	}
	// Google Docs wraps the whole selection in a non-bold <b>, and marks bold and
	// italic with styled spans instead.
	for (const b of body.querySelectorAll('b[id^="docs-internal-guid"]')) b.replaceWith(...b.childNodes);
	for (const span of body.querySelectorAll<HTMLElement>('span[style]')) {
		const weight = span.style.fontWeight;
		const bold = weight === 'bold' || Number(weight) >= 600;
		const italic = span.style.fontStyle === 'italic';
		if (!bold && !italic) continue;
		const doc = span.ownerDocument;
		let inner: HTMLElement = span;
		for (const tag of [bold && 'strong', italic && 'em'].filter((t): t is string => !!t)) {
			const wrap = doc.createElement(tag);
			wrap.append(...inner.childNodes);
			inner.append(wrap);
			inner = wrap;
		}
	}
	wordListsToLists(body);
}

/**
 * Word puts list items on the clipboard as paragraphs styled `mso-list`, with the
 * number or bullet in a span styled `mso-list:Ignore`. Turn each run of them into
 * an <ol> or <ul> (one level; nested Word lists come out flat).
 */
function wordListsToLists(body: HTMLElement): void {
	const isItem = (el: Element | null): el is HTMLElement =>
		!!el && el.tagName === 'P' && /mso-list\s*:\s*l\d/i.test(el.getAttribute('style') ?? '');
	for (const first of Array.from(body.querySelectorAll('p'))) {
		if (!isItem(first) || !first.isConnected) continue;
		const marker = first.querySelector('span[style*="mso-list"]')?.textContent?.trim() ?? '';
		const list = body.ownerDocument.createElement(/^[0-9a-z]{1,3}[.)]$/i.test(marker) ? 'ol' : 'ul');
		first.before(list);
		let item: Element | null = first;
		while (isItem(item)) {
			const next: Element | null = item.nextElementSibling;
			item.querySelectorAll('span[style*="mso-list"]').forEach((s) => {
				if (/mso-list\s*:\s*ignore/i.test(s.getAttribute('style') ?? '')) s.remove();
			});
			const li = body.ownerDocument.createElement('li');
			li.append(...item.childNodes);
			list.append(li);
			item.remove();
			item = next;
		}
	}
}
