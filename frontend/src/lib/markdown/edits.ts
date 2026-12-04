/**
 * Pure text transforms behind the draft editor's toolbar, shortcuts and dialogs.
 *
 * Each function reads the textarea's text and selection and returns the
 * smallest replacement that does the job, so the stored markdown only changes
 * where the person asked for it. `applyEdit` in `components/editor/` is the only
 * code that writes an `Edit` into the DOM.
 *
 * Inserted text never contains `\r`, and nothing here writes a `#` title
 * heading or raw HTML.
 */

export interface TextState {
    text: string;
    start: number;
    end: number;
}

export interface Edit {
    /** Start of the replaced span in the old text. */
    from: number;
    /** End of the replaced span in the old text. */
    to: number;
    insert: string;
    /** Selection to set afterwards, in the new text. */
    selectStart: number;
    selectEnd: number;
}

export type InlineMarker = '**' | '_' | '~~' | '`';

/**
 * Shrinks a replacement to the part that really changes. The resulting text,
 * and so the selection in it, is the same.
 */
function makeEdit(text: string, from: number, to: number, insert: string, selectStart: number, selectEnd: number): Edit {
    const old = text.slice(from, to);
    const max = Math.min(old.length, insert.length);
    let head = 0;
    while (head < max && old[head] === insert[head]) head++;
    let tail = 0;
    while (tail < max - head && old[old.length - 1 - tail] === insert[insert.length - 1 - tail]) tail++;
    return {
        from: from + head,
        to: to - tail,
        insert: insert.slice(head, insert.length - tail),
        selectStart,
        selectEnd
    };
}

function ordered(s: TextState): { start: number; end: number } {
    return { start: Math.min(s.start, s.end), end: Math.max(s.start, s.end) };
}

function lineStartAt(text: string, pos: number): number {
    return text.lastIndexOf('\n', pos - 1) + 1;
}

function lineEndAt(text: string, pos: number): number {
    const nl = text.indexOf('\n', pos);
    return nl === -1 ? text.length : nl;
}

/** Turns CRLF and lone CR line breaks into LF. */
export function toLF(text: string): string {
    return text.replace(/\r\n?/g, '\n');
}

// ---------------------------------------------------------------------------
// Line structure

/**
 * Splits a line into its block prefix (indent, quote markers, list marker) and
 * content. Accepts the spacing that Word import writes (`1.  x`, `-   x`).
 */
const LINE_RE =
    /^([ \t]*)((?:>[ \t]?)*)([ \t]*)(?:([-*+])[ \t]+\[([ xX])\](?=[ \t]|$)|([-*+])(?=[ \t]|$)|(\d{1,9})([.)])(?=[ \t]|$))?([ \t]*)/;

type ListKind = 'bullet' | 'ordered' | 'task';

interface LineParts {
    /** Whitespace before any quote marker. */
    indent: string;
    /** Quote markers, such as `> ` or `> > `. */
    quote: string;
    /** Whitespace between the quote markers and the list marker. */
    inner: string;
    list: ListKind | null;
    bullet: string;
    num: number;
    delim: string;
    /** Whitespace after the list marker. */
    spacing: string;
    /** The whole matched prefix, list marker and spacing included. */
    prefix: string;
    content: string;
}

function parseLine(line: string): LineParts {
    const m = LINE_RE.exec(line)!;
    const list: ListKind | null = m[4] ? 'task' : m[6] ? 'bullet' : m[7] ? 'ordered' : null;
    return {
        indent: m[1],
        quote: m[2],
        inner: m[3],
        list,
        bullet: m[4] ?? m[6] ?? '-',
        num: m[7] ? Number(m[7]) : 1,
        delim: m[8] ?? '.',
        spacing: list ? m[9] : '',
        prefix: m[0],
        content: line.slice(m[0].length)
    };
}

/** Length of the block prefix (list, quote, heading marker) at the start of a line. */
function blockPrefixLength(line: string): number {
    const parts = parseLine(line);
    const heading = /^#{1,6}[ \t]+/.exec(parts.content);
    return parts.prefix.length + (heading ? heading[0].length : 0);
}

/** How one line's prefix changes: drop `remove` characters, then put `prefix` in front. */
type LineChange = { remove: number; prefix: string } | null;

/**
 * Rewrites the prefix of every line the selection touches. A selection that
 * ends at the very start of a line leaves that line alone, as editors do for
 * whole-line selections. Content after the prefix, and any `\r` at the end of
 * a line, stays as it is. The caret keeps its place in the line's content.
 */
function editLines(s: TextState, change: (lines: string[]) => LineChange[]): Edit {
    const { text } = s;
    const { start, end } = ordered(s);
    const from = lineStartAt(text, start);
    const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
    const to = lineEndAt(text, Math.max(last, start));
    const raws = text.slice(from, to).split('\n');
    const lines = raws.map((raw) => (raw.endsWith('\r') ? raw.slice(0, -1) : raw));
    const changes = change(lines);

    const out: string[] = [];
    const moves: Array<{ oldStart: number; newStart: number; remove: number; prefix: number }> = [];
    let oldStart = from;
    let newStart = from;
    raws.forEach((raw, i) => {
        const line = lines[i];
        const cr = raw.slice(line.length);
        const c = changes[i] ?? { remove: 0, prefix: '' };
        const next = c.prefix + line.slice(c.remove) + cr;
        moves.push({ oldStart, newStart, remove: c.remove, prefix: c.prefix.length });
        out.push(next);
        oldStart += raw.length + 1;
        newStart += next.length + 1;
    });
    const insert = out.join('\n');
    const delta = insert.length - (to - from);

    const map = (pos: number, keepLineStart: boolean): number => {
        if (pos > to) return pos + delta;
        let m = moves[0];
        for (const candidate of moves) if (candidate.oldStart <= pos) m = candidate;
        const offset = pos - m.oldStart;
        if (keepLineStart && offset === 0) return m.newStart;
        return m.newStart + m.prefix + Math.max(0, offset - m.remove);
    };
    const selectStart = map(start, start !== end);
    const selectEnd = start === end ? selectStart : map(end, false);
    return makeEdit(text, from, to, insert, selectStart, selectEnd);
}

function isBlank(line: string): boolean {
    return line.trim() === '';
}

// ---------------------------------------------------------------------------
// Headings

export type HeadingLevel = 0 | 2 | 3 | 4;

/**
 * Makes the selected lines section headings of the given level, or normal
 * text for level 0. There is no level 1: the SOP title is already on the page.
 */
export function setHeading(s: TextState, level: HeadingLevel): Edit {
    return editLines(s, (lines) =>
        lines.map((line) => {
            if (lines.length > 1 && isBlank(line)) return null;
            const current = /^ {0,3}#{1,6}(?:[ \t]+|$)/.exec(line);
            return { remove: current ? current[0].length : 0, prefix: level ? '#'.repeat(level) + ' ' : '' };
        })
    );
}

// ---------------------------------------------------------------------------
// Lists and quotes

export type LinePrefixKind = ListKind | 'quote';

function toggleList(lines: string[], kind: ListKind): LineChange[] {
    const parts = lines.map(parseLine);
    // Every line with something on it (a lone `>` inside a quote counts as empty), or the only line.
    const targets = lines.flatMap((_line, i) =>
        lines.length === 1 || parts[i].list !== null || !isBlank(parts[i].content) ? [i] : []
    );
    const changes: LineChange[] = lines.map(() => null);
    const off = targets.length > 0 && targets.every((i) => parts[i].list === kind);
    const counters = new Map<number, number>();

    targets.forEach((i, n) => {
        const p = parts[i];
        const lead = p.indent + p.quote + p.inner;
        if (off) {
            changes[i] = { remove: p.prefix.length, prefix: lead };
            return;
        }
        if (kind === 'ordered') {
            for (const width of [...counters.keys()]) if (width > lead.length) counters.delete(width);
            const previous = counters.get(lead.length);
            const num = previous !== undefined ? previous + 1 : n === 0 && p.list === 'ordered' ? p.num : 1;
            counters.set(lead.length, num);
            if (p.list === 'ordered' && p.num === num) return;
            const marker = p.list === 'ordered' ? `${num}${p.delim}${p.spacing}` : `${num}. `;
            changes[i] = { remove: p.prefix.length, prefix: lead + marker };
            return;
        }
        if (p.list === kind) return;
        const bullet = p.list === 'bullet' || p.list === 'task' ? p.bullet : '-';
        changes[i] = { remove: p.prefix.length, prefix: lead + bullet + (kind === 'task' ? ' [ ] ' : ' ') };
    });
    return changes;
}

const QUOTED = /^([ \t]{0,3})>[ \t]?/;

function toggleQuote(lines: string[]): LineChange[] {
    const filled = lines.filter((line) => lines.length === 1 || !isBlank(line));
    const off = filled.every((line) => QUOTED.test(line));
    return lines.map((line) => {
        if (off) {
            const m = QUOTED.exec(line);
            return m ? { remove: m[0].length, prefix: m[1] } : null;
        }
        // Blank lines get a bare `>` so a quote of several paragraphs stays one quote.
        return { remove: 0, prefix: lines.length > 1 && isBlank(line) ? '>' : '> ' };
    });
}

/**
 * Turns the selected lines into a bulleted, numbered or checklist list, or a
 * quote, and back again when they already are one. Switching between list
 * kinds replaces the marker. Numbered lists count up from the first selected
 * item's number, separately for each indentation level.
 */
export function toggleLinePrefix(s: TextState, kind: LinePrefixKind): Edit {
    return editLines(s, (lines) => (kind === 'quote' ? toggleQuote(lines) : toggleList(lines, kind)));
}

// ---------------------------------------------------------------------------
// Indentation

/** Indentation up to and including any quote markers, as a column count. */
function leadWidth(p: LineParts): number {
    return (p.indent + p.quote + p.inner).length;
}

function isEmptyLine(p: LineParts): boolean {
    return p.list === null && isBlank(p.content);
}

/**
 * Nests the selected list items one level deeper (under the item above, lined
 * up with its text), or moves them back to their parent's level. Lines inside
 * the items move with them. Where there is nothing to nest under or nothing to
 * move back to, the text stays as it is: plain paragraphs are not indented,
 * because four spaces would turn them into a code block.
 */
export function indentLines(s: TextState, dir: 1 | -1): Edit {
    const { text } = s;
    const regionStart = lineStartAt(text, Math.min(s.start, s.end));
    const above = text
        .slice(0, Math.max(0, regionStart - 1))
        .split('\n')
        .reverse()
        .map((line) => parseLine(line.replace(/\r$/, '')))
        .filter((p) => !isEmptyLine(p));

    return editLines(s, (lines) => {
        const parts = lines.map(parseLine);
        const first = parts.find((p) => !isEmptyLine(p));
        if (!first) return lines.map(() => null);
        const width = leadWidth(first);
        const owner = above.find((p) => leadWidth(p) <= (dir === 1 ? width : width - 1));

        let delta = 0;
        if (dir === 1 && first.list && owner?.list && leadWidth(owner) === width) {
            delta = owner.prefix.length - width;
        } else if (dir === -1) {
            delta = (owner ? leadWidth(owner) : 0) - width;
        }
        if (delta === 0) return lines.map(() => null);

        return parts.map((p) => {
            if (isEmptyLine(p)) return null;
            const base = p.quote ? p.indent + p.quote : '';
            const space = p.quote ? p.inner : p.indent;
            const moved = delta > 0 ? space + ' '.repeat(delta) : space.slice(Math.min(-delta, space.length));
            return { remove: base.length + space.length, prefix: base + moved };
        });
    });
}

// ---------------------------------------------------------------------------
// Enter in a list

/**
 * What Enter does in a list or quote: start the next item with the same
 * marker, indentation and spacing (numbers count up, checklist items start
 * unchecked). On an empty item, Enter removes the marker instead, which ends
 * the list. Returns null where Enter should do what it always does.
 */
export function continueList(s: TextState): Edit | null {
    const { text } = s;
    if (s.start !== s.end) return null;
    const caret = s.start;
    const lineStart = lineStartAt(text, caret);
    const lineEnd = lineEndAt(text, caret);
    const line = text.slice(lineStart, lineEnd).replace(/\r$/, '');
    const p = parseLine(line);
    if (!p.list && !p.quote) return null;
    if (caret - lineStart < p.prefix.length) return null;

    if (isBlank(p.content)) {
        // Leaving a list inside a quote keeps the quote; leaving the quote clears the line.
        const keep = p.list && p.quote ? p.indent + p.quote : '';
        return makeEdit(text, lineStart, lineStart + line.length, keep, lineStart + keep.length, lineStart + keep.length);
    }

    const spacing = p.spacing || ' ';
    let marker = '';
    if (p.list === 'bullet') marker = p.bullet + spacing;
    else if (p.list === 'task') marker = `${p.bullet} [ ]${spacing}`;
    else if (p.list === 'ordered') marker = `${p.num + 1}${p.delim}${spacing}`;
    const insert = '\n' + p.indent + p.quote + p.inner + marker;

    // The text after the caret moves to the new item, without its leading spaces.
    let to = caret;
    while (to < lineEnd && (text[to] === ' ' || text[to] === '\t')) to++;
    return makeEdit(text, caret, to, insert, caret + insert.length, caret + insert.length);
}

// ---------------------------------------------------------------------------
// Blocks

function countNewlines(s: string): number {
    return s.split('\n').length - 1;
}

/** The line breaks needed so that `have` of them become a blank line (two). */
function breaksToBlankLine(have: number): string {
    return '\n'.repeat(Math.max(0, 2 - have));
}

/**
 * Replaces the selection with a block (a table, an image, a code block) set
 * off by one blank line before and after. Blank lines that are already there
 * count, so none are added twice. The caret ends up after the blank line that
 * follows the block, or, with `select`, on that span of the block (offsets in
 * the block as written, after its leading blank lines), such as a placeholder
 * to type over.
 */
export function insertBlock(s: TextState, block: string, select?: [number, number]): Edit {
    const { text } = s;
    let { start: from, end: to } = ordered(s);
    while (from > 0 && (text[from - 1] === ' ' || text[from - 1] === '\t')) from--;
    while (to < text.length && (text[to] === ' ' || text[to] === '\t')) to++;

    const body = toLF(block)
        .replace(/^(?:[ \t]*\n)+/, '')
        .replace(/(?:\n[ \t]*)+$/, '');
    const before = text.slice(0, from);
    const after = text.slice(to);
    const atStart = before.trim() === '';
    const lead = atStart ? '' : breaksToBlankLine(countNewlines(/\s*$/.exec(before)![0]));
    const trail = breaksToBlankLine(countNewlines(/^\s*/.exec(after)![0]));

    // Put the caret after the second line break that follows the block.
    const following = trail + after;
    let caret = 0;
    for (let breaks = 0; caret < following.length && breaks < 2; caret++) {
        if (following[caret] === '\n') breaks++;
    }
    const insert = lead + body + trail;
    const bodyStart = from + lead.length;
    if (select) {
        const clamp = (n: number) => bodyStart + Math.max(0, Math.min(body.length, n));
        return makeEdit(text, from, to, insert, clamp(select[0]), clamp(select[1]));
    }
    const pos = bodyStart + body.length + caret;
    return makeEdit(text, from, to, insert, pos, pos);
}

// ---------------------------------------------------------------------------
// Inline markers

const WORD_CHAR = /[\p{L}\p{M}\p{N}]/u;

type Segment = [number, number];

/**
 * The parts of a selection that markers should wrap: one per line, without
 * surrounding whitespace and without block prefixes of fully selected lines.
 */
function inlineSegments(text: string, start: number, end: number): Segment[] {
    const segments: Segment[] = [];
    let pos = start;
    for (;;) {
        const lineEnd = lineEndAt(text, pos);
        let a = pos;
        let b = Math.min(lineEnd, end);
        if (a === lineStartAt(text, a)) a += blockPrefixLength(text.slice(a, lineEnd));
        while (a < b && /\s/.test(text[a])) a++;
        while (b > a && /\s/.test(text[b - 1])) b--;
        if (b > a) segments.push([a, b]);
        if (lineEnd >= end) break;
        pos = lineEnd + 1;
    }
    return segments;
}

function isWrappedInside(text: string, [a, b]: Segment, marker: string): boolean {
    const inner = text.slice(a, b);
    return inner.length >= 2 * marker.length && inner.startsWith(marker) && inner.endsWith(marker);
}

function isWrappedOutside(text: string, [a, b]: Segment, marker: string): boolean {
    return text.slice(a - marker.length, a) === marker && text.slice(b, b + marker.length) === marker;
}

/**
 * Wraps the selection in an inline marker (bold, italic, strikethrough, code),
 * or removes it when the selection is already wrapped. With no selection, the
 * word around the caret is used; outside a word an empty pair is inserted with
 * the caret between.
 */
export function toggleInline(s: TextState, marker: InlineMarker): Edit {
    const { text } = s;
    const { start, end } = ordered(s);
    const len = marker.length;

    if (start === end) {
        const caret = start;
        if (isWrappedOutside(text, [caret, caret], marker)) {
            return makeEdit(text, caret - len, caret + len, '', caret - len, caret - len);
        }
        let a = caret;
        let b = caret;
        const lineStart = lineStartAt(text, caret);
        while (a > lineStart && WORD_CHAR.test(text[a - 1])) a--;
        while (b < text.length && WORD_CHAR.test(text[b])) b++;
        if (a === b) {
            return makeEdit(text, caret, caret, marker + marker, caret + len, caret + len);
        }
        if (isWrappedOutside(text, [a, b], marker)) {
            return makeEdit(text, a - len, b + len, text.slice(a, b), caret - len, caret - len);
        }
        return makeEdit(text, a, b, marker + text.slice(a, b) + marker, caret + len, caret + len);
    }

    const segments = inlineSegments(text, start, end);
    if (segments.length === 0) return makeEdit(text, start, start, '', start, end);

    if (segments.length === 1) {
        const [a, b] = segments[0];
        if (isWrappedOutside(text, [a, b], marker)) {
            return makeEdit(text, a - len, b + len, text.slice(a, b), a - len, b - len);
        }
        if (isWrappedInside(text, [a, b], marker)) {
            return makeEdit(text, a, b, text.slice(a + len, b - len), a, b - 2 * len);
        }
        return makeEdit(text, a, b, marker + toLF(text.slice(a, b)) + marker, a + len, b + len);
    }

    const unwrap = segments.every((seg) => isWrappedInside(text, seg, marker));
    const from = segments[0][0];
    const to = segments[segments.length - 1][1];
    let insert = '';
    let pos = from;
    for (const [a, b] of segments) {
        insert += toLF(text.slice(pos, a));
        const inner = text.slice(a, b);
        if (unwrap) insert += inner.slice(len, inner.length - len);
        else if (isWrappedInside(text, [a, b], marker)) insert += inner;
        else insert += marker + inner + marker;
        pos = b;
    }
    return makeEdit(text, from, to, insert, from, from + insert.length);
}
