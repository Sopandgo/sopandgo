import * as m from '#lib/paraglide/messages.js';

/**
 * The word for each version status (and for an archived SOP), shared by
 * `SopVersionStatusBadge` and the draft editor's "Based on version 3 (published)".
 */
export const statusLabels: Record<string, () => string> = {
    draft: m.status_draft,
    rc: m.status_rc,
    published: m.status_published,
    rejected: m.status_rejected,
    superseded: m.status_superseded,
    archived: m.status_archived
};

/** The status word, or "status unclear" for anything unknown. */
export function statusLabel(status: string | null | undefined): string {
    return (statusLabels[status ?? ''] ?? m.status_unclear)();
}
