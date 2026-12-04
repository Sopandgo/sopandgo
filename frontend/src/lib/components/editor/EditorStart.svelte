<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import { startsTyping } from '#lib/markdown/draftStart.js';
    import { FileUpIcon, LoaderCircleIcon, PenLineIcon, SparklesIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * Takes the empty textarea's place on an SOP's first version
     * (`showStartChoices`). The textarea stays in the form underneath, hidden.
     * Clicking into the box or typing a character starts typing.
     */
    let {
        onoutline,
        onimport,
        ontype
    }: {
        /** Fill the draft with the starter outline. */
        onoutline: () => void;
        /** A Word document was converted; fill the draft with its markdown. */
        onimport: (markdown: string) => void;
        /** Show the empty textarea and focus it, synchronously, so a pressed key lands in it. */
        ontype: () => void;
    } = $props();

    const titleId = $props.id();
    let docxInput = $state<HTMLInputElement>();
    let importing = $state(false);
    let importError = $state<string | null>(null);

    function chooseWordFile() {
        importError = null;
        docxInput?.click();
    }

    async function onDocxSelected(ev: Event) {
        const input = ev.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;

        importing = true;
        importError = null;
        try {
            const { importDocxToMarkdown } = await import('#lib/utils/importDocxToMarkdown.js');
            const { markdown } = await importDocxToMarkdown(file);
            onimport(markdown);
        } catch (e) {
            importError = e instanceof Error ? e.message : m.error_import_docx_failed();
        } finally {
            importing = false;
        }
    }

    function onKeydown(e: KeyboardEvent) {
        const onButton = (e.target as HTMLElement).closest('button') !== null;
        if (startsTyping(e, onButton)) ontype();
    }

    function onClick(e: MouseEvent) {
        if ((e.target as HTMLElement).closest('button, input')) return;
        ontype();
    }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
    role="group"
    aria-labelledby={titleId}
    class="flex min-h-[min(55vh,520px)] cursor-text flex-col items-center justify-center gap-5 rounded-field border border-base-content/20 bg-base-100 px-6 py-8 text-center"
    onclick={onClick}
    onkeydown={onKeydown}
>
    <div>
        <p id={titleId} class="font-semibold">{m.editor_start_title()}</p>
        <p class="mt-1 text-sm text-base-content/70">{m.editor_start_help()}</p>
    </div>

    <div class="grid w-full max-w-2xl grid-cols-1 gap-3 sm:grid-cols-3">
        <button
            type="button"
            class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-100 p-4 text-left hover:bg-base-200"
            onclick={onoutline}
        >
            <span class="flex items-center gap-2 font-medium"><SparklesIcon class="size-4" aria-hidden="true" />{m.editor_start_outline()}</span>
            <span class="text-xs text-base-content/70">{m.editor_start_outline_help()}</span>
        </button>
        <button
            type="button"
            class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-100 p-4 text-left hover:bg-base-200 disabled:opacity-70"
            disabled={importing}
            title={m.editor_import_title()}
            onclick={chooseWordFile}
        >
            <span class="flex items-center gap-2 font-medium">
                {#if importing}
                    <LoaderCircleIcon class="size-4 animate-spin" aria-hidden="true" />
                {:else}
                    <FileUpIcon class="size-4" aria-hidden="true" />
                {/if}
                {m.editor_import_word()}
            </span>
            <span class="text-xs text-base-content/70">{m.editor_start_word_help()}</span>
        </button>
        <button
            type="button"
            class="flex flex-col gap-1.5 rounded-box border border-base-300 bg-base-100 p-4 text-left hover:bg-base-200"
            onclick={ontype}
        >
            <span class="flex items-center gap-2 font-medium"><PenLineIcon class="size-4" aria-hidden="true" />{m.editor_start_typing()}</span>
            <span class="text-xs text-base-content/70">{m.editor_start_typing_help()}</span>
        </button>
    </div>

    <input
        bind:this={docxInput}
        type="file"
        class="sr-only"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onchange={onDocxSelected}
        aria-hidden="true"
        tabindex="-1"
    />

    {#if importError}
        <Alert type="warning" message={importError} compact class="w-full max-w-2xl text-left" />
    {/if}
</div>
