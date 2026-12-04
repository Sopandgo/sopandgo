<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
    import ListRow from '#lib/components/ListRow.svelte';
    import { tick } from 'svelte';
    import { replaceDraft } from '#lib/components/editor/replaceDraft.js';
    import {
        PaperclipIcon,
        FileIcon,
        FileTextIcon,
        ImagePlusIcon,
        LinkIcon,
        UploadIcon,
        LoaderCircleIcon,
        FileUpIcon
    } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import type { SOPAsset } from '#lib/sdk/types.js';
    import { assetKind, assetUrl, usedAssetIds, type AssetKind } from '#lib/sopAssets.js';

    let {
        assets = [],
        content = $bindable(''),
        textarea,
        onreplace,
        oninsert,
        onupload,
        uploading = false,
        uploadError = null,
        wordImport = true
    }: {
        assets?: SOPAsset[] | null;
        /** Show the Word card; hidden while the editor's start choices offer Word import. */
        wordImport?: boolean;
        content?: string;
        /** The editor's textarea, so a Word import replaces the draft as one undoable step. */
        textarea?: HTMLTextAreaElement;
        /** Called after a Word document replaced the draft. */
        onreplace?: () => void;
        /**
         * A row's Insert (image) or Link (any other file) button. The page passes
         * its insert path (DraftEditor.insertAsset); without it the rows have no button.
         */
        oninsert?: (asset: SOPAsset) => void;
        /**
         * Uploads a chosen file (the page passes DraftEditor.upload, which paste and
         * drop use too). It does not submit a form, so typed fields keep their text.
         */
        onupload: (file: File) => unknown;
        /** An upload is running (from here, a paste or a drop). */
        uploading?: boolean;
        /** The last upload's error, from any of those. */
        uploadError?: string | null;
    } = $props();

    let safeAssets = $derived(assets ?? []);

    let fileInput: HTMLInputElement;

    function onFileChosen(input: HTMLInputElement) {
        const file = input.files?.[0];
        input.value = '';
        if (file) void onupload(file);
    }
    let docxInput: HTMLInputElement | undefined = $state();
    let importing = $state(false);
    let importError = $state<string | null>(null);
    /** A converted Word document waiting for the person to confirm the replace. */
    let pendingImport = $state<{ fileName: string; markdown: string } | null>(null);
    let confirmReplace = $state(false);

    /** An empty draft takes the import directly; a draft with text is replaced after asking. */
    const draftHasText = $derived(content.trim().length > 0);

    /** Files the draft already links to or shows, by id (same lookup as the preview). */
    const usedIds = $derived(usedAssetIds(content, safeAssets));

    const kindLabels: Record<AssetKind, () => string> = {
        image: m.editor_asset_kind_image,
        pdf: m.editor_asset_kind_pdf,
        other: m.editor_asset_kind_file
    };

    function openDocxPicker() {
        importError = null;
        docxInput?.click();
    }

    function putDraft(markdown: string) {
        if (textarea) replaceDraft(textarea, markdown);
        else content = markdown;
        onreplace?.();
    }

    async function confirmImport() {
        const pending = pendingImport;
        confirmReplace = false;
        if (!pending) return;
        // Let the dialog close and hand focus back before the textarea takes it
        await tick();
        putDraft(pending.markdown);
        pendingImport = null;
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
            if (content.trim().length > 0) {
                pendingImport = { fileName: file.name, markdown };
                confirmReplace = true;
            } else {
                putDraft(markdown);
            }
        } catch (e) {
            const msg = e instanceof Error ? e.message : m.error_import_docx_failed();
            importError = msg;
        } finally {
            importing = false;
        }
    }
</script>

<div class="flex flex-col gap-6">
    {#if wordImport}
    <Card>
        <div class="card-body p-4 gap-3">
            <h3 class="flex items-center gap-2 text-lg font-semibold">
                <FileUpIcon class="size-4" />
                {m.editor_import_word()}
            </h3>
            <p class="text-xs text-base-content/70">
                {m.editor_import_help()}
            </p>
            <input
                bind:this={docxInput}
                type="file"
                class="sr-only"
                accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onchange={onDocxSelected}
                aria-hidden="true"
                tabindex="-1"
            />
            <button
                type="button"
                class="btn btn-block"
                disabled={importing}
                title={m.editor_import_title()}
                onclick={openDocxPicker}
            >
                {#if importing}
                    <LoaderCircleIcon class="w-5 h-5 shrink-0 animate-spin text-base-content/70" />
                {:else}
                    <FileUpIcon class="w-5 h-5 shrink-0" />
                {/if}
                {draftHasText ? m.editor_replace_word() : m.editor_choose_docx()}
            </button>
            {#if importError}
                <Alert type="warning" message={importError} compact />
            {/if}
        </div>
    </Card>
    {/if}

    <Card>
        <div class="card-body p-4">
            <h3 class="flex items-center gap-2 text-lg font-semibold">
                <PaperclipIcon class="size-4" />
                {m.editor_assets()}
            </h3>
            
            <div class="divider my-1"></div>

            {#if uploadError}
                <Alert type="error" message={uploadError} compact class="mb-2" />
            {/if}

            {#if safeAssets.length > 0}
                <ul class="list -mx-4 max-h-[400px] overflow-y-auto">
                    {#each safeAssets as asset (asset.id)}
                        {@const kind = assetKind(asset.file_name)}
                        <ListRow
                            title={asset.file_name}
                            meta={`${kindLabels[kind]()} · ${usedIds.has(asset.id) ? m.editor_asset_used() : m.editor_asset_unused()}`}
                        >
                            {#snippet leading()}
                                {#if kind === 'image'}
                                    <img
                                        src={assetUrl(asset)}
                                        alt=""
                                        loading="lazy"
                                        class="size-10 rounded-field border border-base-300 bg-base-200 object-cover"
                                    />
                                {:else}
                                    <div
                                        class="flex size-10 items-center justify-center rounded-field bg-base-200 text-base-content/70"
                                        aria-hidden="true"
                                    >
                                        {#if kind === 'pdf'}
                                            <FileTextIcon class="size-5" />
                                        {:else}
                                            <FileIcon class="size-5" />
                                        {/if}
                                    </div>
                                {/if}
                            {/snippet}
                            {#snippet trailing()}
                                {#if oninsert}
                                    {#if kind === 'image'}
                                        <button
                                            type="button"
                                            class="btn btn-sm"
                                            aria-label={`${m.editor_asset_insert()} ${asset.file_name}`}
                                            title={m.editor_asset_insert_title()}
                                            onclick={() => oninsert(asset)}
                                        >
                                            <ImagePlusIcon class="size-4" aria-hidden="true" />
                                            {m.editor_asset_insert()}
                                        </button>
                                    {:else}
                                        <button
                                            type="button"
                                            class="btn btn-sm"
                                            aria-label={`${m.editor_asset_link()} ${asset.file_name}`}
                                            title={m.editor_asset_link_title()}
                                            onclick={() => oninsert(asset)}
                                        >
                                            <LinkIcon class="size-4" aria-hidden="true" />
                                            {m.editor_asset_link()}
                                        </button>
                                    {/if}
                                {/if}
                            {/snippet}
                        </ListRow>
                    {/each}
                </ul>
            {:else}
                <div class="text-center py-8 text-base-content/70">
                    <p class="text-sm">{m.editor_no_assets()}</p>
                    <p class="text-xs mt-1">{m.editor_no_assets_help()}</p>
                </div>
            {/if}

            <div class="divider my-1"></div>

            <button 
                type="button" 
                class="btn" 
                aria-label={m.editor_upload()}
                onclick={() => fileInput.click()}
                disabled={uploading}
            >
                {#if uploading}
                    <LoaderCircleIcon class="h-5 w-5 shrink-0 animate-spin" />
                {:else}
                    <UploadIcon class="h-5 w-5 shrink-0" />
                {/if}
                {m.editor_upload()}
            </button>
        </div>
    </Card>
    
    <input
        bind:this={fileInput}
        type="file"
        class="hidden"
        accept="image/*,application/pdf"
        aria-hidden="true"
        tabindex="-1"
        onchange={(e) => onFileChosen(e.currentTarget)}
    />
    
    <Alert type="info" role="note" class="text-sm">
        <strong>{m.editor_tip()}</strong> {m.editor_tip_body()}
    </Alert>

    <ConfirmDialog title={m.editor_replace_word_title()} bind:open={confirmReplace}>
        <Alert type="warning" message={m.editor_replace_word_body({ name: pendingImport?.fileName ?? '' })} />
        {#snippet confirm()}
            <button type="button" class="btn btn-error" onclick={confirmImport}>
                {m.editor_replace_draft()}
            </button>
        {/snippet}
    </ConfirmDialog>
</div>
