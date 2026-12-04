<script lang="ts">
    import type { Check, CheckFixKind } from '#lib/markdown/checks.js';
    import { ChevronDownIcon, CircleCheckIcon, CircleXIcon, TriangleAlertIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import { tick, type Snippet } from 'svelte';

    /*
     * Draft checks under the editor (docs/dev/architecture.md → Draft editor and preview).
     * The summary is the only live region, so a screen reader hears the counts change,
     * not the whole list on every keystroke. The list opens from the summary.
     */
    let {
        checks,
        expanded = $bindable(false),
        onGoTo,
        onFix,
        onEditTable,
        trailing
    }: {
        checks: Check[];
        expanded?: boolean;
        onGoTo: (check: Check) => void;
        onFix: (check: Check) => void;
        /** Opens the table dialog for a `table_ragged` check's table. */
        onEditTable?: (check: Check) => void;
        /** More of the status line, at its end and outside the live region (the shortcut hint). */
        trailing?: Snippet;
    } = $props();

    const listId = $props.id();
    let listEl = $state<HTMLElement | null>(null);

    const blocking = $derived(checks.filter((c) => c.level === 'block'));
    const warnings = $derived(checks.filter((c) => c.level === 'warn'));

    /** Opens the list and moves focus to it (after a stopped Publish). */
    export async function focusList() {
        expanded = true;
        await tick();
        listEl?.focus();
    }

    function text(p: Check['params'], key: string): string {
        return String(p[key] ?? '');
    }

    function describe(check: Check): { title: string; body: string } {
        const p = check.params;
        switch (check.code) {
            case 'raw_html':
                return {
                    title: m.editor_check_raw_html_title(),
                    body:
                        p.kind === 'line_break'
                            ? m.editor_check_line_break_body({ html: text(p, 'html') })
                            : m.editor_check_raw_html_body({ html: text(p, 'html') })
                };
            case 'disallowed_url':
                return p.kind === 'email'
                    ? { title: m.editor_check_email_title(), body: m.editor_check_email_body({ url: text(p, 'url') }) }
                    : { title: m.editor_check_url_title(), body: m.editor_check_url_body({ url: text(p, 'url') }) };
            case 'disallowed_scheme':
                return { title: m.editor_check_scheme_title(), body: m.editor_check_scheme_body({ url: text(p, 'url') }) };
            case 'invalid_url':
                return {
                    title: m.editor_check_invalid_url_title(),
                    body: m.editor_check_invalid_url_body({ url: text(p, 'url') })
                };
            case 'url_too_long':
                return { title: m.editor_check_url_too_long_title(), body: m.editor_check_url_too_long_body() };
            case 'content_too_large':
                return { title: m.editor_check_too_large_title(), body: m.editor_check_too_large_body() };
            case 'asset_missing':
                return {
                    title: m.editor_check_asset_missing_title(),
                    body: m.editor_check_asset_missing_body({ name: text(p, 'name') })
                };
            case 'pdf_as_image':
                return {
                    title: m.editor_check_pdf_image_title(),
                    body: m.editor_check_pdf_image_body({ name: text(p, 'name') })
                };
            case 'image_no_caption':
                return { title: m.editor_check_no_caption_title(), body: m.editor_check_no_caption_body() };
            case 'table_ragged': {
                const counts = { header: text(p, 'header'), row: text(p, 'row') };
                return p.kind === 'extra'
                    ? { title: m.editor_check_table_extra_title(), body: m.editor_check_table_extra_body(counts) }
                    : { title: m.editor_check_table_missing_title(), body: m.editor_check_table_missing_body(counts) };
            }
            case 'outline_hint_left':
                return {
                    title: m.editor_check_outline_hint_title(),
                    body: m.editor_check_outline_hint_body({ hint: text(p, 'hint') })
                };
            case 'title_repeated':
                return { title: m.editor_check_title_repeated_title(), body: m.editor_check_title_repeated_body() };
        }
    }

    const fixLabels: Record<CheckFixKind, () => string> = {
        line_break: m.editor_checks_fix_line_break,
        add_https: m.editor_checks_fix_add_https,
        email_link: m.editor_checks_fix_email_link,
        pdf_link: m.editor_checks_fix_pdf_link,
        remove_heading: m.editor_checks_fix_remove_heading,
        add_caption: m.editor_checks_fix_add_caption
    };
</script>

{#snippet chevron()}
    <!-- Inside the last summary button, so clicking the arrow opens the list too. -->
    <ChevronDownIcon class="size-4 text-base-content/70 transition-transform {expanded ? 'rotate-180' : ''}" aria-hidden="true" />
{/snippet}

<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1" aria-live="polite">
        {#if checks.length === 0}
            <span class="inline-flex items-center gap-1 text-base-content/70">
                <CircleCheckIcon class="size-4" aria-hidden="true" />
                {m.editor_checks_none()}
            </span>
        {:else}
            {#if blocking.length > 0}
                <button
                    type="button"
                    class="btn btn-ghost btn-xs gap-1 text-error"
                    aria-expanded={expanded}
                    aria-controls={listId}
                    onclick={() => (expanded = !expanded)}
                >
                    <CircleXIcon class="size-4" aria-hidden="true" />
                    {m.editor_checks_summary_blocking({ count: blocking.length })}
                    {#if warnings.length === 0}{@render chevron()}{/if}
                </button>
            {/if}
            {#if warnings.length > 0}
                <button
                    type="button"
                    class="btn btn-ghost btn-xs gap-1 text-warning"
                    aria-expanded={expanded}
                    aria-controls={listId}
                    onclick={() => (expanded = !expanded)}
                >
                    <TriangleAlertIcon class="size-4" aria-hidden="true" />
                    {m.editor_checks_summary_warnings({ count: warnings.length })}
                    {@render chevron()}
                </button>
            {/if}
        {/if}
    </div>
    {#if trailing}
        <div class="ml-auto">{@render trailing()}</div>
    {/if}
</div>

{#if expanded && checks.length > 0}
    <section
        id={listId}
        bind:this={listEl}
        tabindex="-1"
        aria-labelledby="{listId}-title"
        class="mt-2 overflow-hidden rounded-box border border-base-300 bg-base-100 text-sm focus:outline-2 focus:outline-offset-2 focus:outline-base-content/40"
    >
        <h4 id="{listId}-title" class="border-b border-base-300 px-4 py-2 font-semibold">{m.editor_checks_title()}</h4>
        {#each [{ items: blocking, label: m.editor_checks_group_blocking() }, { items: warnings, label: m.editor_checks_group_warnings() }] as group (group.label)}
            {#if group.items.length > 0}
                <h5 class="border-b border-base-300 px-4 pb-1 pt-2 text-xs font-medium text-base-content/70">
                    {group.label}
                </h5>
                <ul>
                    {#each group.items as check, i (`${check.code}-${check.line}-${i}`)}
                        {@const { title, body } = describe(check)}
                        <li class="flex items-start gap-3 border-b border-base-300 px-4 py-2.5 last:border-b-0">
                            {#if check.level === 'block'}
                                <CircleXIcon class="mt-0.5 size-4 shrink-0 text-error" aria-hidden="true" />
                            {:else}
                                <TriangleAlertIcon class="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
                            {/if}
                            <div class="min-w-0 grow">
                                <p class="break-words"><span class="font-semibold">{title}</span> {body}</p>
                                <span class="font-mono text-xs text-base-content/70">
                                    {m.editor_checks_line({ line: check.line })}
                                </span>
                            </div>
                            <div class="flex shrink-0 flex-wrap justify-end gap-1">
                                {#if check.fix}
                                    <button type="button" class="btn btn-xs" onclick={() => onFix(check)}>
                                        {fixLabels[check.fix.kind]()}
                                    </button>
                                {:else if check.code === 'table_ragged' && onEditTable}
                                    <button type="button" class="btn btn-xs" onclick={() => onEditTable(check)}>
                                        {m.editor_table_edit()}
                                    </button>
                                {/if}
                                <button type="button" class="btn btn-ghost btn-xs" onclick={() => onGoTo(check)}>
                                    {m.editor_checks_go_to_line()}
                                </button>
                            </div>
                        </li>
                    {/each}
                </ul>
            {/if}
        {/each}
    </section>
{/if}
