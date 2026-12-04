<script lang="ts">
    import type { PageData, ActionData } from './$types';
    import SopVersionEditor from '#lib/components/editor/SopVersionEditor.svelte';
    import SopEditorAssetSidebar from '#lib/components/editor/SopEditorAssetSidebar.svelte';
    import { NotebookPenIcon } from '@lucide/svelte';
    import IdBadge from '#lib/components/IdBadge.svelte';
  import Card from '#lib/components/Card.svelte';
  import CardPageHeading from '#lib/components/CardPageHeading.svelte';
  import * as m from '#lib/paraglide/messages.js';
    import { showStartChoices, type DraftVersion } from '#lib/markdown/draftStart.js';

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
    let draftTextarea = $state<HTMLTextAreaElement>();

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
</script>

<svelte:head>
    <title>{m.page_new_version()}</title>
</svelte:head>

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
        <div class="lg:col-span-2">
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
                bind:textarea={draftTextarea}
                {form}
            />
        </div>

        <div>
            <SopEditorAssetSidebar
                assets={data.assets ?? []}
                bind:content={documentContent}
                textarea={draftTextarea}
                wordImport={!startChoices}
                onreplace={() => (startedFrom = null)}
                {form}
            />
        </div>
    </div>
</div>
