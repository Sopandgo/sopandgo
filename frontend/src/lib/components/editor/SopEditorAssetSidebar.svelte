<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
    import { enhance } from '$app/forms';
    import { tick } from 'svelte';
    import { replaceDraft } from '#lib/markdown/replaceDraft.js';
    import {
        PaperclipIcon,
        CopyIcon,
        FileImageIcon,
        UploadIcon,
        LoaderCircleIcon,
        FileUpIcon
    } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';
    import { getLocale } from '#lib/paraglide/runtime.js';
    import type { SOPAsset } from '#lib/sdk/types.js';
    import type { ActionData } from '../../../routes/(app)/sops/[sop_id]/new/$types';

    let { assets = [], form, content = $bindable(''), textarea, onreplace, wordImport = true }: {
        assets?: SOPAsset[] | null;
        /** Show the Word card; hidden while the editor's start choices offer Word import. */
        wordImport?: boolean;
        form: ActionData;
        content?: string;
        /** The editor's textarea, so a Word import replaces the draft as one undoable step. */
        textarea?: HTMLTextAreaElement;
        /** Called after a Word document replaced the draft. */
        onreplace?: () => void;
    } = $props();

    let safeAssets = $derived(assets ?? []);

    let uploading = $state(false);
    let fileInput: HTMLInputElement;
    let docxInput: HTMLInputElement | undefined = $state();
    let importing = $state(false);
    let importError = $state<string | null>(null);
    /** A converted Word document waiting for the person to confirm the replace. */
    let pendingImport = $state<{ fileName: string; markdown: string } | null>(null);
    let confirmReplace = $state(false);

    /** An empty draft takes the import directly; a draft with text is replaced after asking. */
    const draftHasText = $derived(content.trim().length > 0);

    function copyToClipboard(text: string) {
        navigator.clipboard.writeText(text);
    }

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

            {#if form?.uploadError}
                <Alert type="error" message={form.uploadError} compact class="mb-2" />
            {/if}

            {#if safeAssets.length > 0}
                <ul class="flex flex-col gap-2 max-h-[400px] overflow-y-auto pr-1 custom-scrollbar">
                    {#each safeAssets as asset (asset.id)}
                        <li class="flex items-center justify-between p-2 rounded-lg hover:bg-base-200 group border border-transparent hover:border-base-300 transition-all">
                            <div class="flex items-center gap-3 overflow-hidden">
                                <div class="bg-base-200 p-2 rounded-md text-primary">
                                    <FileImageIcon class="w-5 h-5" />
                                </div>
                                <div class="flex flex-col min-w-0">
                                    <span class="font-medium text-sm truncate max-w-[150px]" title={asset.file_name}>
                                        {asset.file_name}
                                    </span>
                                    <span class="text-xs text-base-content/70 truncate">
                                        {new Date(asset.created_at).toLocaleDateString(getLocale())}
                                    </span>
                                </div>
                            </div>
                            
                            <button 
                                type="button"
                                class="btn btn-ghost btn-xs btn-square opacity-0 group-hover:opacity-100 transition-opacity"
                                title={m.editor_copy_link()}
                                onclick={() => copyToClipboard(`![${asset.file_name}](assets/${encodeURIComponent(asset.file_name)})`)}
                            >
                                <CopyIcon class="size-4" />
                            </button>
                        </li>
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
    
    <form 
        method="POST" 
        action="?/upload" 
        enctype="multipart/form-data"
        use:enhance={() => {
            uploading = true;
            return async ({ update }) => {
                await update();
                uploading = false;
                if (fileInput) fileInput.value = ''; 
            };
        }}
        class="hidden"
    >
        <input 
            bind:this={fileInput}
            type="file" 
            name="file" 
            accept="image/*,application/pdf"
            onchange={(e) => {
                 if (e.currentTarget.files?.length) {
                     e.currentTarget.form?.requestSubmit();
                 }
            }}
        />
    </form>
    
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
