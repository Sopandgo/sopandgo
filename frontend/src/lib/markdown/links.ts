/*
 * Links and images in SOP Markdown: the server's address policy, and the text
 * the link and image dialogs write.
 *
 * checkLinkTarget mirrors checkDestination in backend/internal/markdown/validate.go,
 * including the parts of Go's url.Parse that decide between invalid_url and the
 * other codes. The server stays the authority: this mirror only brings its answer
 * forward. backend/internal/markdown/testdata/policy_cases.json keeps both sides in
 * step (validate_test.go, checks.test.ts and links.test.ts read it).
 *
 * The dialog helpers follow the editor's rules (edits.ts): they replace only the
 * link or image they touch, and confirming a dialog without changes changes nothing.
 */

import { insertBlock, type Edit, type TextState } from './edits';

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

// ---------------------------------------------------------------------------
// Writing links and images

/**
 * The href for an uploaded file: `assets/` and the exact stored name,
 * percent-encoded. The server decodes it with url.QueryUnescape and matches it
 * case-sensitively. Parentheses are encoded too, because its reference check
 * ends at the first `)`.
 */
export function assetHref(fileName: string): string {
    return `assets/${encodeURIComponent(fileName).replace(/\(/g, '%28').replace(/\)/g, '%29')}`;
}

/** Link or alt text on one line, with the characters that would end it escaped. */
function escapeLabel(text: string): string {
    return text
        .replace(/\s*\r?\n\s*/g, ' ')
        .replace(/[\\[\]]/g, '\\$&');
}

const destinationEscapes: Record<string, string> = { '(': '%28', ')': '%29', '<': '%3C', '>': '%3E' };

/** A destination that stays one destination: no spaces, parentheses or angle brackets. */
function safeDestination(href: string): string {
    return href.trim().replace(/[\s()<>]/g, (c) => destinationEscapes[c] ?? encodeURIComponent(c));
}

/** Link text as written; without text, the address (without `mailto:`) is shown. */
function linkLabel(text: string, href: string): string {
    return escapeLabel(text.trim() === '' ? href.trim().replace(/^mailto:/i, '') : text.trim());
}

/** `[text](href)`. Without text, the address (without `mailto:`) is shown. */
export function linkMarkdown(text: string, href: string): string {
    return `[${linkLabel(text, href)}](${safeDestination(href)})`;
}

/** `![caption](assets/…)`. The caption becomes the alt text and the figure caption. */
export function imageMarkdown(caption: string, fileName: string): string {
    return `![${escapeLabel(caption.trim())}](${assetHref(fileName)})`;
}

// ---------------------------------------------------------------------------
// Links and images at the cursor

/** An inline link or image in the text, with the offsets of its parts. */
interface InlineRef {
    from: number;
    to: number;
    image: boolean;
    /** Text or alt text as written, with its escapes. */
    labelRaw: string;
    /** Spaces between `(` and the destination. */
    lead: string;
    /** The destination as written, with `<…>` if it has them. */
    destinationRaw: string;
    /** The destination without `<…>`. */
    destination: string;
    /** An optional title and spaces before `)`, kept as they are. */
    rest: string;
}

// [label](destination "title"), optionally with a leading `!`. The label may hold
// escapes but no brackets; the destination is <…> or has balanced parentheses.
const inlineRefPattern =
    /(!?)\[((?:\\.|[^\\[\]\n])*)\]\(([ \t]*)(<[^<>\n]*>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))*)((?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^()\n]*\)))?[ \t]*)\)/g;

/** The link or image that holds the caret or the whole selection, on one line. */
function refAt(s: TextState): InlineRef | null {
    const from = Math.min(s.start, s.end);
    const to = Math.max(s.start, s.end);
    const lineStart = s.text.lastIndexOf('\n', from - 1) + 1;
    const newline = s.text.indexOf('\n', from);
    const lineEnd = newline < 0 ? s.text.length : newline;
    if (to > lineEnd) return null;

    const line = s.text.slice(lineStart, lineEnd);
    for (const match of line.matchAll(inlineRefPattern)) {
        // An escaped `\[` or `\!` is text, not markup.
        if (match.index > 0 && line[match.index - 1] === '\\') continue;
        const start = lineStart + match.index;
        const end = start + match[0].length;
        if (start <= from && to <= end && from < end && to > start) {
            const destinationRaw = match[4];
            return {
                from: start,
                to: end,
                image: match[1] === '!',
                labelRaw: match[2],
                lead: match[3],
                destinationRaw,
                destination: destinationRaw.startsWith('<') ? destinationRaw.slice(1, -1) : destinationRaw,
                rest: match[5]
            };
        }
    }
    return null;
}

function unescapeLabel(raw: string): string {
    return raw.replace(/\\([!-/:-@[-`{-~])/g, '$1');
}

/** The trimmed selection when it is on one line, as the text of a new link. */
function selectedText(s: TextState): { from: number; to: number } {
    let from = Math.min(s.start, s.end);
    let to = Math.max(s.start, s.end);
    if (s.text.slice(from, to).includes('\n')) from = to;
    while (from < to && /\s/.test(s.text[from])) from++;
    while (to > from && /\s/.test(s.text[to - 1])) to--;
    return { from, to };
}

/** Moves a caret that sits inside a link or image to its end, so an insert doesn't break it. */
function outsideRef(s: TextState): TextState {
    const ref = refAt(s);
    return ref ? { text: s.text, start: ref.to, end: ref.to } : s;
}

function replaceWith(from: number, to: number, insert: string): Edit {
    const caret = from + insert.length;
    return { from, to, insert, selectStart: caret, selectEnd: caret };
}

/** What the link dialog opens with. */
export interface LinkDialogStart {
    text: string;
    href: string;
    /** The caret is in an existing link, which Insert rewrites. */
    editing: boolean;
}

/** The link the caret is in, or the selected text for a new link. */
export function linkDialogStart(s: TextState): LinkDialogStart {
    const ref = refAt(s);
    if (ref && !ref.image) {
        return { text: unescapeLabel(ref.labelRaw), href: ref.destination, editing: true };
    }
    const { from, to } = selectedText(s);
    return { text: s.text.slice(from, to), href: '', editing: false };
}

/**
 * Writes the link dialog's result: a new link in place of the selection, or the
 * changed parts of the link it was opened on. The caret ends after the link.
 */
export function linkDialogEdit(s: TextState, start: LinkDialogStart, text: string, href: string): Edit {
    const ref = start.editing ? refAt(s) : null;
    if (ref && !ref.image) {
        const label = text === start.text ? ref.labelRaw : linkLabel(text, href);
        const destination = href === start.href ? ref.destinationRaw : safeDestination(href);
        return replaceWith(ref.from, ref.to, `[${label}](${ref.lead}${destination}${ref.rest})`);
    }
    const target = outsideRef(s);
    const { from, to } = target === s ? selectedText(s) : { from: target.start, to: target.start };
    return replaceWith(from, to, linkMarkdown(text, href));
}

/**
 * A link to an uploaded file (a PDF) at the cursor: the selected text, or the
 * file name without its extension, becomes the link text.
 */
export function fileLinkEdit(s: TextState, fileName: string): Edit {
    const ref = refAt(s);
    const href = assetHref(fileName);
    const name = fileName.replace(/\.[^.]+$/, '') || fileName;
    if (ref) return replaceWith(ref.to, ref.to, ` ${linkMarkdown(name, href)}`);
    const { from, to } = selectedText(s);
    return replaceWith(from, to, linkMarkdown(from < to ? s.text.slice(from, to) : name, href));
}

/** What the image dialog opens with. */
export interface ImageDialogStart {
    caption: string;
    /** The uploaded file the image shows, or null for a new image. */
    fileName: string | null;
    /** The caret is in an existing image of an uploaded file, which Insert rewrites. */
    editing: boolean;
}

function assetRef(s: TextState): { ref: InlineRef; fileName: string } | null {
    const ref = refAt(s);
    if (!ref || !ref.image || !/^assets\//i.test(ref.destination)) return null;
    const encoded = ref.destination.slice('assets/'.length);
    let fileName: string;
    try {
        fileName = decodeURIComponent(encoded);
    } catch {
        fileName = encoded;
    }
    return { ref, fileName };
}

/** The uploaded image the caret is in, or an empty start for a new image. */
export function imageDialogStart(s: TextState): ImageDialogStart {
    const found = assetRef(s);
    if (!found) return { caption: '', fileName: null, editing: false };
    return { caption: unescapeLabel(found.ref.labelRaw), fileName: found.fileName, editing: true };
}

/**
 * Writes the image dialog's result: a new image as its own block, or the
 * changed parts of the image it was opened on.
 */
export function imageDialogEdit(s: TextState, start: ImageDialogStart, caption: string, fileName: string): Edit {
    const found = start.editing ? assetRef(s) : null;
    if (found) {
        const { ref } = found;
        const label = caption === start.caption ? ref.labelRaw : escapeLabel(caption.trim());
        const destination = fileName === start.fileName ? ref.destinationRaw : assetHref(fileName);
        return replaceWith(ref.from, ref.to, `![${label}](${ref.lead}${destination}${ref.rest})`);
    }
    return insertBlock(outsideRef(s), imageMarkdown(caption, fileName));
}

// ---------------------------------------------------------------------------
// The link dialog's address field

/** What a link points at, as the dialog's "Link to" choice. */
export type LinkKind = 'web' | 'email' | 'file';

export type AddressCheck =
    | { status: 'empty' }
    | { status: 'ok' }
    /** `kind: 'https'`: `fixed` is the address with https:// in front. `kind: 'email'`: it is an email address. */
    | { status: 'fix'; fixed: string; kind: 'https' | 'email' }
    | { status: 'blocked'; code: LinkPolicyCode | 'not_email' };

const schemePattern = /^[a-z][a-z0-9+.-]*:/i;
// Reads as a domain: "example.com", "lab.example.org:8080/path".
const domainPattern = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i;

/**
 * A web address typed into the link dialog, checked as the server will check
 * it. Because the person chose "Web page", anything that reads as a domain is
 * offered https://, not only the cases checkLinkTarget can be sure of.
 */
export function checkWebAddress(value: string): AddressCheck {
    const v = value.trim();
    if (v === '') return { status: 'empty' };
    const result = checkLinkTarget(v);
    if (result.status === 'ok') return { status: 'ok' };
    if (result.status === 'fixable') {
        return result.fixed.startsWith('mailto:')
            ? { status: 'fix', fixed: v, kind: 'email' }
            : { status: 'fix', fixed: result.fixed, kind: 'https' };
    }
    if (result.code === 'disallowed_url' && !schemePattern.test(v) && domainPattern.test(v)) {
        return { status: 'fix', fixed: `https://${v}`, kind: 'https' };
    }
    return { status: 'blocked', code: result.code };
}

const emailAddressPattern = /^[^\s@<>()[\]]+@[^\s@<>()[\]]+$/;

/** An email address typed into the link dialog (with or without `mailto:`). */
export function checkEmailAddress(value: string): AddressCheck {
    const v = value.trim().replace(/^mailto:/i, '');
    if (v === '') return { status: 'empty' };
    if (`mailto:${v}`.length > MAX_MAILTO_LENGTH) return { status: 'blocked', code: 'url_too_long' };
    return emailAddressPattern.test(v) ? { status: 'ok' } : { status: 'blocked', code: 'not_email' };
}

/** The "Link to" choice for an existing address. */
export function linkKind(href: string): LinkKind {
    if (/^mailto:/i.test(href.trim())) return 'email';
    if (/^assets\//i.test(href.trim())) return 'file';
    return 'web';
}

/** The address to write for a kind and its field (an address, or a file name for `file`). */
export function linkHref(kind: LinkKind, value: string): string {
    const v = value.trim();
    if (kind === 'email') return /^mailto:/i.test(v) ? v : `mailto:${v}`;
    if (kind === 'file') return assetHref(value);
    return v;
}

/** What the address field shows for an existing web or email address. */
export function linkFieldValue(href: string): string {
    return href.trim().replace(/^mailto:/i, '');
}
