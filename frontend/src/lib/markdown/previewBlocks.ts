import { marked, type Token, type TokensList } from 'marked';

/*
 * Side-by-side preview (issue 09): the preview scrolls to the block under the
 * caret. Both sides use marked's top-level tokens, whose `raw` texts add up to
 * the LF text, so a caret offset maps to a token index and the rendered HTML
 * marks where each token starts. This is not two-way scroll syncing.
 */

/** Tokens that produce no HTML of their own. */
function rendersNothing(token: Token): boolean {
	return token.type === 'space' || token.type === 'def';
}

/** marked reads CRLF and CR as LF, and so does the textarea's value. */
function normalize(text: string): string {
	return text.replace(/\r\n?/g, '\n');
}

/**
 * Index of the top-level token that holds `offset` (in LF text). Blank lines and
 * link definitions resolve to the block above, or the first block below when
 * nothing comes before. Null when the text renders nothing.
 */
export function blockAtOffset(text: string, offset: number): number | null {
	const tokens = marked.lexer(normalize(text));
	let at = tokens.length - 1;
	let end = 0;
	for (let i = 0; i < tokens.length; i++) {
		end += tokens[i].raw.length;
		if (offset < end) {
			at = i;
			break;
		}
	}
	for (let i = at; i >= 0; i--) if (!rendersNothing(tokens[i])) return i;
	for (let i = at + 1; i < tokens.length; i++) if (!rendersNothing(tokens[i])) return i;
	return null;
}

/** Id of the element where top-level token `index` starts in the rendered preview. */
export function blockElementId(prefix: string, index: number): string {
	return `${prefix}-block-${index}`;
}

/** First opening tag of an HTML fragment (not a comment or doctype). */
const firstTag = /^(\s*<[a-zA-Z][a-zA-Z0-9-]*)/;

/**
 * Renders the text one top-level token at a time with `parse` (marked's parser
 * with the caller's renderer) and puts an `id` on the first element of each
 * block. The output is marked's own HTML plus those ids; `sanitizeSopHtml`
 * keeps `id`, so it can still run over the whole result.
 */
export function renderMarkedBlocks(
	text: string,
	parse: (tokens: TokensList) => string,
	prefix: string
): string {
	const tokens = marked.lexer(normalize(text));
	let html = '';
	tokens.forEach((token, index) => {
		if (rendersNothing(token)) return;
		const one = Object.assign([token], { links: tokens.links }) as TokensList;
		html += parse(one).replace(firstTag, `$1 id="${blockElementId(prefix, index)}"`);
	});
	return html;
}

/** Space left above a block the preview scrolls to, in pixels. */
const scrollMargin = 16;

/**
 * Where the preview pane should scroll so the caret's block shows, or null when
 * it is already in view (the start of a block taller than the pane counts).
 * `blockTop` is measured from the top of the scrolled content.
 */
export function previewScrollTop(p: {
	blockTop: number;
	blockHeight: number;
	scrollTop: number;
	viewHeight: number;
}): number | null {
	const shown = Math.min(p.blockHeight, p.viewHeight - scrollMargin);
	if (p.blockTop >= p.scrollTop && p.blockTop + shown <= p.scrollTop + p.viewHeight) return null;
	return Math.max(0, p.blockTop - scrollMargin);
}
