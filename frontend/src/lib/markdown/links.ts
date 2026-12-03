/*
 * Link targets in SOP Markdown, as the server's policy sees them.
 *
 * checkLinkTarget mirrors checkDestination in backend/internal/markdown/validate.go,
 * including the parts of Go's url.Parse that decide between invalid_url and the
 * other codes. The server stays the authority: this mirror only brings its answer
 * forward. backend/internal/markdown/testdata/policy_cases.json keeps both sides in
 * step (validate_test.go and checks.test.ts read it).
 */

/** The PolicyError codes a link or image address can produce on the server. */
export type LinkPolicyCode = 'disallowed_url' | 'disallowed_scheme' | 'invalid_url' | 'url_too_long';

export type LinkTargetCheck =
    | { status: 'ok' }
    /** Blocked as written, but adding a scheme makes it valid (`fixed`). */
    | { status: 'fixable'; code: LinkPolicyCode; fixed: string }
    /** `detail` is the scheme for disallowed_scheme, otherwise empty. */
    | { status: 'blocked'; code: LinkPolicyCode; detail: string };

const MAX_MAILTO_LENGTH = 4096;

/** Whether the server accepts `url` as a link, image or reference-definition target. */
export function checkLinkTarget(url: string): LinkTargetCheck {
    const d = url.trim();
    if (d === '' || d.startsWith('#')) return OK;

    const lower = d.toLowerCase();
    if (lower.startsWith('assets/')) return OK;
    if (lower.startsWith('mailto:')) {
        return d.length > MAX_MAILTO_LENGTH ? blocked('url_too_long') : OK;
    }
    if (d.startsWith('//')) return blocked('disallowed_url');

    const parsed = parseLikeGo(d);
    if (parsed === null) return blocked('invalid_url');
    if (parsed.scheme === '') {
        const fixed = missingSchemeFix(d);
        return fixed ? { status: 'fixable', code: 'disallowed_url', fixed } : blocked('disallowed_url');
    }
    if (parsed.scheme === 'http' || parsed.scheme === 'https') {
        return parsed.host === '' ? blocked('disallowed_url') : OK;
    }
    return blocked('disallowed_scheme', parsed.scheme);
}

const OK: LinkTargetCheck = { status: 'ok' };

function blocked(code: LinkPolicyCode, detail = ''): LinkTargetCheck {
    return { status: 'blocked', code, detail };
}

const emailPattern = /^[^\s@/:<>()[\]]+@[^\s@/:<>()[\]]+\.[a-z]{2,}$/i;
// A first path segment that reads as a host name: "www.…", or "name.tld" followed by a path.
const hostPattern = /^(?:www\.[^\s/?#]+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?=[/?#]))/i;

function missingSchemeFix(d: string): string | null {
    if (emailPattern.test(d)) return `mailto:${d}`;
    if (hostPattern.test(d)) return `https://${d}`;
    return null;
}

/*
 * The subset of Go's net/url.Parse that matters for checkDestination: the
 * lower-cased scheme and the host, or null where url.Parse returns an error.
 */
function parseLikeGo(raw: string): { scheme: string; host: string } | null {
    // url.Parse rejects ASCII control characters anywhere.
    if (/[\x00-\x1f\x7f]/.test(raw)) return null;

    const hash = raw.indexOf('#');
    const withoutFragment = hash < 0 ? raw : raw.slice(0, hash);
    if (hash >= 0 && !validEscapes(raw.slice(hash + 1))) return null;

    // getScheme
    let scheme = '';
    let rest = withoutFragment;
    for (let i = 0; i < withoutFragment.length; i++) {
        const c = withoutFragment[i];
        if (/[a-zA-Z]/.test(c)) continue;
        if (/[0-9+.-]/.test(c)) {
            if (i === 0) break;
            continue;
        }
        if (c === ':') {
            if (i === 0) return null; // "missing protocol scheme"
            scheme = withoutFragment.slice(0, i).toLowerCase();
            rest = withoutFragment.slice(i + 1);
        }
        break;
    }

    // The raw query is kept as written; url.Parse does not check it.
    const question = rest.indexOf('?');
    if (question >= 0) rest = rest.slice(0, question);

    if (!rest.startsWith('/')) {
        if (scheme !== '') return { scheme, host: '' }; // opaque, not checked further
        const slash = rest.indexOf('/');
        const firstSegment = slash < 0 ? rest : rest.slice(0, slash);
        if (firstSegment.includes(':')) return null; // "first path segment in URL cannot contain colon"
    }

    let host = '';
    if ((scheme !== '' || !rest.startsWith('///')) && rest.startsWith('//')) {
        const afterSlashes = rest.slice(2);
        const slash = afterSlashes.indexOf('/');
        const authority = slash < 0 ? afterSlashes : afterSlashes.slice(0, slash);
        rest = slash < 0 ? '' : afterSlashes.slice(slash);
        const at = authority.lastIndexOf('@');
        if (at >= 0 && !validUserinfo(authority.slice(0, at))) return null;
        const parsedHost = parseHost(at >= 0 ? authority.slice(at + 1) : authority);
        if (parsedHost === null) return null;
        host = parsedHost;
    }

    if (!validEscapes(rest)) return null;
    return { scheme, host };
}

function validEscapes(s: string, hostMode = false): boolean {
    for (let i = 0; i < s.length; i++) {
        if (s[i] !== '%') continue;
        const pair = s.slice(i + 1, i + 3);
        if (!/^[0-9a-fA-F]{2}$/.test(pair)) return false;
        // In a host, only %-encoded non-ASCII bytes (and %25 for zones) are accepted.
        if (hostMode && parseInt(pair[0], 16) < 8 && pair !== '25') return false;
        i += 2;
    }
    return true;
}

function validUserinfo(s: string): boolean {
    return /^[A-Za-z0-9\-._:~!$&'()*+,;=%@]*$/.test(s) && validEscapes(s);
}

function validOptionalPort(port: string): boolean {
    return port === '' || /^:[0-9]*$/.test(port);
}

// Characters below 0x80 that may appear in a host without escaping.
const hostCharacter = /^[A-Za-z0-9\-._~!$&'()*+,;=:[\]<>"%]$/;

function parseHost(host: string): string | null {
    if (host.startsWith('[')) {
        const close = host.indexOf(']');
        if (close < 0) return null; // "missing ']' in host"
        if (!validOptionalPort(host.slice(close + 1))) return null;
    } else {
        const colon = host.lastIndexOf(':');
        if (colon >= 0 && !validOptionalPort(host.slice(colon))) return null;
    }
    for (const c of host) {
        if (c.charCodeAt(0) < 0x80 && !hostCharacter.test(c)) return null;
    }
    if (!validEscapes(host, true)) return null;
    return host;
}
