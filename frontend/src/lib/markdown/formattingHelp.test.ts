import { marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { locales } from '#lib/paraglide/runtime.js';
import { checkDraft } from './checks';
import { formattingHelpRows, helpRows, type HelpWords } from './formattingHelp';

const words: HelpWords = {
    heading: 'Safety',
    bold: 'gloves',
    italic: 'note',
    steps: ['Weigh', 'Dissolve'],
    check: 'Gloves on',
    link: 'SDS',
    quote: 'Note',
};

describe('helpRows', () => {
    it('shows what to type for each row, and the toolbar action its button runs', () => {
        expect(helpRows(words).map((r) => [r.id, r.source, r.action, r.opensDialog])).toEqual([
            ['heading', '## Safety', 'heading2', false],
            ['bold', '**gloves**', 'bold', false],
            ['italic', '_note_', 'italic', false],
            ['numbered', '1. Weigh\n2. Dissolve', 'ordered', false],
            ['checklist', '- [ ] Gloves on', 'task', false],
            ['table', '| A | B |\n| --- | --- |\n| 1 | 2 |', 'table', true],
            ['link', '[SDS](https://…)', 'link', true],
            ['quote', '> Note', 'quote', false],
        ]);
    });
});

/** The element each example must turn into in the preview. */
const expected: Record<string, RegExp> = {
    heading: /^<h2>[^<]+<\/h2>$/,
    bold: /^<p><strong>[^<]+<\/strong><\/p>$/,
    italic: /^<p><em>[^<]+<\/em><\/p>$/,
    numbered: /^<ol>\s*<li>[^<]+<\/li>\s*<li>[^<]+<\/li>\s*<\/ol>$/,
    checklist: /^<ul>\s*<li><input [^>]*type="checkbox"[^>]*>[^<]+<\/li>\s*<\/ul>$/,
    table: /^<table>.*<th>A<\/th>.*<td>2<\/td>.*<\/table>$/s,
    link: /^<p><a href="https:\/\/[^"]*">[^<]+<\/a><\/p>$/,
    quote: /^<blockquote>\s*<p>[^<]+<\/p>\s*<\/blockquote>$/,
};

describe('formattingHelpRows in every locale', () => {
    for (const locale of locales) {
        it(`${locale}: every example renders as it says and passes the draft checks`, () => {
            const rows = formattingHelpRows(locale);
            expect(rows.map((r) => r.id)).toEqual(Object.keys(expected));
            for (const row of rows) {
                const html = marked.parse(row.source, { async: false }).trim();
                expect(html, `${row.id}: ${row.source}`).toMatch(expected[row.id]);
                expect(checkDraft(row.source, { assets: [] }).filter((c) => c.level === 'block')).toEqual([]);
            }
        });
    }
});
