import { describe, expect, it } from 'vitest';
import { checkLinkTarget } from './links';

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
