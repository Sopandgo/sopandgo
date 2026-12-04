import { describe, expect, it } from 'vitest';
import { marked } from 'marked';
import { sanitizeSopHtml } from '#lib/security/sanitizeSopHtml.js';
import { blockAtOffset, blockElementId, previewScrollTop, renderMarkedBlocks } from './previewBlocks';

const doc = [
	'## Materials', // 0
	'',
	'| Reagent | Amount |',
	'| --- | ---: |',
	'| NaCl | 8.0 g |',
	'',
	'## Safety',
	'',
	'- [ ] Wear gloves',
	'- [ ] Check the balance',
	'',
	'Text after the list.'
].join('\n');

/** Index of the top-level token whose text starts with `prefix`. */
function tokenIndex(text: string, prefix: string): number {
	return marked.lexer(text).findIndex((t) => t.raw.startsWith(prefix));
}

describe('blockAtOffset', () => {
	it('finds the block that holds the caret', () => {
		expect(blockAtOffset(doc, 0)).toBe(tokenIndex(doc, '## Materials'));
		expect(blockAtOffset(doc, doc.indexOf('NaCl'))).toBe(tokenIndex(doc, '| Reagent'));
		expect(blockAtOffset(doc, doc.indexOf('Safety'))).toBe(tokenIndex(doc, '## Safety'));
		expect(blockAtOffset(doc, doc.indexOf('Check the'))).toBe(tokenIndex(doc, '- [ ] Wear'));
		expect(blockAtOffset(doc, doc.indexOf('after'))).toBe(tokenIndex(doc, 'Text after'));
	});

	it('takes the last block when the caret is at the very end', () => {
		expect(blockAtOffset(doc, doc.length)).toBe(tokenIndex(doc, 'Text after'));
	});

	it('uses the block above for blank lines and link definitions', () => {
		const text = 'First paragraph.\n\n\n\n[ref]: https://example.org\n\nSecond.';
		const blank = text.indexOf('\n\n\n') + 2;
		expect(blockAtOffset(text, blank)).toBe(tokenIndex(text, 'First'));
		expect(blockAtOffset(text, text.indexOf('[ref]') + 2)).toBe(tokenIndex(text, 'First'));
	});

	it('uses the first block when only blank lines come before it', () => {
		const text = '\n\n\n## Purpose';
		expect(blockAtOffset(text, 1)).toBe(tokenIndex(text, '## Purpose'));
	});

	it('returns null when nothing would be rendered', () => {
		expect(blockAtOffset('', 0)).toBeNull();
		expect(blockAtOffset('\n\n\n', 2)).toBeNull();
	});

	it('counts offsets in the text as the textarea gives it, even with CRLF line ends', () => {
		// The textarea reports offsets in LF text; a CRLF string is read the same way.
		const crlf = '## A\r\n\r\nPara one.\r\n\r\n## B\r\n';
		const lf = crlf.replace(/\r\n/g, '\n');
		expect(blockAtOffset(crlf, lf.indexOf('## B'))).toBe(tokenIndex(lf, '## B'));
	});
});

describe('renderMarkedBlocks', () => {
	const parse = (tokens: Parameters<typeof marked.parser>[0]) => marked.parser(tokens);
	const sample = [
		'## Purpose',
		'',
		'Mix [the buffer][buf] well.',
		'',
		'[buf]: https://example.org/buffer',
		'',
		'1. One',
		'2. Two',
		'',
		'> A note',
		'',
		'---',
		'',
		'```',
		'code',
		'```',
		'',
		'| A | B |',
		'| --- | --- |',
		'| 1 | 2 |'
	].join('\n');

	it('renders the same HTML as marked, apart from the block ids', () => {
		const tagged = renderMarkedBlocks(sample, parse, 'p1');
		const plain = tagged.replace(/ id="p1-block-\d+"/g, '');
		expect(plain).toBe(marked.parse(sample, { async: false }));
	});

	it('marks the first element of each rendered block with its token index', () => {
		const tagged = renderMarkedBlocks(sample, parse, 'p1');
		expect(tagged).toContain(`<h2 id="${blockElementId('p1', tokenIndex(sample, '## Purpose'))}">`);
		expect(tagged).toContain(`<p id="${blockElementId('p1', tokenIndex(sample, 'Mix'))}">`);
		expect(tagged).toContain(`<ol id="${blockElementId('p1', tokenIndex(sample, '1. One'))}">`);
		expect(tagged).toContain(`<hr id="${blockElementId('p1', tokenIndex(sample, '---'))}">`);
		expect(tagged).toContain(`<table id="${blockElementId('p1', tokenIndex(sample, '| A'))}">`);
		// Link definitions render nothing, so they get no id.
		expect(tagged).not.toContain(blockElementId('p1', tokenIndex(sample, '[buf]')) + '"');
	});

	it('keeps the ids through sanitizeSopHtml', () => {
		const html = sanitizeSopHtml(renderMarkedBlocks(sample, parse, 'p1'));
		expect(html).toContain(`id="${blockElementId('p1', tokenIndex(sample, '## Purpose'))}"`);
		expect(html).toContain(`id="${blockElementId('p1', tokenIndex(sample, '| A'))}"`);
	});

	it('renders nothing for empty text', () => {
		expect(renderMarkedBlocks('', parse, 'p1')).toBe('');
	});
});

describe('previewScrollTop', () => {
	const view = { scrollTop: 400, viewHeight: 500 };

	it('leaves the preview alone while the block is fully in view', () => {
		expect(previewScrollTop({ ...view, blockTop: 420, blockHeight: 100 })).toBeNull();
		expect(previewScrollTop({ ...view, blockTop: 800, blockHeight: 100 })).toBeNull();
	});

	it('scrolls a block above or below the view to just under the top edge', () => {
		expect(previewScrollTop({ ...view, blockTop: 100, blockHeight: 40 })).toBe(84);
		expect(previewScrollTop({ ...view, blockTop: 880, blockHeight: 40 })).toBe(864);
	});

	it('shows the start of a block taller than the view', () => {
		expect(previewScrollTop({ ...view, blockTop: 410, blockHeight: 2000 })).toBeNull();
		expect(previewScrollTop({ ...view, blockTop: 1000, blockHeight: 2000 })).toBe(984);
	});

	it('never scrolls above the top', () => {
		expect(previewScrollTop({ ...view, blockTop: 5, blockHeight: 20 })).toBe(0);
	});
});
