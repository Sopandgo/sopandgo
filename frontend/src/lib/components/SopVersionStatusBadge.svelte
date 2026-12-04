<script lang="ts">
    import { statusLabel } from '#lib/versionStatus.js';

    /*
     * Owns the status → look mapping (docs/design/style-guide.md → StatusBadge).
     * No other file picks a badge colour for a version status, or for an archived SOP.
     * The words come from `#lib/versionStatus.ts`.
     */
    let { status }: { status: string | null | undefined } = $props();

    const badgeClasses: Record<string, string> = {
        draft: 'badge badge-outline',
        rc: 'badge badge-soft badge-warning',
        published: 'badge badge-soft badge-success',
        rejected: 'badge badge-soft badge-error',
        // Superseded is history, not a state to act on: plain muted text.
        superseded: 'text-xs text-base-content/70',
        // An archived SOP (not a version state): retired, read-only, nothing wrong.
        archived: 'badge badge-outline'
    };

    const classes = $derived(badgeClasses[status ?? ''] ?? 'badge badge-outline');
</script>

<span class={classes}>{statusLabel(status)}</span>
