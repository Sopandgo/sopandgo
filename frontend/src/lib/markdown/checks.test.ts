import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SOPAsset } from '#lib/sdk/types.js';
import { checkDraft, fixAction, matchingFix, type Check } from './checks';

interface PolicyCase {
    name: string;
    markdown: string;
    code: string | null;
}

// Shared with backend/internal/markdown/validate_test.go: the server's answer for
// each document. A rule changed on one side fails the other side's tests.
const policyCases: PolicyCase[] = JSON.parse(
    readFileSync(resolve(process.cwd(), '..', 'backend', 'internal', 'markdown', 'testdata', 'policy_cases.json'), 'utf8'),
);

const policyCodes = new Set([
    'content_too_large',
    'raw_html',
    'disallowed_url',
    'disallowed_scheme',
    'invalid_url',
    'url_too_long',
]);

function firstPolicyCode(checks: Check[]): string | null {
    return checks.find((c) => c.level === 'block' && policyCodes.has(c.code))?.code ?? null;
}

describe('checkDraft and the server policy (shared fixture)', () => {
    it('has cases to compare', () => {
        expect(policyCases.length).toBeGreaterThan(50);
    });

    for (const tc of policyCases) {
        it(`${tc.name} → ${tc.code ?? 'accepted'}`, () => {
            expect(firstPolicyCode(checkDraft(tc.markdown, { assets: [] }))).toBe(tc.code);
        });
    }
});

function asset(file_name: string): SOPAsset {
    return { id: `id-${file_name}`, file_name, content_hash: 'h', created_at: '2026-01-01T00:00:00Z' };
}

function only(checks: Check[], code: string): Check[] {
    return checks.filter((c) => c.code === code);
}

/** Applies a check's fix the way the editor does. */
function applyFix(text: string, check: Check): string {
    const fix = check.fix!;
    return text.slice(0, fix.from) + fix.insert + text.slice(fix.to);
}

describe('checkDraft line numbers', () => {
    const lf = '\n\n## Safety\n\nWear gloves.<br>Check the hood.\n\nSee the [hazard page](intranet/hazards).\n';

    it('counts front-of-document blank lines', () => {
        const checks = checkDraft(lf);
        expect(checks.map((c) => [c.code, c.line])).toEqual([
            ['raw_html', 5],
            ['disallowed_url', 7],
        ]);
    });

    it('gives the same lines for CRLF text', () => {
        const crlf = lf.replace(/\n/g, '\r\n');
        expect(checkDraft(crlf).map((c) => c.line)).toEqual([5, 7]);
    });

    it('finds problems inside lists, quotes and tables', () => {
        const text = [
            '# Steps', // 1
            '', // 2
            '- one', // 3
            '- two <b>bold</b>', // 4
            '', // 5
            '> quoted', // 6
            '> [x](ftp://x.org)', // 7
            '', // 8
            '| a | b |', // 9
            '|---|---|', // 10
            '| 1 | <i>2</i> |', // 11
        ].join('\r\n');
        expect(checkDraft(text).filter((c) => c.level === 'block').map((c) => [c.code, c.line])).toEqual([
            ['raw_html', 4],
            ['raw_html', 4],
            ['disallowed_scheme', 7],
            ['raw_html', 11],
            ['raw_html', 11],
        ]);
    });

    it('finds the second of two identical problems on its own line', () => {
        const text = 'a <br> b\n\nc <br> d\n';
        expect(only(checkDraft(text), 'raw_html').map((c) => c.line)).toEqual([1, 3]);
    });
});

describe('checkDraft asset references (mirrors backend/internal/sop/validate.go)', () => {
    const assets = [asset('ph meter.png'), asset('a (1).png'), asset('Manual.pdf')];

    it('accepts references to uploaded files, encoded as the server decodes them', () => {
        const text = '![m](assets/ph%20meter.png) ![p](assets/ph+meter.png) [doc](assets/Manual.pdf)\n';
        expect(only(checkDraft(text, { assets }), 'asset_missing')).toEqual([]);
    });

    it('blocks a reference to a file that is not uploaded, with its line', () => {
        const checks = checkDraft('Intro\n\n![x](assets/ph-meter.jpg)\n', { assets });
        expect(only(checks, 'asset_missing')).toEqual([
            { level: 'block', code: 'asset_missing', line: 3, params: { name: 'ph-meter.jpg' } },
        ]);
    });

    it('is case-sensitive like the server, unlike the preview', () => {
        expect(only(checkDraft('[d](assets/manual.pdf)', { assets }), 'asset_missing')).toHaveLength(1);
    });

    it('checks references inside code too, as the server does', () => {
        // The Word import placeholder blocks Publish until it is replaced.
        const checks = checkDraft('`![description](assets/filename)`', { assets });
        expect(only(checks, 'asset_missing').map((c) => c.params.name)).toEqual(['filename']);
    });

    it('blocks a reference whose encoding the server cannot read', () => {
        expect(only(checkDraft('![x](assets/a%zz.png)', { assets }), 'asset_missing')).toHaveLength(1);
    });

    it('stops at the first ) like the server, so an unencoded ( ) name is missing', () => {
        expect(only(checkDraft('![x](assets/a (1).png)', { assets }), 'asset_missing')).toHaveLength(1);
        expect(only(checkDraft('![x](assets/a%20%281%29.png)', { assets }), 'asset_missing')).toEqual([]);
    });

    it('leaves paths the server cleans first to the server', () => {
        expect(only(checkDraft('![x](assets/./ph%20meter.png)', { assets }), 'asset_missing')).toEqual([]);
    });
});

describe('checkDraft warnings', () => {
    const assets = [asset('scheme.pdf'), asset('ph.png')];

    it('warns about a PDF written as an image', () => {
        const checks = checkDraft('![Wiring](assets/scheme.pdf)', { assets });
        expect(checks).toEqual([
            {
                level: 'warn',
                code: 'pdf_as_image',
                line: 1,
                params: { name: 'scheme.pdf' },
                fix: { kind: 'pdf_link', from: 0, to: 1, insert: '' },
            },
        ]);
    });

    it('turns a caption-less PDF image into a link named after the file', () => {
        const text = 'See ![](assets/scheme.pdf).';
        const [check] = only(checkDraft(text, { assets }), 'pdf_as_image');
        expect(applyFix(text, check)).toBe('See [scheme.pdf](assets/scheme.pdf).');
    });

    it('warns about an image without a caption', () => {
        const checks = checkDraft('Text\n\n![](assets/ph.png)\n![ ](assets/ph.png)\n![pH meter](assets/ph.png)', { assets });
        expect(only(checks, 'image_no_caption').map((c) => [c.level, c.line])).toEqual([
            ['warn', 3],
            ['warn', 4],
        ]);
    });

    it('offers the image dialog for a caption-less uploaded image, but not for a web image', () => {
        const text = 'Text\n\n![](assets/ph.png)\n![](https://example.com/a.png)';
        const checks = only(checkDraft(text, { assets }), 'image_no_caption');
        // The image dialog does the change; the span marks the image, and applied as text it changes nothing.
        expect(checks[0].fix).toEqual({ kind: 'add_caption', from: 6, to: 24, insert: '![](assets/ph.png)' });
        expect(checks[1].fix).toBeUndefined();
    });

    it('warns about table rows with more or fewer cells than the header', () => {
        const text = [
            '| Step | Reagent | Volume |', // 1
            '| --- | --- | --- |', // 2
            '| 1 | Buffer | 5 ml |', // 3
            '| 2 | Water | 10 ml | extra |', // 4
            '| 3 | Salt |', // 5
            '| 4 | a \\| b | 1 ml |', // 6
            '5 | no | pipes', // 7
        ].join('\n');
        expect(only(checkDraft(text), 'table_ragged')).toEqual([
            { level: 'warn', code: 'table_ragged', line: 4, params: { header: 3, row: 4, kind: 'extra' } },
            { level: 'warn', code: 'table_ragged', line: 5, params: { header: 3, row: 2, kind: 'missing' } },
        ]);
    });

    it('warns about a ragged table after CRLF lines and front blank lines', () => {
        const text = '\r\n\r\nIntro\r\n\r\n| a | b |\r\n|---|---|\r\n| 1 |\r\n';
        expect(only(checkDraft(text), 'table_ragged').map((c) => c.line)).toEqual([7]);
    });

    it('warns about outline hints left in the draft', () => {
        const hints = ['Describe why this procedure exists.', 'List the equipment.'];
        const text = '## Purpose\n\n> Describe why this procedure exists.\n\n## Equipment\n\n- Gloves\n';
        expect(only(checkDraft(text, { outlineHints: hints }), 'outline_hint_left')).toEqual([
            {
                level: 'warn',
                code: 'outline_hint_left',
                line: 3,
                params: { hint: 'Describe why this procedure exists.' },
            },
        ]);
        expect(only(checkDraft(text), 'outline_hint_left')).toEqual([]);
    });

    it('warns when the first heading repeats the SOP title, ignoring case and spaces', () => {
        const text = '# Bacterial  glycerol stock\r\n\r\n## Purpose\r\n\r\nText.\r\n';
        const [check] = only(checkDraft(text, { sopTitle: 'Bacterial Glycerol Stock ' }), 'title_repeated');
        expect(check).toMatchObject({ level: 'warn', line: 1, fix: { kind: 'remove_heading' } });
        expect(applyFix(text, check)).toBe('## Purpose\r\n\r\nText.\r\n');
    });

    it('only compares the first heading', () => {
        const text = '## Purpose\n\n## Bacterial glycerol stock\n';
        expect(only(checkDraft(text, { sopTitle: 'Bacterial glycerol stock' }), 'title_repeated')).toEqual([]);
        expect(only(checkDraft('## Purpose\n'), 'title_repeated')).toEqual([]);
    });
});

describe('checkDraft fixes', () => {
    function fixed(text: string, code: string): string {
        const check = only(checkDraft(text), code)[0];
        expect(check?.fix).toBeDefined();
        return applyFix(text, check);
    }

    it('replaces a <br> in the middle of a line with a new paragraph', () => {
        const text = 'Wear gloves.<br>Check the hood.\n';
        expect(fixed(text, 'raw_html')).toBe('Wear gloves.\n\nCheck the hood.\n');
        expect(checkDraft(fixed(text, 'raw_html'))).toEqual([]);
    });

    it('turns a <br> at the end of a line into an empty line', () => {
        expect(fixed('Wear gloves. <br>\nCheck the hood.', 'raw_html')).toBe('Wear gloves.\n\nCheck the hood.');
    });

    it('removes a <br> that ends the paragraph', () => {
        expect(fixed('Wear gloves.<br/>\n\nNext.', 'raw_html')).toBe('Wear gloves.\n\nNext.');
        expect(fixed('Wear gloves.<BR>', 'raw_html')).toBe('Wear gloves.');
    });

    it('maps fix offsets back to CRLF text', () => {
        expect(fixed('Intro\r\n\r\nWear gloves.<br>Check.\r\n', 'raw_html')).toBe('Intro\r\n\r\nWear gloves.\n\nCheck.\r\n');
    });

    it('offers no fix for other tags, or a <br> inside a table or list', () => {
        const checks = checkDraft('a <b>x</b>\n\n- item <br> more\n\n| a |\n|---|\n| x<br>y |\n');
        expect(only(checks, 'raw_html').map((c) => c.fix)).toEqual([undefined, undefined, undefined, undefined]);
    });

    it('adds https:// to an address that looks like a web address', () => {
        expect(fixed('See [the site](example.com/page).', 'disallowed_url')).toBe('See [the site](https://example.com/page).');
    });

    it('writes a bare email address as an email link', () => {
        const text = 'Contact a@b.co or <c@d.org>.';
        const checks = only(checkDraft(text), 'disallowed_url');
        expect(checks.map((c) => [c.params.url, c.fix?.kind])).toEqual([
            ['a@b.co', 'email_link'],
            ['c@d.org', 'email_link'],
        ]);
        expect(applyFix(text, checks[0])).toBe('Contact [a@b.co](mailto:a@b.co) or <c@d.org>.');
        expect(applyFix(text, checks[1])).toBe('Contact a@b.co or [c@d.org](mailto:c@d.org).');
        expect(checkDraft('Contact [a@b.co](mailto:a@b.co).')).toEqual([]);
    });

    it('offers no fix for a relative path that does not look like a web address', () => {
        expect(only(checkDraft('[x](intranet/hazards)'), 'disallowed_url')[0]).toMatchObject({
            params: { url: 'intranet/hazards' },
            fix: undefined,
        });
    });

    it('names the scheme that is not allowed', () => {
        expect(only(checkDraft('[x](tel:+123)'), 'disallowed_scheme')[0].params).toEqual({ url: 'tel:+123', scheme: 'tel' });
    });
});

describe('matchingFix', () => {
    it('finds the same check again in text that changed since it was checked', () => {
        const [old] = only(checkDraft('Line one.\nA<br>B'), 'raw_html');
        const fresh = checkDraft('Line one, longer now.\nA<br>B');
        expect(matchingFix(old, fresh)).toEqual({ kind: 'line_break', from: 23, to: 27, insert: '\n\n' });
    });

    it('finds nothing when the problem moved to another line or is gone', () => {
        const [old] = only(checkDraft('Line one.\nA<br>B'), 'raw_html');
        expect(matchingFix(old, checkDraft('Line one.\n\nA<br>B'))).toBeUndefined();
        expect(matchingFix(old, checkDraft('Line one.\nAB'))).toBeUndefined();
    });
});

describe('fixAction', () => {
    it('applies a text fix with the caret after the inserted text', () => {
        expect(fixAction({ kind: 'line_break', from: 12, to: 16, insert: '\n\n' })).toEqual({
            kind: 'edit',
            edit: { from: 12, to: 16, insert: '\n\n', selectStart: 14, selectEnd: 14 },
        });
    });

    it('opens the image dialog inside the image for a missing caption', () => {
        // 'Text\n\n![](assets/ph.png)': the image starts at 6, so 8 is between `![` and `]`.
        expect(fixAction({ kind: 'add_caption', from: 6, to: 24, insert: '![](assets/ph.png)' })).toEqual({
            kind: 'caption',
            at: 8,
        });
    });
});

describe('checkDraft overall', () => {
    it('finds nothing in a clean draft', () => {
        const assets = [asset('ph.png')];
        expect(checkDraft('## Purpose\n\nText with [a link](https://example.com).\n\n![pH meter](assets/ph.png)\n', { assets, sopTitle: 'Glycerol stock' })).toEqual([]);
        expect(checkDraft('')).toEqual([]);
    });

    it('lists blocking problems first, each group in line order', () => {
        const text = '![](https://example.com/a.png)\n\n[x](relative.md)\n\n<div>x</div>\n';
        expect(checkDraft(text).map((c) => [c.level, c.code, c.line])).toEqual([
            ['block', 'disallowed_url', 3],
            ['block', 'raw_html', 5],
            ['warn', 'image_no_caption', 1],
        ]);
    });

    it('stops at the size limit, measured in UTF-8 bytes like the server', () => {
        // 'ä' is two bytes in UTF-8.
        const tooLarge = 'ä'.repeat(5 * 1024 * 1024 + 1);
        expect(checkDraft(tooLarge)).toEqual([{ level: 'block', code: 'content_too_large', line: 1, params: {} }]);
        expect(only(checkDraft('ä'.repeat(5 * 1024 * 1024)), 'content_too_large')).toEqual([]);
    });

    it('checks a 50 kB draft quickly', () => {
        const section = [
            '## Section',
            '',
            'Paragraph with **bold**, a [link](https://example.com) and `code`. Wear gloves.<br>Then continue.',
            '',
            '1. Step one',
            '2. Step two with ![](assets/missing.png)',
            '',
            '| Step | Reagent | Volume |',
            '| --- | --- | --- |',
            '| 1 | Buffer | 5 ml |',
            '| 2 | Water | 10 ml | extra |',
            '',
        ].join('\n');
        const text = section.repeat(Math.ceil(50_000 / section.length));
        expect(text.length).toBeGreaterThanOrEqual(50_000);
        checkDraft(text); // warm up
        const runs = 20;
        const start = performance.now();
        for (let i = 0; i < runs; i++) checkDraft(text, { assets: [], sopTitle: 'Title' });
        const perRun = (performance.now() - start) / runs;
        // Measured once (Dec 2026, Node 24): ~7.5 ms for 50 kB outside vitest, ~6 ms of it in
        // marked's lexer. The bound only catches a pathological slowdown on slow CI machines.
        expect(perRun).toBeLessThan(50);
    });
});
