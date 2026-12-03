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
