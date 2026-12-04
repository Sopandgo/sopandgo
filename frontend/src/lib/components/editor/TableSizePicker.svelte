<script lang="ts">
    import { PICKER_SIZE, pickerStep, type TableSize } from '#lib/markdown/tableEditor.js';
    import { TableIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * The Table menu's size picker: hover or arrow over an 8 × 6 grid and choose
     * a size (the header counts as a row). One cell is in the Tab order (roving
     * tabindex); arrows, Home and End move it, Enter or a click inserts.
     */
    let {
        onpick,
        onmore
    }: {
        onpick: (size: TableSize) => void;
        /** "More options…": opens the table dialog. Hidden when not given. */
        onmore?: () => void;
    } = $props();

    let at = $state<TableSize>({ columns: 3, rows: 3 });
    let grid = $state<HTMLElement>();

    const cells = Array.from({ length: PICKER_SIZE.rows }, (_, r) =>
        Array.from({ length: PICKER_SIZE.columns }, (_, c) => ({ rows: r + 1, columns: c + 1 }))
    );

    function onKeydown(e: KeyboardEvent) {
        const next = pickerStep(e.key, at);
        if (!next) return;
        e.preventDefault();
        at = next;
        grid?.querySelector<HTMLElement>(`[data-size="${next.columns}x${next.rows}"]`)?.focus();
    }
</script>

<div class="w-max">
    <p class="px-1 pb-2 text-xs text-base-content/70" aria-hidden="true">
        {m.editor_table_picker_title()} · {m.editor_table_size(at)}
    </p>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (arrow keys move between the size buttons, roving tabindex) -->
    <div
        bind:this={grid}
        role="group"
        aria-label={m.editor_table_picker_title()}
        class="grid grid-cols-8 gap-0.5"
        onkeydown={onKeydown}
    >
        {#each cells as row, r (r)}
            {#each row as size (size.columns)}
                {@const on = size.columns <= at.columns && size.rows <= at.rows}
                {@const current = size.columns === at.columns && size.rows === at.rows}
                <button
                    type="button"
                    class="size-5 rounded-sm border {on ? 'border-primary bg-primary/20' : 'border-base-300 bg-base-100'} focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary"
                    aria-label={m.editor_table_size(size)}
                    tabindex={current ? 0 : -1}
                    data-size="{size.columns}x{size.rows}"
                    data-autofocus={current ? '' : undefined}
                    onpointerenter={() => (at = size)}
                    onfocus={() => (at = size)}
                    onclick={() => onpick(size)}
                ></button>
            {/each}
        {/each}
    </div>
    <p class="px-1 pt-2 text-xs text-base-content/70">{m.editor_table_header_note()}</p>
    {#if onmore}
        <div class="mt-2 border-t border-base-300 pt-2">
            <button type="button" class="btn btn-ghost btn-sm w-full justify-start gap-2" onclick={onmore}>
                <TableIcon class="size-4" aria-hidden="true" />
                {m.editor_table_more_options()}
            </button>
        </div>
    {/if}
</div>
