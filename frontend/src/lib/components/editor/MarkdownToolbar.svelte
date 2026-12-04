<script lang="ts" module>
    import type { Component } from 'svelte';
    import type { TextState } from '#lib/markdown/edits.js';

    /**
     * A button a later feature adds to the toolbar (for example "Assets" in the
     * side-by-side view). Below `sm` it moves into the "More" menu unless `phone`.
     */
    export interface ToolbarExtraItem {
        id: string;
        label: string;
        icon: Component;
        onSelect: () => void;
        phone?: boolean;
        /** Shown only from `xl`, with its label, at the end of the row (never in "More"). */
        xlOnly?: boolean;
        /** The button opens a dialog (`aria-haspopup`). */
        opensDialog?: boolean;
    }

    /** Opens a dialog instead of inserting a template; gets the textarea's text and selection. */
    export type ToolbarDialogOpener = (state: TextState) => void;
</script>

<script lang="ts">
    import { onMount } from 'svelte';
    import { applyEdit } from '#lib/components/editor/applyEdit.js';
    import TableSizePicker from '#lib/components/editor/TableSizePicker.svelte';
    import ToolbarMenu from '#lib/components/editor/ToolbarMenu.svelte';
    import { continueList } from '#lib/markdown/edits.js';
    import { insertTableEdit, type TableSize } from '#lib/markdown/tableEditor.js';
    import {
        actionEdit,
        browserIsApple,
        headingChoices,
        keyAction,
        rovingIndex,
        shortcutKeys,
        shortcutLabel,
        toolbarGroups,
        type ToolbarAction,
        type ToolbarButtonId
    } from '#lib/markdown/toolbar.js';
    import {
        BoldIcon,
        ChevronDownIcon,
        CodeIcon,
        EllipsisIcon,
        HeadingIcon,
        ImageIcon,
        ItalicIcon,
        LinkIcon,
        ListChecksIcon,
        ListIcon,
        ListIndentDecreaseIcon,
        ListIndentIncreaseIcon,
        ListOrderedIcon,
        MinusIcon,
        StrikethroughIcon,
        TableIcon,
        TextQuoteIcon
    } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * Formatting toolbar above the draft textarea (style guide → Editor toolbar).
     * It only maps buttons and keys to `#lib/markdown/toolbar.ts` and applies the
     * resulting Edit with `applyEdit`, so Ctrl+Z undoes it. It also owns the
     * textarea's shortcuts (Ctrl/Cmd+B, I, K, ], [ and Enter in a list). Tab is
     * never taken.
     */
    let {
        textarea,
        controls,
        onlink,
        onimage,
        ontable,
        extraItems = []
    }: {
        textarea: HTMLTextAreaElement | undefined;
        /** The textarea's id, for `aria-controls`. */
        controls: string;
        /** Link button and Ctrl/Cmd+K. Without it, a link template is inserted. */
        onlink?: ToolbarDialogOpener;
        /** Image button. Without it, an image template is inserted. */
        onimage?: ToolbarDialogOpener;
        /**
         * The table dialog: the Table menu's "More options…" (hidden without it),
         * and `run('table')`. Without it, `run('table')` inserts a 3 × 3 table.
         */
        ontable?: ToolbarDialogOpener;
        extraItems?: ToolbarExtraItem[];
    } = $props();

    let apple = $state(false);
    let toolbar = $state<HTMLElement>();
    /** Roving tabindex: the one toolbar button that Tab reaches. */
    let activeId = $state('heading');

    const labels: Record<ToolbarAction | 'heading', () => string> = {
        heading: m.editor_toolbar_heading,
        heading2: m.editor_toolbar_section,
        heading3: m.editor_toolbar_subsection,
        heading4: m.editor_toolbar_minor_heading,
        normal: m.editor_toolbar_normal_text,
        bold: m.editor_toolbar_bold,
        italic: m.editor_toolbar_italic,
        strike: m.editor_toolbar_strike,
        bullet: m.editor_toolbar_bullet,
        ordered: m.editor_toolbar_numbered,
        task: m.editor_toolbar_checklist,
        quote: m.editor_toolbar_quote,
        outdent: m.editor_toolbar_outdent,
        indent: m.editor_toolbar_indent,
        link: m.editor_toolbar_link,
        image: m.editor_toolbar_image,
        table: m.editor_toolbar_table,
        code: m.editor_toolbar_code,
        divider: m.editor_toolbar_divider
    };

    const icons: Record<ToolbarButtonId, Component> = {
        heading: HeadingIcon,
        bold: BoldIcon,
        italic: ItalicIcon,
        strike: StrikethroughIcon,
        bullet: ListIcon,
        ordered: ListOrderedIcon,
        task: ListChecksIcon,
        quote: TextQuoteIcon,
        outdent: ListIndentDecreaseIcon,
        indent: ListIndentIncreaseIcon,
        link: LinkIcon,
        image: ImageIcon,
        table: TableIcon,
        code: CodeIcon,
        divider: MinusIcon
    };

    const headingSample: Record<string, string> = {
        heading2: 'text-lg font-semibold',
        heading3: 'text-base font-semibold',
        heading4: 'text-sm font-semibold',
        normal: 'text-sm'
    };

    function shortcutFor(action: ToolbarAction): string | null {
        const key = shortcutKeys[action];
        return key ? shortcutLabel(key, apple, m.editor_key_ctrl()) : null;
    }

    function titleFor(action: ToolbarAction): string {
        const shortcut = shortcutFor(action);
        const label = labels[action]();
        return shortcut ? m.editor_toolbar_shortcut({ label, shortcut }) : label;
    }

    function currentState(el: HTMLTextAreaElement): TextState {
        return { text: el.value, start: el.selectionStart, end: el.selectionEnd };
    }

    /**
     * Runs a toolbar action on the textarea and leaves focus there with the
     * selection the Edit asks for. Exported for features that insert from
     * elsewhere (for example the formatting help).
     */
    export function run(action: ToolbarAction) {
        if (!textarea) return;
        const state = currentState(textarea);
        const opener = action === 'link' ? onlink : action === 'image' ? onimage : action === 'table' ? ontable : undefined;
        if (opener) {
            opener(state);
            return;
        }
        textarea.focus();
        applyEdit(
            textarea,
            actionEdit(state, action, {
                linkText: m.editor_toolbar_link_text(),
                imageCaption: m.editor_toolbar_image_caption(),
                tableColumn: (n) => m.editor_toolbar_table_column({ number: n })
            })
        );
    }

    /** Inserts an empty table of the size chosen in the Table menu's picker. */
    function insertTable(size: TableSize) {
        if (!textarea) return;
        const state = currentState(textarea);
        textarea.focus();
        applyEdit(textarea, insertTableEdit(state, size, (n) => m.editor_toolbar_table_column({ number: n })));
    }

    // Shortcuts and list continuation on the textarea itself.
    $effect(() => {
        const el = textarea;
        if (!el) return;
        const onKeydown = (e: KeyboardEvent) => {
            if (e.defaultPrevented) return;
            const action = keyAction(e, apple);
            if (action === null) return;
            if (action === 'enter') {
                // 229: a key that an input method (IME) is still composing.
                if (e.keyCode === 229) return;
                const edit = continueList(currentState(el));
                if (!edit) return;
                e.preventDefault();
                applyEdit(el, edit);
                return;
            }
            e.preventDefault();
            run(action);
        };
        el.addEventListener('keydown', onKeydown);
        return () => el.removeEventListener('keydown', onKeydown);
    });

    /** Toolbar buttons that are shown right now (some hide on a phone), in order. */
    function rovingButtons(): HTMLElement[] {
        if (!toolbar) return [];
        return [...toolbar.querySelectorAll<HTMLElement>('[data-toolbar-item]')].filter(
            (el) => el.getClientRects().length > 0
        );
    }

    function onToolbarKeydown(e: KeyboardEvent) {
        const target = e.target as HTMLElement;
        if (!target.dataset.toolbarItem) return;
        const list = rovingButtons();
        const next = rovingIndex(list.indexOf(target), e.key, list.length);
        if (next === null) return;
        e.preventDefault();
        list[next].focus();
    }

    function onToolbarFocusIn(e: FocusEvent) {
        const id = (e.target as HTMLElement).dataset?.toolbarItem;
        if (id) activeId = id;
    }

    /** Keeps a Tab stop when the active button is hidden (the window got narrower). */
    function keepTabStop() {
        const list = rovingButtons();
        if (list.length > 0 && !list.some((el) => el.dataset.toolbarItem === activeId)) {
            activeId = list[0].dataset.toolbarItem ?? 'heading';
        }
    }

    onMount(() => {
        apple = browserIsApple();
    });

    const tab = (id: string) => (activeId === id ? 0 : -1);
    const moreItems = $derived([
        ...toolbarGroups.flat().filter((i) => !i.phone && i.id !== 'heading'),
        ...extraItems.filter((i) => !i.phone && !i.xlOnly)
    ]);
</script>

<svelte:window onresize={keepTabStop} />

{#snippet menuRow(label: string, Icon: Component, shortcut: string | null, onSelect: () => void, close: () => void)}
    <li role="none">
        <button
            type="button"
            role="menuitem"
            tabindex="-1"
            class="flex justify-between gap-6"
            onclick={() => {
                close();
                onSelect();
            }}
        >
            <span class="flex items-center gap-2"><Icon class="size-4" aria-hidden="true" />{label}</span>
            {#if shortcut}<span class="text-xs text-base-content/70">{shortcut}</span>{/if}
        </button>
    </li>
{/snippet}

<div
    bind:this={toolbar}
    role="toolbar"
    aria-label={m.editor_toolbar_label()}
    aria-controls={controls}
    aria-orientation="horizontal"
    tabindex="-1"
    class="flex flex-nowrap items-center gap-0.5 rounded-t-field border border-b-0 border-base-content/20 bg-base-200 p-1 sm:flex-wrap"
    onkeydown={onToolbarKeydown}
    onfocusin={onToolbarFocusIn}
>
    {#each toolbarGroups as group, g (g)}
        {#if g > 0}
            <span class="mx-1 hidden h-5 w-px bg-base-300 sm:block" aria-hidden="true"></span>
        {/if}
        {#each group as item (item.id)}
            {#if item.id === 'heading'}
                <ToolbarMenu
                    itemId="heading"
                    label={labels.heading()}
                    tabindex={tab('heading')}
                    buttonClass="gap-1 px-2 max-sm:w-8 max-sm:px-0"
                >
                    {#snippet trigger()}
                        <HeadingIcon class="size-4" aria-hidden="true" />
                        <span class="hidden sm:inline">{labels.heading()}</span>
                        <ChevronDownIcon class="hidden size-4 sm:block" aria-hidden="true" />
                    {/snippet}
                    {#snippet children(close)}
                        {#each headingChoices as choice (choice.action)}
                            <li role="none">
                                <button
                                    type="button"
                                    role="menuitem"
                                    tabindex="-1"
                                    class="flex items-baseline justify-between gap-6"
                                    onclick={() => {
                                        close();
                                        run(choice.action);
                                    }}
                                >
                                    <span class={headingSample[choice.action]}>{labels[choice.action]()}</span>
                                    <span class="font-mono text-xs text-base-content/70" aria-hidden="true">{choice.marker}</span>
                                </button>
                            </li>
                        {/each}
                    {/snippet}
                </ToolbarMenu>
            {:else if item.id === 'table'}
                <ToolbarMenu
                    itemId="table"
                    label={labels.table()}
                    tabindex={tab('table')}
                    popup="dialog"
                    buttonClass="btn-square"
                >
                    {#snippet trigger()}
                        <TableIcon class="size-4" aria-hidden="true" />
                    {/snippet}
                    {#snippet children(close)}
                        <TableSizePicker
                            onpick={(size) => {
                                close();
                                insertTable(size);
                            }}
                            onmore={ontable && textarea
                                ? () => {
                                      close();
                                      if (textarea) ontable?.(currentState(textarea));
                                  }
                                : undefined}
                        />
                    {/snippet}
                </ToolbarMenu>
            {:else}
                {@const Icon = icons[item.id]}
                {@const action = item.id}
                <button
                    type="button"
                    class="btn btn-ghost btn-sm btn-square {item.phone ? '' : 'hidden sm:inline-flex'}"
                    aria-label={labels[action]()}
                    title={titleFor(action)}
                    tabindex={tab(item.id)}
                    data-toolbar-item={item.id}
                    onclick={() => run(action)}
                >
                    <Icon class="size-4" aria-hidden="true" />
                </button>
            {/if}
        {/each}
    {/each}

    {#if extraItems.some((i) => !i.xlOnly)}
        <span class="mx-1 hidden h-5 w-px bg-base-300 sm:block" aria-hidden="true"></span>
    {/if}
    {#each extraItems as extra (extra.id)}
        {@const Icon = extra.icon}
        {#if extra.xlOnly}
            <button
                type="button"
                class="btn btn-ghost btn-sm hidden gap-1 px-2 xl:ml-auto xl:inline-flex"
                aria-haspopup={extra.opensDialog ? 'dialog' : undefined}
                tabindex={tab(extra.id)}
                data-toolbar-item={extra.id}
                onclick={extra.onSelect}
            >
                <Icon class="size-4" aria-hidden="true" />
                {extra.label}
            </button>
        {:else}
            <button
                type="button"
                class="btn btn-ghost btn-sm btn-square {extra.phone ? '' : 'hidden sm:inline-flex'}"
                aria-label={extra.label}
                aria-haspopup={extra.opensDialog ? 'dialog' : undefined}
                title={extra.label}
                tabindex={tab(extra.id)}
                data-toolbar-item={extra.id}
                onclick={extra.onSelect}
            >
                <Icon class="size-4" aria-hidden="true" />
            </button>
        {/if}
    {/each}

    <ToolbarMenu
        itemId="more"
        label={m.editor_toolbar_more()}
        tabindex={tab('more')}
        align="end"
        class="ml-auto sm:hidden"
        buttonClass="btn-square"
    >
        {#snippet trigger()}
            <EllipsisIcon class="size-4" aria-hidden="true" />
        {/snippet}
        {#snippet children(close)}
            {#each moreItems as more (more.id)}
                {#if 'onSelect' in more}
                    {@render menuRow(more.label, more.icon, null, more.onSelect, close)}
                {:else}
                    {@const action = more.id as ToolbarAction}
                    {@render menuRow(labels[action](), icons[more.id], shortcutFor(action), () => run(action), close)}
                {/if}
            {/each}
        {/snippet}
    </ToolbarMenu>
</div>
