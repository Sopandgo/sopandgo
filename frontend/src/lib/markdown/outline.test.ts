import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { marked } from 'marked';
import { describe, expect, it } from 'vitest';
import { locales } from '#lib/paraglide/runtime.js';
import { checkDraft } from './checks';
import { buildOutline, sopOutline, type OutlineText } from './outline';

interface Block {
    tag: string;
    text: string;
}

// Shared with backend/internal/markdown/outline_test.go, which checks that goldmark
// (validation, PDF) renders the same blocks as marked (preview) does here.
const fixture: { text: OutlineText; markdown: string; blocks: Block[]; checkboxes: number } = JSON.parse(
    readFileSync(resolve(process.cwd(), '..', 'backend', 'internal', 'markdown', 'testdata', 'outline.json'), 'utf8'),
);

const voidTags = new Set(['br', 'hr', 'img', 'input']);

/** Top-level elements of rendered HTML and their text; mirrors topLevelBlocks in outline_test.go. */
function topLevelBlocks(html: string): Block[] {
    const blocks: Block[] = [];
    let depth = 0;
    let open: { tag: string; from: number } | null = null;
    for (const match of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*>/g)) {
        const [, closing, tag] = match;
        if (voidTags.has(tag)) continue;
        if (closing) {
            depth--;
            if (depth === 0 && open) {
                const inner = html.slice(open.from, match.index);
                const text = inner.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                blocks.push({ tag: open.tag, text });
                open = null;
            }
        } else {
            if (depth === 0) open = { tag, from: match.index + match[0].length };
            depth++;
        }
    }
    return blocks;
}

function render(markdown: string): string {
    return marked.parse(markdown, { async: false });
}

describe('buildOutline', () => {
    it('writes the outline from the given text (shared fixture)', () => {
        expect(buildOutline(fixture.text).markdown).toBe(fixture.markdown);
    });

    it('starts at a section heading, never a # title heading', () => {
        expect(fixture.markdown.startsWith('## ')).toBe(true);
        expect(fixture.markdown).not.toMatch(/^# /m);
    });

    it('renders the fixture blocks in the preview', () => {
        const html = render(fixture.markdown);
        expect(topLevelBlocks(html)).toEqual(fixture.blocks);
        expect(html.match(/type="checkbox"/g)?.length ?? 0).toBe(fixture.checkboxes);
    });

    it('lists the hints a person should replace', () => {
        const t = fixture.text;
        expect(buildOutline(t).hints).toEqual([
            t.purposeHint,
            t.scopeHint,
            t.safetyHint,
            t.procedureHint,
            t.referencesHint,
        ]);
    });

    it('keeps the table intact when a column name holds a pipe', () => {
        const outline = buildOutline({ ...fixture.text, materialsColumns: ['Item | name', 'Amount', 'Notes'] });
        const table = topLevelBlocks(render(outline.markdown)).find((b) => b.tag === 'table');
        expect(table?.text).toBe('Item | name Amount Notes');
    });
});

describe('sopOutline in every locale', () => {
    const tags = fixture.blocks.map((b) => b.tag);

    for (const locale of locales) {
        it(`${locale}: same structure, passes the draft checks, flags only its hints`, () => {
            const outline = sopOutline(locale);
            const html = render(outline.markdown);
            expect(topLevelBlocks(html).map((b) => b.tag)).toEqual(tags);
            expect(html.match(/type="checkbox"/g)?.length ?? 0).toBe(fixture.checkboxes);

            const checks = checkDraft(outline.markdown, { assets: [], outlineHints: outline.hints });
            expect(checks.filter((c) => c.level === 'block')).toEqual([]);
            expect(checks.map((c) => c.code)).toEqual(outline.hints.map(() => 'outline_hint_left'));
            expect(outline.hints.every((h) => h.trim().length > 0)).toBe(true);
        });
    }

    it('is translated (German headings differ from English)', () => {
        expect(sopOutline('de').markdown).not.toBe(sopOutline('en').markdown);
    });

    it('matches the shared fixture in English', () => {
        expect(sopOutline('en').markdown).toBe(fixture.markdown);
    });
});
