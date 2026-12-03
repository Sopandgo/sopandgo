<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
    import { enhance } from '$app/forms';
    import { tick } from 'svelte';
    import MarkdownRenderer from '#lib/components/MarkdownRenderer.svelte';
    import type { SOPAsset, SOPVersionStatus } from '#lib/sdk/types.js';
    import { hasOwnEdits, type DraftVersion } from '#lib/markdown/draftStart.js';
    import { replaceDraft } from '#lib/markdown/replaceDraft.js';
    import { EyeIcon, FilePenIcon, LoaderCircleIcon, RocketIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    interface FormResult {
        content?: string;
        change_summary?: string;
        message?: string;
        ok?: boolean;
    }

    let {
        sopId,
        form,
        assets = [],
        newer = null,
        baseLoadFailed = false,
        content = $bindable(''),
        startedFrom = $bindable(null),
        textarea = $bindable()
    }: {
        sopId: string;
        form: FormResult | null;
        assets?: SOPAsset[];
        /** A newer unpublished version the person may start from instead. */
        newer?: DraftVersion | null;
        /** The current version's text could not be loaded; the draft starts empty. */
        baseLoadFailed?: boolean;
        content?: string;
        /** The version the text came from, shown under "What changed". */
        startedFrom?: DraftVersion | null;
        textarea?: HTMLTextAreaElement;
    } = $props();

    const statusLabels: Record<SOPVersionStatus, () => string> = {
        draft: m.status_draft,
        rc: m.status_rc,
        published: m.status_published,
        rejected: m.status_rejected,
        superseded: m.status_superseded
    };
    const statusLabel = (status: SOPVersionStatus) => (statusLabels[status] ?? m.status_unclear)();

    /** Offer the newer version only while the draft still starts from the published one. */
    const offerNewer = $derived(newer && startedFrom && startedFrom.id !== newer.id ? newer : null);
    let confirmSwitch = $state(false);

    function startFromNewer() {
        if (!offerNewer) return;
        if (hasOwnEdits(content, startedFrom?.content ?? null)) {
            confirmSwitch = true;
            return;
        }
        switchTo(offerNewer);
    }

    async function switchTo(version: DraftVersion) {
        confirmSwitch = false;
        // Let the dialog close and hand focus back before the textarea takes it
        await tick();
        if (textarea) replaceDraft(textarea, version.content);
        else content = version.content;
        startedFrom = version;
    }

    let publishing = $state(false);
    let changeSummary = $derived(form?.change_summary ?? '');
    
    let previewContent = $state('');
    /** Switch between markdown source and rendered preview (full width of the editor card) */
    let editorTab = $state<'edit' | 'preview'>('edit');

    // This effect handles both the initial load AND subsequent form errors
    $effect(() => {
        if (form?.content) {
            content = form.content;
            previewContent = form.content;
        }
    });

    const PREVIEW_DEBOUNCE_MS = 200;

    $effect(() => {
        const next = content;
        const id = setTimeout(() => {
            previewContent = next;
        }, PREVIEW_DEBOUNCE_MS);
        return () => clearTimeout(id);
    });
</script>

<div class="h-full">
    {#if form?.message}
        <Alert type="error" message={form.message} class="mb-6 text-sm" />
    {/if}

    <Card class="h-full">
    <form 
        method="POST" 
        action="?/publish" 
        class="h-full"
        use:enhance={() => {
            publishing = true;
            return async ({ update }) => {
                await update();
                publishing = false;
            };
        }}
    >
        <div class="card-body gap-4 flex flex-col h-full min-h-0">
            <h3 class="flex items-center gap-2 text-lg font-semibold shrink-0">
                <FilePenIcon class="size-4" />
                {m.editor_document()}
            </h3>

            <label class="form-control w-full shrink-0">
                <span class="label-text font-medium">{m.editor_what_changed()}</span>
                <input
                    id="change_summary"
                    name="change_summary"
                    bind:value={changeSummary}
                    class="input w-full"
                    maxlength="500"
                    required
                    placeholder={m.editor_change_placeholder()}
                />
                <span class="label-text-alt text-base-content/70 pt-1">
                    {m.editor_change_help()}
                </span>
                {#if startedFrom}
                    <span class="text-xs text-base-content/70 pt-1">
                        {m.editor_based_on({ version: startedFrom.version, status: statusLabel(startedFrom.status) })}
                    </span>
                {/if}
            </label>

            {#if baseLoadFailed}
                <Alert type="warning" message={m.editor_base_load_failed()} class="shrink-0" />
            {:else if offerNewer && startedFrom}
                <Alert type="info" role="note" class="shrink-0">
                    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <span>
                            {m.editor_newer_version({
                                base: startedFrom.version,
                                version: offerNewer.version,
                                status: statusLabel(offerNewer.status)
                            })}
                        </span>
                        <button type="button" class="btn btn-sm" onclick={startFromNewer}>
                            {m.editor_start_from_version({ version: offerNewer.version })}
                        </button>
                    </div>
                </Alert>
            {/if}

            <div role="tablist" class="tabs tabs-boxed w-full shrink-0" aria-label={m.editor_view()}>
                <button
                    type="button"
                    role="tab"
                    aria-selected={editorTab === 'edit'}
                    id="sop-editor-tab-edit"
                    class="tab gap-1.5 grow sm:grow-0 {editorTab === 'edit' ? 'tab-active' : ''}"
                    onclick={() => (editorTab = 'edit')}
                >
                    <FilePenIcon class="w-4 h-4 shrink-0" />
                    {m.editor_edit()}
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={editorTab === 'preview'}
                    id="sop-editor-tab-preview"
                    class="tab gap-1.5 grow sm:grow-0 {editorTab === 'preview' ? 'tab-active' : ''}"
                    onclick={() => (editorTab = 'preview')}
                >
                    <EyeIcon class="w-4 h-4 shrink-0" />
                    {m.editor_preview()}
                </button>
            </div>

            <div class="flex flex-col flex-grow min-h-0 w-full">
                <div
                    class="form-control flex flex-col w-full flex-grow min-h-0 {editorTab === 'edit' ? '' : 'hidden'}"
                    role="tabpanel"
                    aria-labelledby="sop-editor-tab-edit"
                    id="sop-editor-panel-edit"
                >
                    <textarea 
                        bind:this={textarea}
                        id="content"
                        name="content" 
                        bind:value={content}
                        class="textarea w-full font-mono flex-grow min-h-[min(55vh,520px)] text-sm leading-relaxed" 
                        placeholder={m.editor_placeholder()}
                        required
                    ></textarea>
                    
                    <div class="label pt-2">
                        <span class="label-text-alt text-base-content/70">
                            {m.editor_asset_hint()} <code>![Alt Text](assets/filename.png)</code>
                        </span>
                    </div>
                </div>

                <div
                    class="flex flex-col flex-grow min-h-0 border border-base-300 rounded-box bg-base-100 overflow-hidden {editorTab === 'preview' ? '' : 'hidden'}"
                    role="tabpanel"
                    aria-labelledby="sop-editor-tab-preview"
                    id="sop-editor-panel-preview"
                >
                    <div
                        class="text-sm font-medium text-base-content/70 px-4 py-2 border-b border-base-300 bg-base-200 shrink-0"
                    >
                        {m.editor_preview()}
                    </div>
                    <div
                        class="p-4 overflow-y-auto flex-grow min-h-[min(55vh,520px)]"
                        role="region"
                        aria-label={m.editor_preview_region()}
                        tabindex="-1"
                    >
                        {#if !previewContent.trim()}
                            <p class="text-sm text-base-content/70 italic">
                                {m.editor_preview_empty()}
                            </p>
                        {:else}
                            <MarkdownRenderer content={previewContent} {assets} />
                        {/if}
                    </div>
                </div>
            </div>

            <div class="card-actions justify-end mt-auto pt-4 border-t border-base-300">
                <a href={`/sops/${sopId}`} class="btn btn-ghost">{m.common_cancel()}</a>
                <button type="submit" class="btn min-w-[150px] flex items-center justify-center gap-2" disabled={publishing}>
                    {#if publishing}
                        <LoaderCircleIcon class="animate-spin w-4 h-4 mr-2"/>
                    {/if}
                    <RocketIcon class="w-5 h-5" />
                    {m.editor_publish()}
                </button>
            </div>
        </div>
    </form>
    </Card>

    {#if offerNewer}
        {@const version = offerNewer}
        <ConfirmDialog title={m.editor_switch_title({ version: version.version })} bind:open={confirmSwitch}>
            <Alert type="warning" message={m.editor_switch_body({ version: version.version })} />
            {#snippet confirm()}
                <button type="button" class="btn btn-error" onclick={() => switchTo(version)}>
                    {m.editor_replace_draft()}
                </button>
            {/snippet}
        </ConfirmDialog>
    {/if}
</div>
