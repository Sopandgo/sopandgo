<script lang="ts">
    import type { PageData, ActionData } from './$types';
    import SopVersionEditor from '#lib/components/editor/SopVersionEditor.svelte';
    import SopEditorAssetSidebar from '#lib/components/editor/SopEditorAssetSidebar.svelte';
    import type { ToolbarExtraItem } from '#lib/components/editor/MarkdownToolbar.svelte';
    import { NotebookPenIcon, PaperclipIcon, XIcon } from '@lucide/svelte';
    import { MediaQuery } from 'svelte/reactivity';
    import IdBadge from '#lib/components/IdBadge.svelte';
  import Card from '#lib/components/Card.svelte';
  import CardPageHeading from '#lib/components/CardPageHeading.svelte';
  import * as m from '#lib/paraglide/messages.js';
    import { showStartChoices, type DraftVersion } from '#lib/markdown/draftStart.js';
    import { sideBySideMediaQuery, type EditorTab } from '#lib/editorView.js';
    import { DraftEditor } from '#lib/components/editor/draftEditor.svelte.js';
    import { uploadDraftAsset } from '#lib/components/editor/uploadDraftAsset.js';
    import type { SOPAsset } from '#lib/sdk/types.js';

    let { data, form }: { data: PageData, form: ActionData } = $props();

    /**
     * Shared with editor and sidebar so Word import updates the draft textarea.
     * Set once: a failed publish keeps the person's text; otherwise the draft
     * starts from the current version. `load` re-runs after an upload, and must
     * not load the base over the person's edits, so there is no effect here.
     */
    // svelte-ignore state_referenced_locally
    let documentContent = $state(form?.content ?? data.base?.content ?? '');
    /** The version the text came from; null for an empty start or after a Word import. */
    // svelte-ignore state_referenced_locally
    let startedFrom = $state<DraftVersion | null>(data.base);
    /**
     * The insert path: the editor binds its textarea here; the sidebar inserts
     * through it. Uploads (sidebar button, paste, drop) go through it too, so
     * they share the sidebar's error alert.
     */
    const editor = new DraftEditor({ upload: uploadDraftAsset });

    /** An SOP's first version offers start choices (outline, Word, typing) while the draft is empty. */
    let startedTyping = $state(false);
    const startChoices = $derived(
        showStartChoices({
            firstVersion: data.sop.latest_version === null,
            content: documentContent,
            submitted: form && 'content' in form ? form.content : undefined,
            startedTyping
        })
    );

    /**
     * Side by side (from xl only, remembered in the `editor_view` cookie): the
     * editor takes the full width and the sidebar moves into a drawer. Every
     * class that does this is `xl:`, so nothing changes below xl.
     */
    // svelte-ignore state_referenced_locally
    let editorTab = $state<EditorTab>(data.editorView);
    const split = $derived(editorTab === 'split');
    const wide = new MediaQuery(sideBySideMediaQuery, true);
    let assetDrawer = $state<HTMLDialogElement>();

    const assetCount = $derived((data.assets ?? []).length);
    const toolbarItems = $derived<ToolbarExtraItem[]>(
        split
            ? [
                  {
                      id: 'assets',
                      label: m.editor_assets_count({ count: assetCount }),
                      icon: PaperclipIcon,
                      onSelect: () => assetDrawer?.showModal(),
                      xlOnly: true,
                      opensDialog: true
                  }
              ]
            : []
    );

    // Below xl the sidebar is back in the page, so the drawer must not stay open.
    $effect(() => {
        if (!wide.current) assetDrawer?.close();
    });

    /**
     * A sidebar row's Insert / Link. The drawer is a modal: while it is open the
     * textarea is inert, so close it before the editor inserts (native undo needs focus).
     */
    function insertAsset(asset: SOPAsset) {
        assetDrawer?.close();
        void editor.insertAsset(asset.file_name);
    }
</script>

<svelte:head>
    <title>{m.page_new_version()}</title>
</svelte:head>

<!-- One declaration for the grid column and the drawer, so both get the same props. -->
{#snippet assetSidebar()}
    <SopEditorAssetSidebar
        assets={data.assets ?? []}
        bind:content={documentContent}
        textarea={editor.textarea}
        oninsert={insertAsset}
        wordImport={!startChoices}
        onreplace={() => (startedFrom = null)}
        onupload={(file) => editor.upload(file)}
        uploading={editor.uploading > 0}
        uploadError={editor.uploadError}
    />
{/snippet}

<div class="flex flex-col gap-6">
    <Card>
        <div class="card-body">
            <CardPageHeading>
                <NotebookPenIcon class="w-8 h-8" />
                {data.sop.title}
            </CardPageHeading>

            <div class="flex items-center gap-2 text-base-content/70">
                <span class="text-sm font-medium">{m.sops_new_draft()}</span>
                <IdBadge id={data.sop.id} />
            </div>
        </div>
    </Card>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-8">
        <div class="lg:col-span-2 {split ? 'xl:col-span-3' : ''}">
            <SopVersionEditor
                sopId={data.sop.id}
                sopTitle={data.sop.title}
                assets={data.assets ?? []}
                newer={data.newer}
                baseLoadFailed={data.baseLoadFailed}
                {startChoices}
                onstarttyping={() => (startedTyping = true)}
                bind:content={documentContent}
                bind:startedFrom
                bind:textarea={editor.textarea}
                {editor}
                bind:editorTab
                {toolbarItems}
                {form}
            />
        </div>

        <div class={split ? 'xl:hidden' : ''}>
            {@render assetSidebar()}
        </div>
    </div>
</div>

{#if split}
    <!-- Native modal dialog: focus stays inside while open, Escape closes it. -->
    <dialog
        bind:this={assetDrawer}
        class="modal modal-end"
        aria-label={m.editor_assets()}
    >
        <div class="modal-box w-[26rem] max-w-[90vw] border-l border-base-300 bg-base-100 p-4 shadow-overlay">
            <div class="mb-2 flex justify-end">
                <form method="dialog">
                    <button
                        type="submit"
                        class="btn btn-ghost btn-sm btn-square"
                        aria-label={m.editor_assets_close()}
                        title={m.editor_assets_close()}
                    >
                        <XIcon class="size-4" aria-hidden="true" />
                    </button>
                </form>
            </div>
            {@render assetSidebar()}
        </div>
        <form method="dialog" class="modal-backdrop">
            <button type="submit" tabindex="-1">{m.editor_assets_close()}</button>
        </form>
    </dialog>
{/if}
