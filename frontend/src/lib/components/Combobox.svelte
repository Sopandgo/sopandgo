<script lang="ts" module>
    export type { ComboboxOption } from '#lib/combobox.js';
</script>

<script lang="ts">
    import * as m from '#lib/paraglide/messages.js';
    import { matchOptions, type ComboboxOption } from '#lib/combobox.js';

    /*
     * Searchable single-select following the WAI-ARIA combobox pattern
     * (https://www.w3.org/WAI/ARIA/apg/patterns/combobox/): focus stays in the
     * input, Arrow keys move the active option, Enter selects, Escape closes and
     * restores the current selection. Typing never changes `value` by itself.
     */
    interface Props {
        label: string;
        /** Keep the label for screen readers only, e.g. in a toolbar where the placeholder says enough. */
        hideLabel?: boolean;
        options: ComboboxOption[];
        value?: string;
        placeholder?: string;
        /** First option, selects the empty value ("All …"). Leave out for a picker with no such entry. */
        allLabel?: string;
        /** Writes the selected value into a hidden input of this name, so it posts with a form. */
        name?: string;
        emptyLabel: string;
        clearLabel?: string;
        /** Maximum matches shown at once. */
        limit?: number;
        class?: string;
    }

    let {
        label,
        hideLabel = false,
        options,
        value = $bindable(''),
        placeholder,
        allLabel,
        name,
        emptyLabel,
        clearLabel,
        limit = 10,
        class: extraClass = ''
    }: Props = $props();

    const id = $props.id();
    const listId = `${id}-listbox`;

    let open = $state(false);
    let query = $state('');
    /** True once the user has typed since the list opened. */
    let searching = $state(false);
    let activeIndex = $state(0);

    const selected = $derived(options.find((o) => o.value === value));
    const selectedLabel = $derived(selected?.label ?? value);

    // Keep the input text in sync with the selection when it changes from outside.
    $effect(() => {
        if (!searching) query = selectedLabel;
    });

    const result = $derived(matchOptions(options, searching ? query : '', limit));
    const matches = $derived(result.shown);

    /** With `allLabel`, index 0 is the "all" entry and matches follow. */
    const entries = $derived<ComboboxOption[]>(
        allLabel === undefined ? matches : [{ value: '', label: allLabel }, ...matches]
    );
    const firstMatch = $derived(allLabel === undefined ? 0 : 1);

    let input = $state<HTMLInputElement>();

    /** Puts the cursor back in the field, e.g. after a form that used it was sent. */
    export function focus() {
        input?.focus();
    }

    function optionId(index: number) {
        return `${id}-option-${index}`;
    }

    function openList() {
        if (open) return;
        open = true;
        activeIndex = Math.max(0, entries.findIndex((e) => e.value === value));
    }

    function close() {
        open = false;
        searching = false;
        query = selectedLabel;
    }

    function choose(next: string) {
        value = next;
        searching = false;
        open = false;
        query = options.find((o) => o.value === next)?.label ?? next;
    }

    function onkeydown(event: KeyboardEvent) {
        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                if (!open) openList();
                else activeIndex = Math.min(activeIndex + 1, entries.length - 1);
                break;
            case 'ArrowUp':
                event.preventDefault();
                if (!open) openList();
                else activeIndex = Math.max(activeIndex - 1, 0);
                break;
            case 'Enter':
                if (open) {
                    event.preventDefault();
                    choose(entries[activeIndex]?.value ?? value);
                }
                break;
            case 'Escape':
                // First Escape closes the list; a second one clears the selection.
                if (open) {
                    event.preventDefault();
                    close();
                } else if (value) {
                    event.preventDefault();
                    choose('');
                }
                break;
        }
    }

    function oninput() {
        searching = true;
        open = true;
        activeIndex = matches.length > 0 ? firstMatch : 0;
    }

    function scrollActiveIntoView(node: HTMLElement, active: boolean) {
        const run = (isActive: boolean) => {
            if (isActive) node.scrollIntoView({ block: 'nearest' });
        };
        run(active);
        return { update: run };
    }
</script>

<div class="form-control w-full {extraClass}">
    <label class="label {hideLabel ? 'sr-only' : ''}" for={id}><span class="label-text text-xs">{label}</span></label>
    <div class="relative">
        <input
            {id}
            bind:this={input}
            class="input w-full {value ? 'pr-16' : ''}"
            role="combobox"
            autocomplete="off"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={open && entries.length > 0 ? optionId(activeIndex) : undefined}
            {placeholder}
            bind:value={query}
            onfocus={openList}
            onclick={openList}
            onblur={close}
            {oninput}
            {onkeydown}
        />

        {#if name}
            <input type="hidden" {name} {value} />
        {/if}

        {#if value}
            <button
                type="button"
                class="btn btn-ghost btn-xs absolute right-2 top-2"
                aria-label={clearLabel ?? m.common_clear()}
                onclick={() => choose('')}
            >
                {m.common_clear()}
            </button>
        {/if}

        <ul
            id={listId}
            role="listbox"
            aria-label={label}
            class="menu absolute z-20 mt-1 max-h-72 w-full flex-nowrap overflow-y-auto rounded-box border border-base-300 bg-base-100 shadow-overlay"
            hidden={!open}
        >
            {#each entries as entry, index (entry.value)}
                <!-- Keyboard selection is handled on the input (aria-activedescendant);
                     mousedown is prevented so the input keeps focus and blur does not close the list first. -->
                <!-- svelte-ignore a11y_click_events_have_key_events -->
                <li
                    id={optionId(index)}
                    role="option"
                    aria-selected={entry.value === value}
                    title={entry.label}
                    use:scrollActiveIntoView={open && index === activeIndex}
                    onmousedown={(e) => e.preventDefault()}
                    onclick={() => choose(entry.value)}
                >
                    <span
                        class="flex w-full items-center gap-2 rounded-field text-sm {entry.value === value ? 'bg-primary/10' : ''} {index === activeIndex ? 'outline-2 -outline-offset-2 outline-primary' : ''}"
                    >
                        <span class="flex min-w-0 flex-col">
                            <span class="truncate">{entry.label}</span>
                            {#if entry.description}
                                <span class="truncate text-xs text-base-content/70">{entry.description}</span>
                            {/if}
                        </span>
                        {#if entry.hint}
                            <span class="ml-auto shrink-0 text-xs text-base-content/70">{entry.hint}</span>
                        {/if}
                    </span>
                </li>
            {/each}
            {#if matches.length === 0}
                <li role="option" aria-disabled="true" aria-selected="false">
                    <span class="pointer-events-none text-sm text-base-content/70">{emptyLabel}</span>
                </li>
            {:else if result.total > matches.length}
                <li role="presentation" class="border-t border-base-300">
                    <span class="pointer-events-none text-xs text-base-content/70">
                        {m.combobox_more({ shown: String(matches.length), total: String(result.total) })}
                    </span>
                </li>
            {/if}
        </ul>
    </div>
</div>
