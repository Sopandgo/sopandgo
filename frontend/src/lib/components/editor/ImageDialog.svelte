<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import EditorDialog from '#lib/components/editor/EditorDialog.svelte';
    import { uploadDraftAsset } from '#lib/components/editor/uploadDraftAsset.js';
    import type { Edit, TextState } from '#lib/markdown/edits.js';
    import { imageDialogEdit, imageDialogStart, imageMarkdown } from '#lib/markdown/links.js';
    import type { SOPAsset } from '#lib/sdk/types.js';
    import { assetKind, assetUrl } from '#lib/sopAssets.js';
    import { ImageIcon, LoaderCircleIcon, UploadIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * Insert an uploaded image, or edit the one at the cursor
     * (docs/dev/architecture.md → Draft editor and preview). Mounted while open.
     * The caption becomes the alt text and the figure caption; an empty one
     * warns but doesn't block, as the server accepts it.
     */
    let {
        opened,
        fileName: preselected,
        assets = [],
        oninsert,
        oncancel
    }: {
        /** The text and selection the dialog was opened on. */
        opened: TextState;
        /** An uploaded image to select (sidebar Insert, a pasted screenshot). */
        fileName?: string;
        assets?: SOPAsset[];
        oninsert: (edit: (s: TextState) => Edit) => void;
        oncancel: () => void;
    } = $props();

    const uid = $props.id();

    // svelte-ignore state_referenced_locally
    const start = imageDialogStart(opened);
    // svelte-ignore state_referenced_locally
    let fileName = $state<string | null>(preselected ?? start.fileName);
    let caption = $state(start.caption);

    const images = $derived(assets.filter((a) => assetKind(a.file_name) === 'image'));
    const canInsert = $derived(fileName !== null);

    let uploadInput = $state<HTMLInputElement>();
    let uploading = $state(false);
    let uploadError = $state<string | null>(null);

    async function onUploadSelected(e: Event) {
        const input = e.currentTarget as HTMLInputElement;
        const file = input.files?.[0];
        input.value = '';
        if (!file) return;
        uploading = true;
        uploadError = null;
        const result = await uploadDraftAsset(file);
        uploading = false;
        if (result.ok) fileName = result.fileName;
        else uploadError = result.message;
    }

    function insert() {
        if (fileName === null) return;
        const value = { caption, fileName };
        oninsert((s) => imageDialogEdit(s, start, value.caption, value.fileName));
    }
</script>

<EditorDialog
    title={start.editing ? m.editor_image_title_edit() : m.editor_image_title_insert()}
    icon={ImageIcon}
    onsubmit={insert}
    {oncancel}
    copyText={fileName === null ? '' : imageMarkdown(caption, fileName)}
>
    <fieldset class="flex flex-col gap-1">
        <legend class="mb-1 font-medium">{m.editor_image_gallery()}</legend>
        <div class="grid max-h-64 grid-cols-2 gap-2 overflow-y-auto p-1 sm:grid-cols-3">
            {#each images as image (image.id)}
                <label
                    class="flex cursor-pointer flex-col gap-1.5 rounded-field border p-1.5 has-checked:border-primary has-checked:bg-primary/10 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary {fileName ===
                    image.file_name
                        ? ''
                        : 'border-base-300'}"
                >
                    <input type="radio" class="sr-only" name="{uid}-image" value={image.file_name} bind:group={fileName} />
                    <img src={assetUrl(image)} alt="" loading="lazy" class="h-20 w-full rounded-field bg-base-200 object-cover" />
                    <span class="truncate text-xs" title={image.file_name}>{image.file_name}</span>
                </label>
            {/each}
            <button
                type="button"
                class="flex min-h-28 flex-col items-center justify-center gap-1.5 rounded-field border border-dashed border-base-300 p-1.5 text-xs text-base-content/70 hover:bg-base-200"
                disabled={uploading}
                onclick={() => uploadInput?.click()}
            >
                {#if uploading}
                    <LoaderCircleIcon class="size-5 animate-spin" aria-hidden="true" />
                    {m.editor_image_uploading()}
                {:else}
                    <UploadIcon class="size-5" aria-hidden="true" />
                    {m.editor_image_upload()}
                {/if}
            </button>
        </div>
        <input
            bind:this={uploadInput}
            type="file"
            class="sr-only"
            accept="image/*"
            tabindex="-1"
            aria-hidden="true"
            onchange={onUploadSelected}
        />
    </fieldset>
    {#if uploadError}
        <Alert type="error" message={uploadError} compact />
    {/if}

    <div class="flex flex-col gap-1">
        <label for="{uid}-caption" class="font-medium">{m.editor_image_caption()}</label>
        <!-- svelte-ignore a11y_autofocus -->
        <input
            id="{uid}-caption"
            class="input w-full"
            bind:value={caption}
            autofocus={fileName !== null}
            aria-describedby="{uid}-caption-help"
        />
        <span id="{uid}-caption-help" class="text-xs text-base-content/70">{m.editor_image_caption_help()}</span>
        {#if caption.trim() === ''}
            <Alert type="warning" role="status" message={m.editor_image_caption_missing()} compact />
        {/if}
    </div>

    {#if fileName !== null}
        <p class="text-xs text-base-content/70">
            {m.editor_dialog_writes()} <code class="break-all text-base-content">{imageMarkdown(caption, fileName)}</code>
        </p>
    {/if}

    {#snippet actions()}
        <button type="submit" class="btn btn-primary" disabled={!canInsert}>
            {start.editing ? m.editor_image_update() : m.editor_image_insert()}
        </button>
    {/snippet}
</EditorDialog>
