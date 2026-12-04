<script lang="ts">
    import { formattingHelpRows, helpTable, helpWords, type HelpRow } from '#lib/markdown/formattingHelp.js';
    import type { ToolbarAction } from '#lib/markdown/toolbar.js';
    import { CircleQuestionMarkIcon, XIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * "Formatting help" next to the view tabs: a non-modal popover listing what
     * you type, what you get, and a button that runs the toolbar action
     * (Table… and Link… open the toolbar's dialogs). Self-contained, no links out.
     * Escape closes it and returns focus to the button.
     */
    let { onrun }: { onrun: (action: ToolbarAction) => void } = $props();

    const id = $props.id();
    const rows: HelpRow[] = formattingHelpRows();
    const w = helpWords();
    let open = $state(false);
    let button = $state<HTMLButtonElement>();
    let wrapper = $state<HTMLElement>();

    function close(returnFocus: boolean) {
        open = false;
        if (returnFocus) button?.focus();
    }

    function onKeydown(e: KeyboardEvent) {
        if (open && e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close(true);
        }
    }

    function onFocusOut(e: FocusEvent) {
        const next = e.relatedTarget as Node | null;
        if (open && next && !wrapper?.contains(next)) close(false);
    }

    function onWindowPointerDown(e: PointerEvent) {
        if (open && !wrapper?.contains(e.target as Node)) close(false);
    }

    function insert(row: HelpRow) {
        close(false);
        onrun(row.action);
    }
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div bind:this={wrapper} class="relative shrink-0" onkeydown={onKeydown} onfocusout={onFocusOut}>
    <button
        bind:this={button}
        type="button"
        class="btn btn-ghost btn-sm"
        aria-expanded={open}
        aria-controls="{id}-panel"
        onclick={() => (open = !open)}
    >
        <CircleQuestionMarkIcon class="size-4" aria-hidden="true" />
        <span class="hidden sm:inline">{m.editor_help_button()}</span>
        <span class="sr-only sm:hidden">{m.editor_help_button()}</span>
    </button>

    <div
        id="{id}-panel"
        role="region"
        aria-labelledby="{id}-title"
        class="absolute right-0 top-full z-20 mt-2 w-[min(34rem,calc(100vw-2rem))] rounded-box border border-base-300 bg-base-100 text-left shadow-overlay {open ? '' : 'hidden'}"
    >
        <div class="flex items-center gap-2 border-b border-base-300 px-4 py-2">
            <h4 id="{id}-title" class="grow font-semibold">{m.editor_help_button()}</h4>
            <button
                type="button"
                class="btn btn-ghost btn-sm btn-square"
                aria-label={m.editor_help_close()}
                title={m.editor_help_close()}
                onclick={() => close(true)}
            >
                <XIcon class="size-4" aria-hidden="true" />
            </button>
        </div>

        <div class="max-h-[60vh] overflow-y-auto">
            <table class="w-full text-sm">
                <thead class="sr-only">
                    <tr>
                        <th scope="col">{m.editor_help_you_type()}</th>
                        <th scope="col">{m.editor_help_you_get()}</th>
                        <th scope="col">{m.editor_help_insert()}</th>
                    </tr>
                </thead>
                <tbody>
                    {#each rows as row (row.id)}
                        <tr class="border-b border-base-300 last:border-b-0 align-top">
                            <td class="px-4 py-2.5"><pre class="font-mono text-xs leading-5 whitespace-pre">{row.source}</pre></td>
                            <td class="px-2 py-2.5" id="{id}-{row.id}">
                                {#if row.id === 'heading'}
                                    <span class="text-lg font-semibold">{w.heading}</span>
                                {:else if row.id === 'bold'}
                                    <strong>{w.bold}</strong>
                                {:else if row.id === 'italic'}
                                    <em>{w.italic}</em>
                                {:else if row.id === 'numbered'}
                                    <ol class="list-decimal pl-5">
                                        <li>{w.steps[0]}</li>
                                        <li>{w.steps[1]}</li>
                                    </ol>
                                {:else if row.id === 'checklist'}
                                    <span class="flex items-center gap-2">
                                        <input type="checkbox" class="checkbox checkbox-xs" disabled aria-hidden="true" />{w.check}
                                    </span>
                                {:else if row.id === 'table'}
                                    <table class="text-xs">
                                        <thead>
                                            <tr>
                                                {#each helpTable.header as cell, i (i)}
                                                    <th class="border-b border-base-300 px-2 py-0.5 text-left">{cell}</th>
                                                {/each}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {#each helpTable.rows as cells, r (r)}
                                                <tr>
                                                    {#each cells as cell, i (i)}
                                                        <td class="px-2 py-0.5">{cell}</td>
                                                    {/each}
                                                </tr>
                                            {/each}
                                        </tbody>
                                    </table>
                                {:else if row.id === 'link'}
                                    <span class="link link-primary">{w.link}</span>
                                {:else if row.id === 'quote'}
                                    <span class="border-l-2 border-base-300 pl-2 text-base-content/70">{w.quote}</span>
                                {/if}
                            </td>
                            <td class="px-4 py-2 text-right">
                                <button
                                    type="button"
                                    class="btn btn-ghost btn-xs"
                                    aria-describedby="{id}-{row.id}"
                                    onclick={() => insert(row)}
                                >
                                    {row.id === 'table'
                                        ? m.editor_help_table()
                                        : row.id === 'link'
                                          ? m.editor_help_link()
                                          : m.editor_help_insert()}
                                </button>
                            </td>
                        </tr>
                    {/each}
                </tbody>
            </table>
        </div>

        <p class="border-t border-base-300 px-4 py-2.5 text-xs text-base-content/70">{m.editor_help_footer()}</p>
    </div>
</div>
