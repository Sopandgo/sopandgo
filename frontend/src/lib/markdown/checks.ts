import { Lexer, type Token, type Tokens } from 'marked';
import type { SOPAsset } from '#lib/sdk/types.js';
import type { Edit } from './edits';
import { checkLinkTarget } from './links';
import { parseTable, splitRow } from './tables';

/*
 * Draft checks: problems in a draft's Markdown, by line, before Publish.
 *
 * Blocking checks bring the server's rules forward (markdown.Validate in
 * backend/internal/markdown and the asset-reference check in backend/internal/sop).
 * They are advisory: the server still validates every draft, and a problem missed
 * here only means the server's error appears on Publish. Policy codes match the
 * server's PolicyError.Code, and backend/internal/markdown/testdata/policy_cases.json
 * keeps both sides in step.
 */

export type CheckLevel = 'block' | 'warn';

export type CheckCode =
    // Blocking: the server rejects the draft.
    | 'content_too_large'
    | 'raw_html'
    | 'disallowed_url'
    | 'disallowed_scheme'
    | 'invalid_url'
    | 'url_too_long'
    | 'asset_missing'
    // Warnings: the draft publishes, but probably not as intended.
    | 'pdf_as_image'
    | 'image_no_caption'
    | 'table_ragged'
    | 'outline_hint_left'
    | 'title_repeated';

/** What a Fix button does, so the button can be labelled. */
export type CheckFixKind = 'line_break' | 'add_https' | 'email_link' | 'pdf_link' | 'remove_heading' | 'add_caption';

/**
 * Replace text[from, to) with `insert`. Offsets are in the text passed to checkDraft.
 * `add_caption` is done in the image dialog instead: from..to is the image, and
 * `insert` is the same text, so applying it as text changes nothing.
 */
export interface CheckFix {
    kind: CheckFixKind;
    from: number;
    to: number;
    insert: string;
}

export interface Check {
    level: CheckLevel;
    code: CheckCode;
    /** 1-based line in the draft. */
    line: number;
    /** Values for the check's message, e.g. the address or file name. */
    params: Record<string, string | number>;
    fix?: CheckFix;
}

export interface CheckDraftOptions {
    /** The SOP's uploaded files. */
    assets?: SOPAsset[] | null;
    /** The SOP title, which the page already shows above the text. */
    sopTitle?: string;
    /** Hint quotes from the starter outline that should be replaced before Publish. */
    outlineHints?: string[];
}

/** Same limit as MaxMarkdownBytes on the server. */
export const MAX_DRAFT_BYTES = 10 * 1024 * 1024;

const MAX_PARAM_LENGTH = 60;

/** Every problem found in `text`, blocking ones first, each group in line order. */
export function checkDraft(text: string, options: CheckDraftOptions = {}): Check[] {
    if (new TextEncoder().encode(text).length > MAX_DRAFT_BYTES) {
        return [{ level: 'block', code: 'content_too_large', line: 1, params: {} }];
    }

    const draft = new Draft(text);
    const checks: Check[] = [];
    new TokenWalk(draft, checks, options.sopTitle ?? '').run();
    checks.push(...assetReferenceChecks(draft, options.assets ?? []));
    checks.push(...outlineHintChecks(draft, options.outlineHints ?? []));

    return checks
        .map((check, index) => ({ check, index }))
        .sort((a, b) => levelRank(a.check) - levelRank(b.check) || a.check.line - b.check.line || a.index - b.index)
        .map(({ check }) => check);
}

/**
 * A fix's offsets refer to the text that was checked. When the text has changed
 * since, this finds the same check (code, line and fix kind) in a fresh run.
 */
export function matchingFix(check: Check, fresh: readonly Check[]): CheckFix | undefined {
    return fresh.find((c) => c.code === check.code && c.line === check.line && c.fix?.kind === check.fix?.kind)?.fix;
}

/**
 * What a Fix button does: apply the edit with the caret after the inserted text,
 * or, for `add_caption`, open the image dialog with the cursor inside the image
 * (just after `![`), so it edits that image.
 */
export function fixAction(fix: CheckFix): { kind: 'edit'; edit: Edit } | { kind: 'caption'; at: number } {
    if (fix.kind === 'add_caption') return { kind: 'caption', at: fix.from + 2 };
    const caret = fix.from + fix.insert.length;
    return { kind: 'edit', edit: { from: fix.from, to: fix.to, insert: fix.insert, selectStart: caret, selectEnd: caret } };
}

/** Offset of the first character of a 1-based line, for moving the cursor there. */
export function lineStartOffset(text: string, line: number): number {
    let offset = 0;
    for (let current = 1; current < line; current++) {
        const next = text.indexOf('\n', offset);
        if (next < 0) return text.length;
        offset = next + 1;
    }
    return offset;
}

function levelRank(check: Check): number {
    return check.level === 'block' ? 0 : 1;
}

/*
 * The draft as written, and as marked lexes it. marked turns CRLF and CR into LF
 * first; `toOriginal` maps offsets in that text back to the draft.
 */
class Draft {
    readonly source: string;
    private readonly lineStarts: number[] = [0];
    private readonly crlfAt: number[] = [];

    constructor(readonly text: string) {
        this.source = text.replace(/\r\n|\r/g, '\n');
        for (let i = 0; i < text.length; i++) {
            if (text[i] === '\n') this.lineStarts.push(i + 1);
            else if (text[i] === '\r' && text[i + 1] === '\n') this.crlfAt.push(i - this.crlfAt.length);
        }
    }

    /** Draft offset of an offset in `source`. */
    toOriginal(offset: number): number {
        let shift = 0;
        while (shift < this.crlfAt.length && this.crlfAt[shift] < offset) shift++;
        return offset + shift;
    }

    /** 1-based line of a draft offset. */
    lineOf(offset: number): number {
        let low = 0;
        let high = this.lineStarts.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (this.lineStarts[mid] <= offset) low = mid;
            else high = mid - 1;
        }
        return low + 1;
    }

    sourceLine(offset: number): number {
        return this.lineOf(this.toOriginal(offset));
    }

    /** A fix given in `source` offsets, in draft offsets. */
    fix(kind: CheckFixKind, from: number, to: number, insert: string): CheckFix {
        return { kind, from: this.toOriginal(from), to: this.toOriginal(to), insert };
    }
}

/** A table cell: the only token-like value marked gives without `raw`. */
interface Cell {
    text: string;
    tokens: Token[];
}

type Node = Token | Cell;

/*
 * Walks marked's tokens in document order. marked gives no positions, so each
 * token is found by searching for its raw text from where the previous one was
 * found. Top-level tokens' raw texts add up to the source exactly; nested ones are
 * found within them.
 */
class TokenWalk {
    private cursor = 0;
    private firstHeadingSeen = false;

    constructor(
        private readonly draft: Draft,
        private readonly checks: Check[],
        private readonly sopTitle: string,
    ) {}

    run(): void {
        const tokens = Lexer.lex(this.draft.source, { gfm: true });
        let offset = 0;
        for (const token of tokens) {
            this.cursor = offset;
            this.visit(token, offset, []);
            offset += token.raw.length;
        }
    }

    private locate(node: Node): number {
        const needle = firstLine(rawOf(node));
        if (needle === '') return this.cursor;
        const found = this.draft.source.indexOf(needle, this.cursor);
        return found < 0 ? this.cursor : found;
    }

    private visit(node: Node, knownAt: number | null, parents: string[]): void {
        const at = knownAt ?? this.locate(node);
        this.cursor = at;
        if ('type' in node) this.inspect(node, at, parents);

        const childParents = 'type' in node ? [...parents, node.type] : parents;
        for (const child of children(node)) this.visit(child, null, childParents);

        const raw = rawOf(node);
        const end = this.draft.source.startsWith(raw, at) ? at + raw.length : at + firstLine(raw).length;
        this.cursor = Math.max(this.cursor, end);
    }

    private add(check: Omit<Check, 'line'>, at: number): void {
        this.checks.push({ ...check, line: this.draft.sourceLine(at) });
    }

    private inspect(token: Token, at: number, parents: string[]): void {
        switch (token.type) {
            case 'html':
                this.rawHtml(token.raw, at, parents);
                break;
            case 'link':
                this.link(token as Tokens.Link & { autolink?: boolean }, at);
                break;
            case 'image':
                this.image(token as Tokens.Image, at);
                break;
            case 'def':
                this.target(token.href, at);
                break;
            case 'heading':
                this.heading(token, at, parents);
                break;
            case 'table':
                this.table(token.raw, at);
                break;
        }
    }

    private rawHtml(raw: string, at: number, parents: string[]): void {
        const html = truncate(firstLine(raw).trim());
        const isLineBreak = /^<br\s*\/?>$/i.test(raw.trim());
        // Only offered where a blank line keeps the text in the same place.
        const fixable = isLineBreak && parents.length === 1 && parents[0] === 'paragraph';
        this.add(
            {
                level: 'block',
                code: 'raw_html',
                params: { html, kind: isLineBreak ? 'line_break' : 'tag' },
                fix: fixable ? this.lineBreakFix(at, raw.length) : undefined,
            },
            at,
        );
    }

    /** `a <br> b` → `a\n\nb`; a `<br>` that ends the paragraph is removed. */
    private lineBreakFix(at: number, length: number): CheckFix {
        const source = this.draft.source;
        let from = at;
        while (from > 0 && (source[from - 1] === ' ' || source[from - 1] === '\t')) from--;
        let to = at + length;
        while (source[to] === ' ' || source[to] === '\t') to++;
        if (to >= source.length || source[to] === '\n') {
            const lineEnd = to;
            let next = lineEnd + 1;
            while (source[next] === ' ' || source[next] === '\t') next++;
            const paragraphEnds = lineEnd >= source.length || next >= source.length || source[next] === '\n';
            if (paragraphEnds) return this.draft.fix('line_break', from, lineEnd, '');
            return this.draft.fix('line_break', from, lineEnd + 1, '\n\n');
        }
        return this.draft.fix('line_break', from, to, '\n\n');
    }

    private link(token: Tokens.Link & { autolink?: boolean }, at: number): void {
        // goldmark sees a bare or <…> email address without mailto:, which the server rejects.
        if (token.autolink && /^mailto:/i.test(token.href) && !/^<?mailto:/i.test(token.raw)) {
            this.add(
                {
                    level: 'block',
                    code: 'disallowed_url',
                    params: { url: truncate(token.text), kind: 'email' },
                    fix: this.draft.fix('email_link', at, at + token.raw.length, `[${token.text}](mailto:${token.text})`),
                },
                at,
            );
            return;
        }
        this.target(token.href, at, token.raw);
    }

    /** A link, image or reference-definition address. `raw` locates it for a fix. */
    private target(href: string, at: number, raw?: string): void {
        const result = checkLinkTarget(href);
        if (result.status === 'ok') return;
        let fix: CheckFix | undefined;
        if (result.status === 'fixable' && raw) {
            const hrefAt = raw.indexOf(href, raw.indexOf(']('));
            if (raw.indexOf('](') >= 0 && hrefAt >= 0) {
                const kind = result.fixed.startsWith('mailto:') ? 'email_link' : 'add_https';
                fix = this.draft.fix(kind, at + hrefAt, at + hrefAt + href.length, result.fixed);
            }
        }
        const params: Record<string, string> = { url: truncate(href.trim()) };
        if (result.status === 'blocked' && result.detail) params.scheme = result.detail;
        this.add({ level: 'block', code: result.code, params, fix }, at);
    }

    private image(token: Tokens.Image, at: number): void {
        const before = this.checks.length;
        this.target(token.href, at, token.raw);
        if (this.checks.length > before) return;

        if (/^assets\//i.test(token.href) && /\.pdf$/i.test(token.href.replace(/[?#].*$/, ''))) {
            const name = assetName(token.href);
            const fix =
                token.text.trim() !== ''
                    ? this.draft.fix('pdf_link', at, at + 1, '')
                    : token.raw.startsWith('![]')
                      ? this.draft.fix('pdf_link', at, at + 3, `[${name.replace(/[[\]\\]/g, '\\$&')}]`)
                      : undefined;
            this.add({ level: 'warn', code: 'pdf_as_image', params: { name }, fix }, at);
            return;
        }
        if (token.text.trim() === '') {
            const fix = /^assets\//i.test(token.href)
                ? this.draft.fix('add_caption', at, at + token.raw.length, token.raw)
                : undefined;
            this.add({ level: 'warn', code: 'image_no_caption', params: { url: truncate(token.href) }, fix }, at);
        }
    }

    private heading(token: Token & { tokens?: Token[] }, at: number, parents: string[]): void {
        if (this.firstHeadingSeen) return;
        this.firstHeadingSeen = true;
        const title = comparable(this.sopTitle);
        if (title === '' || comparable(plainText(token)) !== title) return;

        let fix: CheckFix | undefined;
        if (parents.length === 0) {
            let to = at + token.raw.length;
            while (this.draft.source[to] === '\n') to++;
            fix = this.draft.fix('remove_heading', at, to, '');
        }
        this.add({ level: 'warn', code: 'title_repeated', params: { title: truncate(this.sopTitle.trim()) }, fix }, at);
    }

    private table(raw: string, at: number): void {
        const table = parseTable(raw.replace(/\n+$/, ''));
        // tables.ts reads this table differently from marked: leave it to the preview.
        if (!table) return;
        const header = table.header.length;
        // The model pads short rows, so each row is counted as written.
        const lines = raw.split('\n');
        // Line 1 is the delimiter row; data rows follow until the table ends.
        for (let i = 2; i < lines.length; i++) {
            if (lines[i].trim() === '') continue;
            const cells = splitRow(lines[i]).length;
            if (cells === header) continue;
            this.add(
                {
                    level: 'warn',
                    code: 'table_ragged',
                    params: { header, row: cells, kind: cells > header ? 'extra' : 'missing' },
                },
                lineOffset(this.draft.source, at, i),
            );
        }
    }
}

/** A node's source text as marked wrote it (cells only have their text). */
function rawOf(node: Node): string {
    return 'raw' in node && typeof node.raw === 'string' ? node.raw : 'text' in node ? String(node.text) : '';
}

function children(node: Node): Node[] {
    const token = node as Token & {
        tokens?: Token[];
        items?: Token[];
        header?: Cell[];
        rows?: Cell[][];
    };
    if (token.type === 'list') return token.items ?? [];
    if (token.type === 'table') return [...(token.header ?? []), ...(token.rows ?? []).flat()];
    return token.tokens ?? [];
}

/** Offset of the `index`-th line after `at` in `source`. */
function lineOffset(source: string, at: number, index: number): number {
    let offset = at;
    for (let i = 0; i < index; i++) {
        const next = source.indexOf('\n', offset);
        if (next < 0) break;
        offset = next + 1;
    }
    return offset;
}

// The server's asset check: backend/internal/sop/validate.go (assetRefRegex),
// over the whole text, including code.
const assetReference = /\((assets\/[^)]+)\)/g;

function assetReferenceChecks(draft: Draft, assets: SOPAsset[]): Check[] {
    const names = new Set(assets.map((a) => a.file_name));
    const checks: Check[] = [];
    for (const match of draft.text.matchAll(assetReference)) {
        const ref = match[1];
        const decoded = queryUnescape(ref);
        const name = (decoded ?? ref).slice('assets/'.length);
        if (decoded !== null) {
            // The server cleans the path first; leave unusual paths to it.
            if (name.split('/').some((part) => part === '' || part === '.' || part === '..')) continue;
            if (names.has(name)) continue;
        }
        checks.push({
            level: 'block',
            code: 'asset_missing',
            line: draft.lineOf(match.index + 1),
            params: { name: truncate(name) },
        });
    }
    return checks;
}

/** Go's url.QueryUnescape: `+` is a space; a bad `%` escape is an error (null). */
function queryUnescape(s: string): string | null {
    const bytes: number[] = [];
    const encoder = new TextEncoder();
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (c === '%') {
            const pair = s.slice(i + 1, i + 3);
            if (!/^[0-9a-fA-F]{2}$/.test(pair)) return null;
            bytes.push(parseInt(pair, 16));
            i += 2;
        } else if (c === '+') {
            bytes.push(0x20);
        } else {
            const code = s.codePointAt(i)!;
            const char = String.fromCodePoint(code);
            bytes.push(...encoder.encode(char));
            i += char.length - 1;
        }
    }
    return new TextDecoder().decode(new Uint8Array(bytes));
}

function outlineHintChecks(draft: Draft, hints: string[]): Check[] {
    const checks: Check[] = [];
    for (const hint of hints) {
        const needle = hint.trim();
        if (needle === '') continue;
        const at = draft.text.indexOf(needle);
        if (at < 0) continue;
        checks.push({
            level: 'warn',
            code: 'outline_hint_left',
            line: draft.lineOf(at),
            params: { hint: truncate(needle) },
        });
    }
    return checks;
}

function assetName(href: string): string {
    const name = href.slice('assets/'.length).replace(/[?#].*$/, '');
    try {
        return decodeURIComponent(name);
    } catch {
        return name;
    }
}

function plainText(token: Token & { tokens?: Token[] }): string {
    if (token.tokens && token.tokens.length > 0) return token.tokens.map(plainText).join('');
    return 'text' in token && typeof token.text === 'string' ? token.text : '';
}

function comparable(s: string): string {
    return s.normalize('NFC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

function firstLine(s: string): string {
    const newline = s.indexOf('\n');
    return newline < 0 ? s : s.slice(0, newline);
}

function truncate(s: string): string {
    return s.length > MAX_PARAM_LENGTH ? `${s.slice(0, MAX_PARAM_LENGTH - 1)}…` : s;
}
