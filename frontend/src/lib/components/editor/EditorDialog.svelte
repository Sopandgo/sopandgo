<script lang="ts">
    import type { Component, Snippet } from 'svelte';
    import { CheckIcon, CopyIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * Shell of the editor's link and image dialogs: a native modal <dialog> like
     * ConfirmDialog (style guide → ConfirmDialog), shown while mounted. Its body is
     * a form, so Enter in a field runs `onsubmit` (the Insert button). Cancel,
     * Escape and the backdrop call `oncancel`; the caller restores the textarea.
     */
    let {
        title,
        icon: Icon,
        onsubmit,
        oncancel,
        copyText,
        children,
        actions
    }: {
        title: string;
        icon: Component;
        onsubmit: () => void;
        oncancel: () => void;
        /** The text Insert would write; a secondary Copy button puts it on the clipboard instead. */
        copyText?: string;
        children: Snippet;
        /** Buttons after Cancel; the submit button (`type="submit"`) is the only `btn-primary`. */
        actions: Snippet;
    } = $props();

    const uid = $props.id();
    let dialog = $state<HTMLDialogElement>();

    $effect(() => {
        if (dialog && !dialog.open) dialog.showModal();
    });

    let copied = $state(false);
    let copiedTimer: ReturnType<typeof setTimeout> | undefined;

    async function copy() {
        if (!copyText) return;
        try {
            await navigator.clipboard.writeText(copyText);
            copied = true;
            clearTimeout(copiedTimer);
            copiedTimer = setTimeout(() => (copied = false), 2000);
        } catch (err) {
            console.error('Copy failed', err);
        }
    }

    $effect(() => () => clearTimeout(copiedTimer));
</script>

<dialog
    bind:this={dialog}
    class="modal"
    aria-labelledby="{uid}-title"
    oncancel={(e) => {
        e.preventDefault();
        oncancel();
    }}
>
    <form
        method="dialog"
        class="modal-box flex max-h-[90vh] flex-col rounded-box border border-base-300 bg-base-100 shadow-overlay sm:max-w-xl"
        onsubmit={(e) => {
            e.preventDefault();
            onsubmit();
        }}
    >
        <h2 id="{uid}-title" class="flex items-center gap-2 text-lg font-semibold">
            <Icon class="size-5" aria-hidden="true" />
            {title}
        </h2>
        <div class="mt-4 min-h-0 space-y-4 overflow-y-auto text-sm">
            {@render children()}
        </div>
        <div class="modal-action flex-wrap">
            <button type="button" class="btn" onclick={oncancel}>{m.common_cancel()}</button>
            {#if copyText !== undefined}
                <button type="button" class="btn" title={m.editor_dialog_copy_title()} disabled={!copyText} onclick={copy}>
                    {#if copied}
                        <CheckIcon class="size-4" aria-hidden="true" />
                        <span role="status">{m.editor_dialog_copied()}</span>
                    {:else}
                        <CopyIcon class="size-4" aria-hidden="true" />
                        {m.editor_dialog_copy()}
                    {/if}
                </button>
            {/if}
            {@render actions()}
        </div>
    </form>
    <div class="modal-backdrop">
        <button type="button" tabindex="-1" aria-hidden="true" onclick={oncancel}></button>
    </div>
</dialog>
