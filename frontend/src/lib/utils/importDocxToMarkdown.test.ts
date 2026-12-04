/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { mammothHtmlToSopMarkdown } from './importDocxToMarkdown';
import { wordTableHtml } from './importDocxToMarkdown.fixtures';

describe('mammothHtmlToSopMarkdown', () => {
	it('writes Word Heading 1 as ## and Heading 2 as ###, never a # title heading', () => {
		const md = mammothHtmlToSopMarkdown('<h1>Purpose</h1><p>Why.</p><h2>Details</h2>');
		expect(md).toBe('## Purpose\n\nWhy.\n\n### Details');
	});

	it('does not leave raw <table> HTML when the table has no GFM header row', () => {
		const md = mammothHtmlToSopMarkdown(wordTableHtml.headerless);
		expect(md.toLowerCase()).not.toContain('<table');
		expect(md.toLowerCase()).not.toContain('<tbody');
		expect(md.toLowerCase()).not.toContain('<tr');
		expect(md).toContain('One');
		expect(md).toContain('Four');
		// First row becomes header; separator inserted so GFM renders a real table
		expect(md).toMatch(/\|[^\n]*---[^\n]*\|/);
	});

	it('keeps Word-style table cells (p in td) on one markdown row per tr', () => {
		const md = mammothHtmlToSopMarkdown(wordTableHtml.paragraphCells);
		expect(md).toContain('DESCRIPTION');
		expect(md).toContain('Results to death');
		const lines = md.split('\n').filter((l) => l.includes('|') && l.trim().startsWith('|'));
		for (const line of lines) {
			expect(line).not.toMatch(/\n/);
		}
		expect(lines.some((l) => l.includes('DESCRIPTION') && l.includes('DEFINITION'))).toBe(true);
	});

	it('still converts a proper header table to markdown pipes', () => {
		const md = mammothHtmlToSopMarkdown(wordTableHtml.withHeader);
		expect(md.toLowerCase()).not.toContain('<table');
		expect(md).toContain('|');
		expect(md).toContain('A');
	});

	it('does not leave inline HTML from placeholder paragraphs', () => {
		const html = '<p>Before</p><img src="data:image/png;base64,xx" alt="x"/><p>After</p>';
		const md = mammothHtmlToSopMarkdown(html);
		expect(md.toLowerCase()).not.toContain('<img');
		expect(md.toLowerCase()).not.toContain('<p>');
		expect(md).toMatch(/Image from Word/i);
		expect(md).toMatch(/assets\/filename/);
	});
});
