<script lang="ts">
    import { applyEdit } from '#lib/components/editor/applyEdit.js';
    import TableDialog from '#lib/components/editor/TableDialog.svelte';
    import { lineStartOffset } from '#lib/markdown/checks.js';
    import { insertBlock, type TextState } from '#lib/markdown/edits.js';
    import {
        finishTableEdit,
        rowBelowEdit,
        startTableEdit,
        tableSize,
        tidyTableEdit,
        type ExtraCells,
        type TableEditSession
    } from '#lib/markdown/tableEditor.js';
    import { emptyTable, serializeTable, tableAt, type Table } from '#lib/markdown/tables.js';
    import { PlusIcon, TableIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import { tick } from 'svelte';

    /*
     * Tables in the draft editor: the "cursor in table" bar under the toolbar and
     * the table dialog. Every change goes through `applyEdit` over the table's own
     * lines, so Ctrl+Z undoes it in one step and the rest of the text is untouched.
     */
    let { textarea }: { textarea: HTMLTextAreaElement | undefined } = $props();

    /** The table around the cursor, if any. */
    let current = $state<ReturnType<typeof tableAt>>(null);

    type DialogState =
        | {
              mode: 'edit';
              from: number;
              to: number;
              src: string;
              caret: [number, number];
              session: TableEditSession;
              table: Table;
              extras: ExtraCells[];
          }
        | { mode: 'insert'; state: TextState; table: Table };
    let dialog = $state<DialogState | null>(null);

    function track() {
        if (!textarea) return;
        current = tableAt(textarea.value, textarea.selectionStart);
    }

    $effect(() => {
        const el = textarea;
        if (!el) return;
        const events = ['keyup', 'click', 'input', 'focus', 'select'] as const;
        const onSelection = () => {
            if (document.activeElement === el) track();
        };
        for (const name of events) el.addEventListener(name, track);
        document.addEventListener('selectionchange', onSelection);
        track();
        return () => {
            for (const name of events) el.removeEventListener(name, track);
            document.removeEventListener('selectionchange', onSelection);
        };
    });

    /** Opens the dialog for the table at `offset`; false when there is none. */
    function editAt(offset: number): boolean {
        if (!textarea) return false;
        const found = tableAt(textarea.value, offset);
        if (!found) return false;
        const src = textarea.value.slice(found.from, found.to);
        const opened = startTableEdit(src);
        if (!opened) return false;
        dialog = {
            mode: 'edit',
            from: found.from,
            to: found.to,
            src,
            caret: [textarea.selectionStart, textarea.selectionEnd],
            ...opened
        };
        return true;
    }

    /**
     * The toolbar's "More options…": edits the table at the cursor, or inserts a
     * new one from the dialog.
     */
    export function open(state: TextState) {
        if (editAt(state.start)) return;
        const table = emptyTable(2, 3, (i) => m.editor_toolbar_table_column({ number: i + 1 }));
        dialog = { mode: 'insert', state, table };
    }

    /** Opens the dialog for the table on a 1-based line (a draft check's line). */
    export function openAtLine(line: number) {
        if (!textarea) return;
        editAt(lineStartOffset(textarea.value, line));
    }

    async function confirm(table: Table) {
        const d = dialog;
        dialog = null;
        await tick();
        if (!textarea || !d) return;
        textarea.focus();
        if (d.mode === 'insert') {
            applyEdit(textarea, insertBlock(d.state, serializeTable(table)));
        } else if (textarea.value.slice(d.from, d.to) === d.src) {
            const insert = finishTableEdit(d.session, table);
            if (insert === null) textarea.setSelectionRange(d.caret[0], d.caret[1]);
            else applyEdit(textarea, { from: d.from, to: d.to, insert, selectStart: d.from, selectEnd: d.from });
        }
        track();
    }

    async function cancel() {
        const d = dialog;
        dialog = null;
        await tick();
        if (!textarea) return;
        textarea.focus();
        if (d?.mode === 'edit') textarea.setSelectionRange(d.caret[0], d.caret[1]);
        else if (d) textarea.setSelectionRange(d.state.start, d.state.end);
    }

    function tidy() {
        if (!textarea) return;
        const edit = tidyTableEdit(textarea.value, textarea.selectionStart);
        if (!edit) return;
        textarea.focus();
        applyEdit(textarea, edit);
        track();
    }

    function rowBelow() {
        if (!textarea) return;
        const edit = rowBelowEdit(textarea.value, textarea.selectionStart);
        if (!edit) return;
        textarea.focus();
        applyEdit(textarea, edit);
        track();
    }
</script>

{#if current}
    {@const size = tableSize(current.table)}
    <div
        role="region"
        aria-label={m.editor_table_tools()}
        class="flex flex-wrap items-center gap-x-2 gap-y-1 border border-b-0 border-base-content/20 bg-base-100 px-2 py-1 text-xs"
    >
        <TableIcon class="size-4" aria-hidden="true" />
        <span class="font-semibold">{m.editor_toolbar_table()}</span>
        <span class="text-base-content/70">{m.editor_table_size(size)}</span>
        <span class="grow"></span>
        <button type="button" class="btn btn-xs" onclick={() => textarea && editAt(textarea.selectionStart)}>
            {m.editor_table_edit()}
        </button>
        <button type="button" class="btn btn-ghost btn-xs" title={m.editor_table_tidy_title()} onclick={tidy}>
            {m.editor_table_tidy()}
        </button>
        <button type="button" class="btn btn-ghost btn-xs gap-1" title={m.editor_table_row_below_title()} onclick={rowBelow}>
            <PlusIcon class="size-3.5" aria-hidden="true" />
            {m.editor_table_row_below()}
        </button>
    </div>
{/if}

{#if dialog}
    <TableDialog
        table={dialog.table}
        extras={dialog.mode === 'edit' ? dialog.extras : []}
        title={dialog.mode === 'edit' ? m.editor_table_edit_title() : m.editor_table_insert()}
        confirmLabel={dialog.mode === 'edit' ? m.editor_table_update() : m.editor_table_insert()}
        onconfirm={confirm}
        oncancel={cancel}
    />
{/if}
