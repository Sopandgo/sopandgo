<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
    import { enhance } from '$app/forms';
    import { flushSync, tick } from 'svelte';
    import MarkdownRenderer from '#lib/components/MarkdownRenderer.svelte';
    import DraftChecks from '#lib/components/editor/DraftChecks.svelte';
    import EditorShortcutHint from '#lib/components/editor/EditorShortcutHint.svelte';
    import EditorStart from '#lib/components/editor/EditorStart.svelte';
    import FormattingHelp from '#lib/components/editor/FormattingHelp.svelte';
    import MarkdownToolbar from '#lib/components/editor/MarkdownToolbar.svelte';
    import { sopOutline } from '#lib/markdown/outline.js';
    import type { ToolbarAction } from '#lib/markdown/toolbar.js';
    import { applyEdit } from '#lib/components/editor/applyEdit.js';
    import { checkDraft, lineStartOffset, type Check, type CheckDraftOptions } from '#lib/markdown/checks.js';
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
        sopTitle = '',
        outlineHints = sopOutline().hints,
        startChoices = false,
        onstarttyping,
        newer = null,
        baseLoadFailed = false,
        content = $bindable(''),
        startedFrom = $bindable(null),
        textarea = $bindable()
    }: {
        sopId: string;
        form: FormResult | null;
        assets?: SOPAsset[];
        /** Shown above the editor; draft checks warn when the first heading repeats it. */
        sopTitle?: string;
        /** Starter-outline hints that should not be published (default: the outline's hints). */
        outlineHints?: string[];
        /** Show the start choices in place of the empty textarea (`showStartChoices`). */
        startChoices?: boolean;
        /** The person started (typing, outline or Word); the page hides the start choices. */
        onstarttyping?: () => void;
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
        const caret = fix.from + fix.insert.length;
        applyEdit(textarea, { ...fix, selectStart: caret, selectEnd: caret });
        content = textarea.value;
        checks = runChecks(textarea.value);
    }

    let toolbar = $state<ReturnType<typeof MarkdownToolbar>>();

    /** Hide the start choices and focus the empty textarea at once, so a pressed key lands in it. */
    function startTyping() {
        flushSync(() => onstarttyping?.());
        textarea?.focus();
    }

    /** Fill the empty draft once the textarea shows, so Ctrl+Z can take it back; select `select`. */
    function startWith(text: string, select?: string) {
        startTyping();
        if (!textarea) {
            content = text;
            return;
        }
        replaceDraft(textarea, text);
        content = textarea.value;
        const at = select ? text.indexOf(select) : -1;
        if (select && at >= 0) textarea.setSelectionRange(at, at + select.length);
    }

    function startWithOutline() {
        const outline = sopOutline();
        startWith(outline.markdown, outline.hints[0]);
    }

    /** Formatting help's Insert, Table… and Link… run the toolbar action on the textarea. */
    async function runFromHelp(action: ToolbarAction) {
        if (startChoices) startTyping();
        if (editorTab !== 'edit') {
            editorTab = 'edit';
            await tick();
        }
        toolbar?.run(action);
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

            <div class="flex w-full shrink-0 items-center gap-2">
            <div role="tablist" class="tabs tabs-boxed min-w-0 grow" aria-label={m.editor_view()}>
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
            <FormattingHelp onrun={runFromHelp} />
            </div>

            <div class="flex flex-col flex-grow min-h-0 w-full">
                <div
                    class="form-control flex flex-col w-full flex-grow min-h-0 {editorTab === 'edit' ? '' : 'hidden'}"
                    role="tabpanel"
                    aria-labelledby="sop-editor-tab-edit"
                    id="sop-editor-panel-edit"
                >
                    {#if startChoices}
                        <EditorStart onoutline={startWithOutline} onimport={(md) => startWith(md)} ontype={startTyping} />
                    {/if}
                    <!-- The textarea stays in the form under the start choices; it is the posted field. -->
                    <div class:hidden={startChoices}>
                        <MarkdownToolbar bind:this={toolbar} {textarea} controls="content" />
                    </div>
                    <textarea
                        bind:this={textarea}
                        id="content"
                        name="content"
                        aria-label={m.editor_document()}
                        bind:value={content}
                        class="textarea w-full font-mono flex-grow min-h-[min(55vh,520px)] text-sm leading-relaxed rounded-t-none"
                        class:hidden={startChoices}
                        placeholder={m.editor_placeholder()}
                        required={!startChoices}
                    ></textarea>

                    <!-- Status line: draft-check summary, then the shortcut hint at its end. -->
                    <div class="pt-2" class:hidden={startChoices}>
                        <DraftChecks
                            bind:this={draftChecks}
                            {checks}
                            bind:expanded={checksExpanded}
                            onGoTo={goToLine}
                            onFix={applyFix}
                        >
                            {#snippet trailing()}
                                <EditorShortcutHint />
                            {/snippet}
                        </DraftChecks>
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
