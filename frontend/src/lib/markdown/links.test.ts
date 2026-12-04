import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Edit, TextState } from './edits';
import {
    assetHref,
    checkEmailAddress,
    checkLinkTarget,
    checkWebAddress,
    fileLinkEdit,
    imageDialogEdit,
    imageDialogStart,
    imageMarkdown,
    linkDialogEdit,
    linkDialogStart,
    linkFieldValue,
    linkHref,
    linkKind,
    linkMarkdown
} from './links';

interface PolicyCase {
    name: string;
    markdown: string;
    code: string | null;
}

// Shared with backend/internal/markdown/validate_test.go.
const policyCases: PolicyCase[] = JSON.parse(
    readFileSync(resolve(process.cwd(), '..', 'backend', 'internal', 'markdown', 'testdata', 'policy_cases.json'), 'utf8')
);
const linkCodes = new Set(['disallowed_url', 'disallowed_scheme', 'invalid_url', 'url_too_long']);

/** The destination of a document that is exactly one link or image, as goldmark hands it over. */
function singleDestination(markdown: string): string | null {
    const match = /^!?\[[^\]]*\]\((.*)\)$/.exec(markdown);
    if (!match) return null;
    const inner = match[1].trim();
    if (inner.startsWith('<') && inner.endsWith('>')) return inner.slice(1, -1);
    // Unbracketed, a space ends the destination: such a document holds no link.
    return /\s/.test(inner) ? null : inner;
}

describe('checkLinkTarget and the server policy (shared fixture)', () => {
    const cases = policyCases
        .map((tc) => ({ ...tc, destination: singleDestination(tc.markdown) }))
        .filter((tc) => tc.destination !== null && (tc.code === null || linkCodes.has(tc.code)));

    it('has single-link cases to compare', () => {
        expect(cases.length).toBeGreaterThan(30);
    });

    for (const tc of cases) {
        it(`${tc.name} → ${tc.code ?? 'accepted'}`, () => {
            const result = checkLinkTarget(tc.destination!);
            expect(result.status === 'ok' ? null : result.code).toBe(tc.code);
        });
    }
});

// Destinations as goldmark hands them to checkDestination in
// backend/internal/markdown/validate.go. Whole documents are covered by the
// shared fixture in checks.test.ts.
describe('checkLinkTarget', () => {
    const allowed = [
        '',
        '   ',
        '#',
        '#section-1',
        'assets/a.png',
        'Assets/a.png',
        'assets/a%20(1).png',
        'mailto:',
        'mailto:a@b.co',
        'MAILTO:a@b.co',
        'https://example.com',
        ' https://x.org ',
        'http://example.com:8080/x',
        'HTTPS://EXAMPLE.COM',
        'https://example.com/%E2%9C%93',
        'https://example.com/?q=%zz',
        'https://user:pw@example.com/',
        'https://bücher.example/',
    ];
    for (const url of allowed) {
        it(`allows ${JSON.stringify(url)}`, () => {
            expect(checkLinkTarget(url)).toEqual({ status: 'ok' });
        });
    }

    const blocked: [string, string][] = [
        ['javascript:alert(1)', 'disallowed_scheme'],
        ['JAVASCRIPT:alert(1)', 'disallowed_scheme'],
        ['data:text/html,base64', 'disallowed_scheme'],
        ['file:///etc/passwd', 'disallowed_scheme'],
        ['ftp://example.com', 'disallowed_scheme'],
        ['tel:+123', 'disallowed_scheme'],
        ['javascript:%zz', 'disallowed_scheme'],
        ['//evil.example', 'disallowed_url'],
        ['relative.md', 'disallowed_url'],
        ['/absolute/path', 'disallowed_url'],
        ['./a.md', 'disallowed_url'],
        ['?q=1', 'disallowed_url'],
        ['https:x.org', 'disallowed_url'],
        ['http://', 'disallowed_url'],
        ['java&#115;cript:alert(1)', 'disallowed_url'],
        ['%zz', 'invalid_url'],
        ['http://[::1', 'invalid_url'],
        ['http://example.com:abc', 'invalid_url'],
        ['1a:b', 'invalid_url'],
        ['https://example.com/#%zz', 'invalid_url'],
        ['https://example.com/%zz', 'invalid_url'],
        ['http://exa mple.com', 'invalid_url'],
        [':nothing', 'invalid_url'],
        [`mailto:${'a'.repeat(4100)}`, 'url_too_long'],
    ];
    for (const [url, code] of blocked) {
        it(`flags ${JSON.stringify(url.slice(0, 40))} as ${code}`, () => {
            const result = checkLinkTarget(url);
            expect(result.status).not.toBe('ok');
            expect(result.status !== 'ok' && result.code).toBe(code);
        });
    }

    it('reports the scheme that is not allowed', () => {
        expect(checkLinkTarget('JavaScript:alert(1)')).toEqual({
            status: 'blocked',
            code: 'disallowed_scheme',
            detail: 'javascript',
        });
    });

    it('offers https:// for an address that looks like a host', () => {
        expect(checkLinkTarget('example.com/page')).toEqual({
            status: 'fixable',
            code: 'disallowed_url',
            fixed: 'https://example.com/page',
        });
        expect(checkLinkTarget('www.example.com')).toMatchObject({ fixed: 'https://www.example.com' });
    });

    it('offers mailto: for a bare email address', () => {
        expect(checkLinkTarget('a@b.co')).toEqual({
            status: 'fixable',
            code: 'disallowed_url',
            fixed: 'mailto:a@b.co',
        });
    });

    it('does not offer a fix for a relative path', () => {
        expect(checkLinkTarget('intranet/hazards')).toMatchObject({ status: 'blocked', code: 'disallowed_url' });
        expect(checkLinkTarget('relative.md')).toMatchObject({ status: 'blocked' });
    });
});

describe('assetHref', () => {
    it('writes assets/ with the file name percent-encoded, as the server decodes it', () => {
        expect(assetHref('gel image.png')).toBe('assets/gel%20image.png');
        expect(assetHref('a+b#c?.pdf')).toBe('assets/a%2Bb%23c%3F.pdf');
    });

    it('encodes parentheses, which would end the server asset reference early', () => {
        expect(assetHref('scan (1).png')).toBe('assets/scan%20%281%29.png');
    });
});

describe('linkMarkdown', () => {
    it('writes [text](href)', () => {
        expect(linkMarkdown('safety data sheet', 'https://example.com/sds')).toBe('[safety data sheet](https://example.com/sds)');
    });

    it('escapes brackets and backslashes in the text', () => {
        expect(linkMarkdown('see [1] \\ more', 'https://x.org')).toBe('[see \\[1\\] \\\\ more](https://x.org)');
    });

    it('keeps the text on one line', () => {
        expect(linkMarkdown('two\nlines', 'https://x.org')).toBe('[two lines](https://x.org)');
    });

    it('shows the address when there is no text', () => {
        expect(linkMarkdown('  ', 'https://x.org')).toBe('[https://x.org](https://x.org)');
        expect(linkMarkdown('', 'mailto:qa@lab.example')).toBe('[qa@lab.example](mailto:qa@lab.example)');
    });

    it('encodes spaces and parentheses in the address so the link stays one link', () => {
        expect(linkMarkdown('w', ' https://en.wikipedia.org/wiki/Buffer_(chemistry) ')).toBe(
            '[w](https://en.wikipedia.org/wiki/Buffer_%28chemistry%29)'
        );
        expect(linkMarkdown('m', 'mailto:qa@lab.example?subject=Gel run')).toBe('[m](mailto:qa@lab.example?subject=Gel%20run)');
    });
});

describe('imageMarkdown', () => {
    it('writes the caption as alt text and the file as an asset href', () => {
        expect(imageMarkdown('Balance display after tare', 'balance display.png')).toBe(
            '![Balance display after tare](assets/balance%20display.png)'
        );
    });

    it('allows an empty caption and escapes brackets', () => {
        expect(imageMarkdown('', 'a.png')).toBe('![](assets/a.png)');
        expect(imageMarkdown('Step [2]\nzoomed', 'a.png')).toBe('![Step \\[2\\] zoomed](assets/a.png)');
    });
});

/** Text with `|` marking the caret, or `[[` … `]]` marking a selection. */
function at(marked: string): TextState {
    if (marked.includes('[[')) {
        const start = marked.indexOf('[[');
        const end = marked.indexOf(']]') - 2;
        return { text: marked.replace('[[', '').replace(']]', ''), start, end };
    }
    const caret = marked.indexOf('|');
    return { text: marked.replace('|', ''), start: caret, end: caret };
}

function apply(s: TextState, e: Edit): string {
    return s.text.slice(0, e.from) + e.insert + s.text.slice(e.to);
}

describe('link dialog', () => {
    it('starts from the selected text', () => {
        const s = at('Read the [[ safety data sheet ]] first.');
        expect(linkDialogStart(s)).toMatchObject({ text: 'safety data sheet', href: '', editing: false });
    });

    it('does not take a selection over several lines as the text', () => {
        expect(linkDialogStart(at('[[one\ntwo]]'))).toMatchObject({ text: '', editing: false });
    });

    it('edits the link the caret is in', () => {
        const s = at('See [the \\[SDS\\]](https://x.org/s|ds "Sheet") now.');
        expect(linkDialogStart(s)).toMatchObject({ text: 'the [SDS]', href: 'https://x.org/sds', editing: true });
    });

    it('reads an angle-bracket destination', () => {
        expect(linkDialogStart(at('[a](<assets/a b.pdf>|)'))).toMatchObject({ href: 'assets/a b.pdf', editing: true });
    });

    it('does not treat an image as a link, nor a caret just outside the link', () => {
        expect(linkDialogStart(at('![a](assets/|a.png)'))).toMatchObject({ editing: false });
        expect(linkDialogStart(at('|[a](https://x.org)'))).toMatchObject({ editing: false });
        expect(linkDialogStart(at('[a](https://x.org)|'))).toMatchObject({ editing: false });
    });

    it('replaces the selection with the link and puts the caret after it', () => {
        const s = at('Read the [[safety data sheet ]]first.');
        const e = linkDialogEdit(s, linkDialogStart(s), 'safety data sheet', 'https://x.org/sds');
        const out = apply(s, e);
        expect(out).toBe('Read the [safety data sheet](https://x.org/sds) first.');
        expect(e.selectStart).toBe(out.indexOf(' first'));
        expect(e.selectEnd).toBe(e.selectStart);
    });

    it('inserts at the caret when nothing is selected', () => {
        const s = at('Call |now.');
        expect(apply(s, linkDialogEdit(s, linkDialogStart(s), 'QA', 'mailto:qa@lab.example'))).toBe(
            'Call [QA](mailto:qa@lab.example)now.'
        );
    });

    it('changes nothing when an existing link is confirmed unchanged', () => {
        const s = at('See [the \\[SDS\\]](<https://x.org/s|ds> "Sheet") now.');
        const start = linkDialogStart(s);
        const e = linkDialogEdit(s, start, start.text, start.href);
        expect(apply(s, e)).toBe(s.text);
    });

    it('rewrites only the part of an existing link that changed, keeping its title', () => {
        const s = at('See [the SDS](https://x.org/o|ld "Sheet") now.');
        const start = linkDialogStart(s);
        expect(apply(s, linkDialogEdit(s, start, start.text, 'https://x.org/new'))).toBe(
            'See [the SDS](https://x.org/new "Sheet") now.'
        );
        expect(apply(s, linkDialogEdit(s, start, 'the [new] SDS', start.href))).toBe(
            'See [the \\[new\\] SDS](https://x.org/old "Sheet") now.'
        );
    });
});

describe('link to an attached file', () => {
    it('uses the file name without extension as the text', () => {
        const s = at('Wear gloves |.');
        expect(apply(s, fileLinkEdit(s, 'sds sodium (NaCl).pdf'))).toBe(
            'Wear gloves [sds sodium (NaCl)](assets/sds%20sodium%20%28NaCl%29.pdf).'
        );
    });

    it('links the selected text', () => {
        const s = at('See the [[data sheet]].');
        expect(apply(s, fileLinkEdit(s, 'sds.pdf'))).toBe('See the [data sheet](assets/sds.pdf).');
    });

    it('goes after a link the caret is in instead of breaking it', () => {
        const s = at('See [a](https://x|.org).');
        expect(apply(s, fileLinkEdit(s, 'b.pdf'))).toBe('See [a](https://x.org) [b](assets/b.pdf).');
    });
});

describe('image dialog', () => {
    it('starts empty away from an image', () => {
        expect(imageDialogStart(at('Text |here'))).toEqual({ caption: '', fileName: null, editing: false });
    });

    it('edits the image the caret is in', () => {
        expect(imageDialogStart(at('![Gel \\[lane 2\\]](assets/gel%20(1)|.png)'))).toEqual({
            caption: 'Gel [lane 2]',
            fileName: 'gel (1).png',
            editing: true
        });
    });

    it('inserts an image as its own block', () => {
        const s = at('Step one.|\nStep two.');
        const out = apply(s, imageDialogEdit(s, imageDialogStart(s), 'Balance display', 'balance.png'));
        expect(out).toBe('Step one.\n\n![Balance display](assets/balance.png)\n\nStep two.');
    });

    it('changes nothing when an existing image is confirmed unchanged', () => {
        const s = at('![Gel](<assets/gel 1|.png> "t")');
        const start = imageDialogStart(s);
        expect(apply(s, imageDialogEdit(s, start, start.caption, start.fileName!))).toBe(s.text);
    });

    it('adds a caption to an existing image', () => {
        const s = at('Before ![](assets/scan%20%281%29.png|) after');
        const start = imageDialogStart(s);
        expect(apply(s, imageDialogEdit(s, start, 'Scan of the plate', start.fileName!))).toBe(
            'Before ![Scan of the plate](assets/scan%20%281%29.png) after'
        );
    });

    it('swaps the file of an existing image', () => {
        const s = at('![Gel](assets/gel.png|)');
        const start = imageDialogStart(s);
        expect(apply(s, imageDialogEdit(s, start, 'Gel', 'gel 2.png'))).toBe('![Gel](assets/gel%202.png)');
    });
});

describe('address checks in the link dialog', () => {
    it('waits for an address', () => {
        expect(checkWebAddress('  ')).toEqual({ status: 'empty' });
        expect(checkEmailAddress('')).toEqual({ status: 'empty' });
    });

    it('accepts web addresses the server accepts', () => {
        expect(checkWebAddress('https://www.sigmaaldrich.com/sds/s7653')).toEqual({ status: 'ok' });
    });

    it('offers https:// for something that reads as a domain', () => {
        expect(checkWebAddress('www.example.com')).toEqual({ status: 'fix', fixed: 'https://www.example.com', kind: 'https' });
        expect(checkWebAddress('example.com')).toEqual({ status: 'fix', fixed: 'https://example.com', kind: 'https' });
    });

    it('offers an email link for an email address', () => {
        expect(checkWebAddress('qa@lab.example')).toEqual({ status: 'fix', fixed: 'qa@lab.example', kind: 'email' });
    });

    it('blocks what the server blocks', () => {
        expect(checkWebAddress('intranet/page')).toEqual({ status: 'blocked', code: 'disallowed_url' });
        expect(checkWebAddress('//host/x')).toEqual({ status: 'blocked', code: 'disallowed_url' });
        expect(checkWebAddress('javascript:alert(1)')).toEqual({ status: 'blocked', code: 'disallowed_scheme' });
        expect(checkWebAddress('http://[::1')).toEqual({ status: 'blocked', code: 'invalid_url' });
    });

    it('checks email addresses', () => {
        expect(checkEmailAddress('qa@lab.example')).toEqual({ status: 'ok' });
        expect(checkEmailAddress('mailto:qa@lab.example')).toEqual({ status: 'ok' });
        expect(checkEmailAddress('qa lab')).toEqual({ status: 'blocked', code: 'not_email' });
    });
});

describe('link kinds', () => {
    it('reads the kind from an address', () => {
        expect(linkKind('mailto:qa@lab.example')).toBe('email');
        expect(linkKind('Assets/a.pdf')).toBe('file');
        expect(linkKind('https://x.org')).toBe('web');
        expect(linkKind('')).toBe('web');
    });

    it('builds the address for a kind', () => {
        expect(linkHref('email', ' qa@lab.example ')).toBe('mailto:qa@lab.example');
        expect(linkHref('email', 'mailto:qa@lab.example')).toBe('mailto:qa@lab.example');
        expect(linkHref('file', 'a b.pdf')).toBe('assets/a%20b.pdf');
        expect(linkHref('web', ' https://x.org ')).toBe('https://x.org');
    });

    it('shows the address of a kind in its field', () => {
        expect(linkFieldValue('mailto:qa@lab.example')).toBe('qa@lab.example');
        expect(linkFieldValue('https://x.org')).toBe('https://x.org');
    });
});
