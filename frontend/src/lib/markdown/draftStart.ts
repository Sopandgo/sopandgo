import type { SOPVersionStatus } from '#lib/sdk/types.js';

/** A version whose text a new draft can start from (loaded by `#lib/server/draftBase`). */
export interface DraftVersion {
    id: string;
    version: number;
    status: SOPVersionStatus;
    /** The stored markdown, exactly as the version holds it. */
    content: string;
}

/**
 * True when the draft holds text the person wrote, so switching to another
 * version's text must ask first. `startedFrom` is the
 * version text the draft opened with, or null for an empty start. A textarea
 * turns CRLF into LF, so line endings alone do not count as an edit.
 */
export function hasOwnEdits(content: string, startedFrom: string | null): boolean {
    if (startedFrom === null) return content.trim().length > 0;
    return toLf(content) !== toLf(startedFrom);
}

function toLf(text: string): string {
    return text.replace(/\r\n?/g, '\n');
}

/** What decides whether the editor shows the start choices instead of the textarea. */
export interface StartChoicesState {
    /** The SOP has no version yet; later versions start from the published text. */
    firstVersion: boolean;
    content: string;
    /** The text that came back after a failed publish (`form.content`), if any. */
    submitted: string | undefined | null;
    /** The person chose "Start typing", clicked into the box or pressed a key. */
    startedTyping: boolean;
}

/**
 * The start choices (outline, Word import, start typing) take the textarea's
 * place only on an SOP's first version, while the draft is empty and the person
 * hasn't started typing. Text that came back from a failed publish always wins.
 * `submitted` is read directly because the editor copies it into `content` only
 * after hydration.
 */
export function showStartChoices(s: StartChoicesState): boolean {
    if (!s.firstVersion || s.startedTyping) return false;
    if (s.submitted && s.submitted.trim().length > 0) return false;
    return s.content.trim().length === 0;
}

/**
 * True when a key pressed on the start choices should type into the draft:
 * a character, not a shortcut or a navigation key. Space on a choice button
 * presses the button. AltGr reports Ctrl+Alt and still types a character.
 */
export function startsTyping(
    e: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
    onButton: boolean
): boolean {
    if ([...e.key].length !== 1) return false;
    if (e.metaKey || (e.ctrlKey && !e.altKey)) return false;
    return !(onButton && e.key === ' ');
}
