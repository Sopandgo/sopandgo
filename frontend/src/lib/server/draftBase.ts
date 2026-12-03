import type { DraftVersion } from '#lib/markdown/draftStart.js';
import type { SOPDetail, SOPVersionSummary } from '#lib/sdk/types.js';

export interface DraftBase {
    /** The text the draft opens with: the published version, else the newest one. */
    base: DraftVersion | null;
    /** A newer unpublished version (draft, release candidate, rejected) the person may start from instead. */
    newer: DraftVersion | null;
    baseLoadFailed: boolean;
}

interface VersionTexts {
    sops: { getVersionSummary(id: string): Promise<SOPVersionSummary> };
}

async function fetchVersion(api: VersionTexts, id: string): Promise<DraftVersion> {
    const summary = await api.sops.getVersionSummary(id);
    return { id, version: summary.version, status: summary.status, content: summary.content };
}

/** A failed fetch is logged and becomes null: the editor still opens. */
async function settle(label: string, request: Promise<DraftVersion>): Promise<DraftVersion | null> {
    try {
        return await request;
    } catch (err) {
        console.error(`New draft: failed to load the ${label}:`, err);
        return null;
    }
}

/**
 * Load the text a new draft of `sop` starts from: the published version, or the
 * newest version when nothing is published. A newer unpublished version is
 * loaded too, so the editor can offer it. Never throws.
 */
export async function loadDraftBase(
    api: VersionTexts,
    sop: Pick<SOPDetail, 'published_version_id' | 'latest_version'>
): Promise<DraftBase> {
    const latest = sop.latest_version;
    const baseId = sop.published_version_id ?? latest?.id ?? null;
    if (!baseId) return { base: null, newer: null, baseLoadFailed: false };

    // The newest version is a later draft, release candidate or rejected version
    const newerId = latest && latest.id !== baseId ? latest.id : null;
    const [base, newer] = await Promise.all([
        settle('base version', fetchVersion(api, baseId)),
        newerId ? settle('newer version', fetchVersion(api, newerId)) : null
    ]);
    // Without the base there is nothing to switch from: the page shows one warning, not two notices
    if (!base) return { base: null, newer: null, baseLoadFailed: true };
    return { base, newer, baseLoadFailed: false };
}
