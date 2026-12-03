<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import { enhance } from '$app/forms';
    import MarkdownRenderer from '#lib/components/MarkdownRenderer.svelte';
    import DraftChecks from '#lib/components/editor/DraftChecks.svelte';
    import { checkDraft, lineStartOffset, type Check, type CheckDraftOptions } from '#lib/markdown/checks.js';
    import { tick } from 'svelte';
    import type { SOPAsset } from '#lib/sdk/types.js';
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
        sopTitle = '',
        outlineHints = [],
        content = $bindable('')
    }: {
        sopId: string;
        form: FormResult | null;
        assets?: SOPAsset[];
        /** Shown above the editor; draft checks warn when the first heading repeats it. */
        sopTitle?: string;
        /** Starter-outline hints that should not be published (filled in by the outline start). */
        outlineHints?: string[];
        content?: string;
    } = $props();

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

    let textarea = $state<HTMLTextAreaElement | null>(null);
    let draftChecks = $state<ReturnType<typeof DraftChecks> | null>(null);
    let checks = $state<Check[]>([]);
    let checksExpanded = $state(false);
    /** Set when Publish was stopped in the browser; cleared once nothing blocks any more. */
    let publishStopped = $state(false);
    const blockingCount = $derived(checks.filter((c) => c.level === 'block').length);
    const showStoppedAlert = $derived(publishStopped && blockingCount > 0);

    /*
     * Draft checks are advisory: the server validates every draft. A bug here must
     * never stop a Publish the server would accept, so a failure means "no checks".
     */
    function runChecks(text: string, options: CheckDraftOptions = { assets, sopTitle, outlineHints }): Check[] {
        try {
            return checkDraft(text, options);
        } catch (err) {
            console.error('Draft checks failed', err);
            return [];
        }
    }

    // One debounce for the preview and the checks. Checks run only on the Edit tab,
    // and again when the uploaded files change.
    $effect(() => {
        const next = content;
        const checkNow = editorTab === 'edit';
        const options: CheckDraftOptions = { assets, sopTitle, outlineHints };
        const id = setTimeout(() => {
            previewContent = next;
            if (checkNow) checks = runChecks(next, options);
        }, PREVIEW_DEBOUNCE_MS);
        return () => clearTimeout(id);
    });

    async function goToLine(check: Check) {
        editorTab = 'edit';
        await tick();
        if (!textarea) return;
        const offset = lineStartOffset(textarea.value, check.line);
        textarea.focus();
        textarea.setSelectionRange(offset, offset);
        // Bring the line into view (approximate when long lines wrap).
        const lineHeight = parseFloat(getComputedStyle(textarea).lineHeight) || 20;
        textarea.scrollTop = Math.max(0, (check.line - 1) * lineHeight - textarea.clientHeight / 3);
    }

    /** Replaces a range of the textarea, keeping the browser's undo stack where possible. */
    function replaceRange(el: HTMLTextAreaElement, from: number, to: number, insert: string) {
        el.focus();
        el.setSelectionRange(from, to);
        const done =
            insert === ''
                ? from === to || document.execCommand('delete')
                : document.execCommand('insertText', false, insert);
        if (!done) {
            el.setRangeText(insert, from, to, 'end');
            el.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    function applyFix(check: Check) {
        if (!textarea || !check.fix) return;
        // Offsets refer to the text that was checked; recheck if the textarea differs.
        const fix =
            textarea.value === content
                ? check.fix
                : runChecks(textarea.value).find(
                      (c) => c.code === check.code && c.line === check.line && c.fix?.kind === check.fix?.kind
                  )?.fix;
        if (!fix) return;
        replaceRange(textarea, fix.from, fix.to, fix.insert);
        content = textarea.value;
        checks = runChecks(textarea.value);
    }
</script>

<div class="h-full">
    {#if showStoppedAlert}
        <Alert
            type="error"
            title={m.editor_checks_blocked_title()}
            message={m.editor_checks_blocked_body()}
            class="mb-6 text-sm"
        />
    {:else if form?.message}
        <Alert type="error" message={form.message} class="mb-6 text-sm" />
    {/if}

    <Card class="h-full">
    <form 
        method="POST" 
        action="?/publish" 
        class="h-full"
        use:enhance={({ cancel }) => {
            // Stop in the browser when the checks already know the server will refuse.
            // The button stays enabled, so the alert can say why.
            checks = runChecks(content);
            if (checks.some((c) => c.level === 'block')) {
                cancel();
                publishStopped = true;
                void draftChecks?.focusList();
                return;
            }
            publishStopped = false;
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
            </label>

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
                    
                    <div class="pt-2 flex flex-col gap-1">
                        <span class="text-xs text-base-content/70">
                            {m.editor_asset_hint()} <code>![Alt Text](assets/filename.png)</code>
                        </span>
                        <DraftChecks
                            bind:this={draftChecks}
                            {checks}
                            bind:expanded={checksExpanded}
                            onGoTo={goToLine}
                            onFix={applyFix}
                        />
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
</div>
