<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import {
        addColumn,
        addRow,
        cellPaste,
        cellStep,
        deleteColumn,
        deleteRow,
        placeCells,
        setAlign,
        singleLine,
        type ExtraCells
    } from '#lib/markdown/tableEditor.js';
    import { serializeTable, type Align, type Table } from '#lib/markdown/tables.js';
    import {
        ClipboardPasteIcon,
        PlusIcon,
        TableIcon,
        TextAlignCenterIcon,
        TextAlignEndIcon,
        TextAlignStartIcon,
        Trash2Icon,
        XIcon
    } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import { onMount, tick, type Component } from 'svelte';

    /*
     * The table dialog (docs/dev/architecture.md → Draft editor and preview): a
     * grid of inputs whose first row is the header. It is mounted when it opens
     * and edits its own copy of the table; the parent turns the result into an
     * Edit (lib/markdown/tableEditor.ts). Every button is type="button" and Enter
     * in a cell moves down, so nothing here submits the editor's Publish form.
     */
    let {
        table: initial,
        extras = [],
        title,
        confirmLabel,
        onconfirm,
        oncancel
    }: {
        table: Table;
        /** Cells beyond the header's columns, listed because saving removes them. */
        extras?: ExtraCells[];
        title: string;
        confirmLabel: string;
        onconfirm: (table: Table) => void;
        oncancel: () => void;
    } = $props();

    const titleId = $props.id();
    const previewId = `${titleId}-markdown`;
    let dialog = $state<HTMLDialogElement>();
    let grid = $state<HTMLElement>();
    // svelte-ignore state_referenced_locally
    let table = $state<Table>({
        header: [...initial.header],
        align: [...initial.align],
        rows: initial.rows.map((r) => [...r])
    });
    let lineBreaks = $state(false);
    let showMarkdown = $state(false);

    const removedCount = $derived(extras.reduce((n, e) => n + e.cells.length, 0));
    const columnLabel = (n: number) => m.editor_toolbar_table_column({ number: n });

    const alignments: Array<{ value: Exclude<Align, 'none'>; icon: Component; label: () => string }> = [
        { value: 'left', icon: TextAlignStartIcon, label: m.editor_table_align_left },
        { value: 'center', icon: TextAlignCenterIcon, label: m.editor_table_align_center },
        { value: 'right', icon: TextAlignEndIcon, label: m.editor_table_align_right }
    ];

    onMount(() => {
        dialog?.showModal();
        focusCell(0, 0);
    });

    function close(confirmed: boolean) {
        dialog?.close();
        if (confirmed) onconfirm($state.snapshot(table));
        else oncancel();
    }

    async function focusCell(row: number, column: number) {
        await tick();
        const input = grid?.querySelector<HTMLInputElement>(`[data-cell="${row}-${column}"]`);
        input?.focus();
        input?.select();
    }

    function setCell(row: number, column: number, value: string) {
        const one = singleLine(value);
        if (one.changed) lineBreaks = true;
        if (row === 0) table.header[column] = one.text;
        else table.rows[row - 1][column] = one.text;
    }

    function onCellKeydown(e: KeyboardEvent, row: number, column: number) {
        const input = e.currentTarget as HTMLInputElement;
        if (e.key === 'Enter') e.preventDefault();
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
        const collapsed = input.selectionStart === input.selectionEnd;
        const next = cellStep(
            e.key,
            { row, column },
            { rows: table.rows.length + 1, columns: table.header.length },
            {
                atStart: collapsed && input.selectionStart === 0,
                atEnd: collapsed && input.selectionEnd === input.value.length
            }
        );
        if (!next) return;
        e.preventDefault();
        focusCell(next.row, next.column);
    }

    function onCellPaste(e: ClipboardEvent, row: number, column: number) {
        const text = e.clipboardData?.getData('text/plain');
        if (!text) return;
        const paste = cellPaste(text);
        if (!paste) return;
        e.preventDefault();
        lineBreaks = lineBreaks || paste.lineBreaks;
        if (paste.kind === 'text') {
            const input = e.currentTarget as HTMLInputElement;
            input.setRangeText(paste.text, input.selectionStart ?? 0, input.selectionEnd ?? 0, 'end');
            setCell(row, column, input.value);
            return;
        }
        table = placeCells(table, row, column, paste.grid, columnLabel);
    }

    function addRowAndFocus() {
        table = addRow(table);
        focusCell(table.rows.length, 0);
    }

    function addColumnAndFocus() {
        table = addColumn(table, columnLabel);
        focusCell(0, table.header.length - 1);
    }

    function cellLabel(row: number, column: number): string {
        return row === 0
            ? m.editor_table_cell_header({ column: column + 1 })
            : m.editor_table_cell({ row, column: column + 1 });
    }

    const alignClass: Record<Align, string> = { none: '', left: 'text-left', center: 'text-center', right: 'text-right' };
</script>

{#snippet cell(row: number, column: number, value: string)}
    <input
        type="text"
        class="input input-sm w-full min-w-28 {row === 0 ? 'font-semibold' : ''} {alignClass[table.align[column]]}"
        aria-label={cellLabel(row, column)}
        data-cell="{row}-{column}"
        {value}
        oninput={(e) => setCell(row, column, e.currentTarget.value)}
        onkeydown={(e) => onCellKeydown(e, row, column)}
        onpaste={(e) => onCellPaste(e, row, column)}
    />
{/snippet}

<dialog
    bind:this={dialog}
    class="modal"
    aria-labelledby={titleId}
    oncancel={(e) => {
        e.preventDefault();
        close(false);
    }}
>
    <div
        class="modal-box flex w-11/12 max-w-4xl flex-col rounded-box border border-base-300 bg-base-100 p-0 shadow-overlay max-sm:h-full max-sm:max-h-none max-sm:w-full max-sm:max-w-none max-sm:rounded-none"
    >
        <header class="flex items-center gap-2 border-b border-base-300 px-6 py-4">
            <TableIcon class="size-5" aria-hidden="true" />
            <h2 id={titleId} class="grow text-lg font-semibold">{title}</h2>
            <button
                type="button"
                class="btn btn-ghost btn-sm btn-square"
                aria-label={m.editor_table_close()}
                title={m.editor_table_close()}
                onclick={() => close(false)}
            >
                <XIcon class="size-4" aria-hidden="true" />
            </button>
        </header>

        <div class="flex min-h-0 grow flex-col gap-4 overflow-y-auto px-6 py-4 text-sm">
            <div class="flex flex-wrap items-center gap-2">
                <button type="button" class="btn btn-sm" onclick={addRowAndFocus}>
                    <PlusIcon class="size-4" aria-hidden="true" />
                    {m.editor_table_add_row()}
                </button>
                <button type="button" class="btn btn-sm" onclick={addColumnAndFocus}>
                    <PlusIcon class="size-4" aria-hidden="true" />
                    {m.editor_table_add_column()}
                </button>
                <span class="inline-flex items-center gap-1 text-xs text-base-content/70 sm:ml-auto">
                    <ClipboardPasteIcon class="size-4 shrink-0" aria-hidden="true" />
                    {m.editor_table_paste_hint()}
                </span>
            </div>

            {#if extras.length > 0}
                <Alert type="warning" role="note" title={m.editor_table_extra_title()}>
                    <p>{m.editor_table_extra_body({ count: removedCount })}</p>
                    <ul class="mt-1 list-disc pl-5">
                        {#each extras as extra (extra.row)}
                            <li class="break-words">
                                {m.editor_table_extra_row({ row: extra.row, cells: extra.cells.join(' | ') })}
                            </li>
                        {/each}
                    </ul>
                </Alert>
            {/if}

            <div role="status">
                {#if lineBreaks}
                    <Alert type="info" role="note" message={m.editor_table_line_breaks()} compact />
                {/if}
            </div>

            <div class="overflow-x-auto" bind:this={grid}>
                <table class="border-separate border-spacing-1">
                    <thead>
                        <tr>
                            <td></td>
                            {#each table.header as _, c (c)}
                                <td>
                                    <div class="flex items-center justify-between gap-1">
                                        <div class="join" role="group" aria-label={m.editor_table_align_group({ column: c + 1 })}>
                                            {#each alignments as a (a.value)}
                                                {@const Icon = a.icon}
                                                <button
                                                    type="button"
                                                    class="btn btn-xs btn-square join-item {table.align[c] === a.value ? 'btn-active' : ''}"
                                                    aria-pressed={table.align[c] === a.value}
                                                    aria-label={a.label()}
                                                    title={a.label()}
                                                    onclick={() => (table = setAlign(table, c, a.value))}
                                                >
                                                    <Icon class="size-3.5" aria-hidden="true" />
                                                </button>
                                            {/each}
                                        </div>
                                        <button
                                            type="button"
                                            class="btn btn-ghost btn-xs btn-square"
                                            aria-label={m.editor_table_delete_column({ column: c + 1 })}
                                            title={m.editor_table_delete_column({ column: c + 1 })}
                                            disabled={table.header.length < 2}
                                            onclick={() => (table = deleteColumn(table, c))}
                                        >
                                            <Trash2Icon class="size-3.5" aria-hidden="true" />
                                        </button>
                                    </div>
                                </td>
                            {/each}
                        </tr>
                        <tr>
                            <th scope="row" class="px-1 text-left text-xs font-medium text-base-content/70">
                                {m.editor_table_header_row()}
                            </th>
                            {#each table.header as value, c (c)}
                                <td>{@render cell(0, c, value)}</td>
                            {/each}
                        </tr>
                    </thead>
                    <tbody>
                        {#each table.rows as row, r (r)}
                            <tr>
                                <td>
                                    <button
                                        type="button"
                                        class="btn btn-ghost btn-xs btn-square"
                                        aria-label={m.editor_table_delete_row({ row: r + 1 })}
                                        title={m.editor_table_delete_row({ row: r + 1 })}
                                        onclick={() => (table = deleteRow(table, r))}
                                    >
                                        <Trash2Icon class="size-3.5" aria-hidden="true" />
                                    </button>
                                </td>
                                {#each row as value, c (c)}
                                    <td>{@render cell(r + 1, c, value)}</td>
                                {/each}
                            </tr>
                        {/each}
                    </tbody>
                </table>
            </div>

            <div>
                <button
                    type="button"
                    class="btn btn-ghost btn-xs"
                    aria-expanded={showMarkdown}
                    aria-controls={previewId}
                    onclick={() => (showMarkdown = !showMarkdown)}
                >
                    {m.editor_table_show_markdown()}
                </button>
                <pre
                    id={previewId}
                    hidden={!showMarkdown}
                    class="mt-2 overflow-x-auto rounded-box border border-base-300 bg-base-200 p-3 font-mono text-xs">{serializeTable(table)}</pre>
            </div>
        </div>

        <footer class="flex flex-wrap items-center gap-2 border-t border-base-300 px-6 py-4">
            <span class="grow text-xs text-base-content/70">{m.editor_table_header_note()}</span>
            <button type="button" class="btn" onclick={() => close(false)}>{m.common_cancel()}</button>
            <button type="button" class="btn btn-primary" onclick={() => close(true)}>{confirmLabel}</button>
        </footer>
    </div>
</dialog>
