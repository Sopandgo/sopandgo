<script lang="ts">
    import Alert from '#lib/components/Alert.svelte';
    import Card from '#lib/components/Card.svelte';
    import ConfirmDialog from '#lib/components/ConfirmDialog.svelte';
    import { enhance } from '$app/forms';
    import { flushSync, tick } from 'svelte';
    import { MediaQuery } from 'svelte/reactivity';
    import MarkdownRenderer from '#lib/components/MarkdownRenderer.svelte';
    import DraftChecks from '#lib/components/editor/DraftChecks.svelte';
    import EditorShortcutHint from '#lib/components/editor/EditorShortcutHint.svelte';
    import EditorStart from '#lib/components/editor/EditorStart.svelte';
    import FormattingHelp from '#lib/components/editor/FormattingHelp.svelte';
    import MarkdownToolbar, { type ToolbarExtraItem } from '#lib/components/editor/MarkdownToolbar.svelte';
    import { sopOutline } from '#lib/markdown/outline.js';
    import type { ToolbarAction } from '#lib/markdown/toolbar.js';
    import TableTools from '#lib/components/editor/TableTools.svelte';
    import { applyEdit } from '#lib/components/editor/applyEdit.js';
    import ImageDialog from '#lib/components/editor/ImageDialog.svelte';
    import LinkDialog from '#lib/components/editor/LinkDialog.svelte';
    import type { DraftEditor } from '#lib/components/editor/draftEditor.svelte.js';
    import { checkDraft, lineStartOffset, type Check, type CheckDraftOptions } from '#lib/markdown/checks.js';
    import type { SOPAsset, SOPVersionStatus } from '#lib/sdk/types.js';
    import { hasOwnEdits, type DraftVersion } from '#lib/markdown/draftStart.js';
    import { replaceDraft } from '#lib/markdown/replaceDraft.js';
    import { blockAtOffset, blockElementId, previewScrollTop } from '#lib/markdown/previewBlocks.js';
    import { rovingIndex } from '#lib/markdown/toolbar.js';
    import { insertBlock } from '#lib/markdown/edits.js';
    import {
        classifyPaste,
        droppedFileKind,
        pastedAsPlainEdit,
        screenshotName,
        type ConvertedPaste
    } from '#lib/markdown/paste.js';
    import { editorViewCookieAssignment, sideBySideMediaQuery, type EditorTab } from '#lib/editorView.js';
    import { Columns2Icon, EyeIcon, FilePenIcon, LoaderCircleIcon, RocketIcon } from '@lucide/svelte';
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
        textarea = $bindable(),
        editorTab = $bindable('edit'),
        toolbarItems = [],
        editor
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
        /**
         * Edit, Side by side (from `xl` only) or Preview. The page widens the
         * editor for Side by side; the choice is kept in the `editor_view` cookie.
         */
        editorTab?: EditorTab;
        /** Extra toolbar buttons from the page (the "Assets" drawer button). */
        toolbarItems?: ToolbarExtraItem[];
        /** The page's insert path: opens the link and image dialogs. Without it the toolbar inserts templates. */
        editor?: DraftEditor;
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
    /*
     * Local state, so typed text survives action results. Uploads don't change
     * `form` (uploadDraftAsset), and a failed Publish sends the summary back.
     */
    // svelte-ignore state_referenced_locally
    let changeSummary = $state(form?.change_summary ?? '');
    $effect(() => {
        if (form?.change_summary !== undefined) changeSummary = form.change_summary;
    });

    let previewContent = $state('');

    /** Side by side applies only from `xl`; below it the layout is Edit. Assume wide until measured. */
    const wide = new MediaQuery(sideBySideMediaQuery, true);
    const shownTab = $derived<EditorTab>(editorTab === 'split' && !wide.current ? 'edit' : editorTab);
    const split = $derived(editorTab === 'split');
    let tablist = $state<HTMLElement>();

    function selectTab(tab: EditorTab) {
        editorTab = tab;
        if (tab !== 'preview') document.cookie = editorViewCookieAssignment(tab, location.protocol === 'https:');
    }

    /** Arrow keys, Home and End move between the visible tabs and select them. */
    function onTabKeydown(e: KeyboardEvent) {
        const tabs = [...(tablist?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])].filter(
            (el) => el.getClientRects().length > 0
        );
        const next = rovingIndex(tabs.indexOf(e.target as HTMLElement), e.key, tabs.length);
        if (next === null) return;
        e.preventDefault();
        tabs[next].focus();
        tabs[next].click();
    }

    /* Side by side: the preview scrolls to the block that holds the caret. */
    const blockPrefix = $props.id();
    let previewPane = $state<HTMLElement>();
    let syncFrame = 0;

    function queuePreviewSync() {
        if (shownTab !== 'split' || syncFrame) return;
        syncFrame = requestAnimationFrame(() => {
            syncFrame = 0;
            syncPreview();
        });
    }

    function syncPreview() {
        if (shownTab !== 'split' || !textarea || !previewPane) return;
        const index = blockAtOffset(textarea.value, textarea.selectionStart);
        if (index === null) return;
        // The preview lags the text by the debounce; fall back to the nearest block above.
        let block: HTMLElement | null = null;
        for (let i = index; i >= 0 && !block; i--) block = document.getElementById(blockElementId(blockPrefix, i));
        if (!block || !previewPane.contains(block)) return;
        const top = block.getBoundingClientRect().top - previewPane.getBoundingClientRect().top + previewPane.scrollTop;
        const target = previewScrollTop({
            blockTop: top,
            blockHeight: block.offsetHeight,
            scrollTop: previewPane.scrollTop,
            viewHeight: previewPane.clientHeight
        });
        if (target !== null) previewPane.scrollTop = target;
    }

    // Follow the caret again once the preview has re-rendered.
    $effect(() => {
        void previewContent;
        if (shownTab === 'split') void tick().then(queuePreviewSync);
    });

    // This effect handles both the initial load AND subsequent form errors
    $effect(() => {
        if (form?.content) {
            content = form.content;
            previewContent = form.content;
        }
    });

    const PREVIEW_DEBOUNCE_MS = 200;

    // Inserts from the dialogs and the sidebar land in the textarea, so show it first.
    $effect(() => {
        if (!editor) return;
        editor.reveal = async () => {
            if (startChoices) startTyping();
            if (editorTab === 'preview') editorTab = 'edit';
            await tick();
        };
    });

    let draftChecks = $state<ReturnType<typeof DraftChecks> | null>(null);
    let tableTools = $state<ReturnType<typeof TableTools> | null>(null);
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

    // One debounce for the preview and the checks. Checks run while the source is
    // shown (Edit and Side by side), and again when the uploaded files change.
    $effect(() => {
        const next = content;
        const checkNow = editorTab !== 'preview';
        const options: CheckDraftOptions = { assets, sopTitle, outlineHints };
        const id = setTimeout(() => {
            previewContent = next;
            if (checkNow) checks = runChecks(next, options);
        }, PREVIEW_DEBOUNCE_MS);
        return () => clearTimeout(id);
    });

    async function goToLine(check: Check) {
        if (editorTab === 'preview') editorTab = 'edit';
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
        if (fix.kind === 'add_caption') {
            // The image dialog asks for the caption; open it on that image.
            const inside = fix.from + 2;
            editor?.openImage({ state: { text: textarea.value, start: inside, end: inside } });
            return;
        }
        const caret = fix.from + fix.insert.length;
        applyEdit(textarea, { ...fix, selectStart: caret, selectEnd: caret });
        content = textarea.value;
        checks = runChecks(textarea.value);
    }

    let toolbar = $state<ReturnType<typeof MarkdownToolbar>>();

    /*
     * Smart paste and drop (docs/dev/architecture.md → Draft editor and preview).
     * lib/markdown/paste.ts decides; uploads and inserts go through the DraftEditor.
     */

    /** The last converted paste, for "Paste as plain text instead". */
    let converted = $state<(ConvertedPaste & { kind: 'table' | 'html' }) | null>(null);
    /** Ctrl+Shift+V was pressed: the paste that follows stays plain text. */
    let plainPasteNext = false;
    let dropActive = $state(false);

    // The notice goes once the converted text is changed.
    $effect(() => {
        if (converted && !pastedAsPlainEdit(content, converted)) converted = null;
    });

    function onEditorKeydown(e: KeyboardEvent) {
        plainPasteNext = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v';
    }

    function onEditorKeyup() {
        plainPasteNext = false;
        queuePreviewSync();
    }

    function onPaste(e: ClipboardEvent) {
        const plainOnly = plainPasteNext;
        plainPasteNext = false;
        if (!e.clipboardData || !textarea) return;
        const decision = classifyPaste(e.clipboardData, { plainOnly });
        if (decision.kind === 'default' || (decision.kind === 'images' && !editor)) {
            converted = null;
            return;
        }
        e.preventDefault();
        if (decision.kind === 'images') {
            void uploadPastedImages(decision.files);
            return;
        }
        const state = { text: textarea.value, start: textarea.selectionStart, end: textarea.selectionEnd };
        // A table, or anything with more than one line, is set off as its own block.
        const edit =
            decision.kind === 'table' || decision.markdown.includes('\n')
                ? insertBlock(state, decision.markdown)
                : (() => {
                      const from = Math.min(state.start, state.end);
                      const caret = from + decision.markdown.length;
                      return { from, to: Math.max(state.start, state.end), insert: decision.markdown, selectStart: caret, selectEnd: caret };
                  })();
        applyEdit(textarea, edit);
        content = textarea.value;
        converted = { kind: decision.kind, from: edit.from, markdown: edit.insert, plain: decision.plain };
    }

    function pasteAsPlain() {
        const edit = textarea && converted ? pastedAsPlainEdit(textarea.value, converted) : null;
        converted = null;
        if (!textarea || !edit) return;
        applyEdit(textarea, edit);
        content = textarea.value;
    }

    /** Screenshots get a dated name, since every pasted image is called image.png. */
    async function uploadPastedImages(files: File[]) {
        if (!editor) return;
        const taken = assets.map((a) => a.file_name);
        for (const file of files) {
            const name = screenshotName(new Date(), file.type, taken);
            taken.push(name);
            await editor.uploadAndInsert(file, {
                name,
                placeholder: m.editor_paste_uploading({ name }),
                askCaption: files.length === 1
            });
        }
    }

    function draggingFiles(e: DragEvent): boolean {
        return !!editor && !!e.dataTransfer?.types.includes('Files');
    }

    function onDragOver(e: DragEvent) {
        if (!draggingFiles(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        dropActive = true;
    }

    /** The offset in the text under the pointer, where browsers can tell. */
    function dropOffset(e: DragEvent): number | undefined {
        const doc = document as Document & {
            caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        };
        const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
        return pos && pos.offsetNode === textarea ? pos.offset : undefined;
    }

    /** Dropped images and PDFs upload and land where they were dropped; other types are refused. */
    async function onDrop(e: DragEvent) {
        dropActive = false;
        if (!draggingFiles(e) || !editor) return;
        e.preventDefault();
        const files = Array.from(e.dataTransfer?.files ?? []);
        let at = dropOffset(e);
        const refused: string[] = [];
        const accepted = files.filter((f) => (droppedFileKind(f) ? true : (refused.push(f.name), false)));
        for (const file of accepted) {
            await editor.uploadAndInsert(file, {
                placeholder: m.editor_paste_uploading({ name: file.name }),
                at,
                askCaption: accepted.length === 1
            });
            at = undefined;
        }
        if (refused.length) editor.uploadError = m.editor_drop_type({ name: refused.join(', ') });
    }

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
        if (editorTab === 'preview') {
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
            <div
                bind:this={tablist}
                role="tablist"
                class="tabs tabs-box min-w-0 grow"
                aria-label={m.editor_view()}
            >
                <button
                    type="button"
                    role="tab"
                    aria-selected={shownTab === 'edit'}
                    aria-controls="sop-editor-panel-edit"
                    tabindex={shownTab === 'edit' ? 0 : -1}
                    id="sop-editor-tab-edit"
                    class="tab gap-1.5 grow sm:grow-0 {shownTab === 'edit' ? 'tab-active' : ''}"
                    onkeydown={onTabKeydown}
                    onclick={() => selectTab('edit')}
                >
                    <FilePenIcon class="w-4 h-4 shrink-0" />
                    {m.editor_edit()}
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={shownTab === 'split'}
                    aria-controls="sop-editor-panel-edit sop-editor-panel-preview"
                    tabindex={shownTab === 'split' ? 0 : -1}
                    id="sop-editor-tab-split"
                    class="tab gap-1.5 hidden xl:inline-flex {split ? 'tab-active' : ''}"
                    onkeydown={onTabKeydown}
                    onclick={() => selectTab('split')}
                >
                    <Columns2Icon class="w-4 h-4 shrink-0" />
                    {m.editor_side_by_side()}
                </button>
                <button
                    type="button"
                    role="tab"
                    aria-selected={shownTab === 'preview'}
                    aria-controls="sop-editor-panel-preview"
                    tabindex={shownTab === 'preview' ? 0 : -1}
                    id="sop-editor-tab-preview"
                    class="tab gap-1.5 grow sm:grow-0 {shownTab === 'preview' ? 'tab-active' : ''}"
                    onkeydown={onTabKeydown}
                    onclick={() => selectTab('preview')}
                >
                    <EyeIcon class="w-4 h-4 shrink-0" />
                    {m.editor_preview()}
                </button>
            </div>
            <FormattingHelp onrun={runFromHelp} />
            </div>

            <!-- Side by side: source left, preview right, each scrolling on its own (xl only). -->
            <div class="flex flex-col flex-grow min-h-0 w-full {split ? 'xl:grid xl:grid-cols-2 xl:gap-4' : ''}">
                <div
                    class="form-control flex flex-col w-full flex-grow min-h-0 {editorTab === 'preview' ? 'hidden' : ''}"
                    role="tabpanel"
                    aria-labelledby="sop-editor-tab-edit"
                    id="sop-editor-panel-edit"
                >
                    {#if startChoices}
                        <EditorStart onoutline={startWithOutline} onimport={(md) => startWith(md)} ontype={startTyping} />
                    {/if}
                    <!-- The textarea stays in the form under the start choices; it is the posted field. -->
                    <div class:hidden={startChoices}>
                        <MarkdownToolbar
                            bind:this={toolbar}
                            {textarea}
                            controls="content"
                            extraItems={toolbarItems}
                            ontable={(state) => tableTools?.open(state)}
                            onlink={editor ? (state) => editor.openLink(state) : undefined}
                            onimage={editor ? (state) => editor.openImage({ state }) : undefined}
                        />
                        <TableTools bind:this={tableTools} {textarea} />
                    </div>
                    <textarea
                        bind:this={textarea}
                        id="content"
                        name="content"
                        aria-label={m.editor_document()}
                        bind:value={content}
                        class="textarea w-full font-mono flex-grow min-h-[min(55vh,520px)] text-sm leading-relaxed rounded-t-none {split ? 'xl:h-[min(70vh,44rem)] xl:flex-grow-0' : ''} {dropActive ? 'outline-2 outline-dashed outline-primary' : ''}"
                        placeholder={m.editor_placeholder()}
                        onkeydown={onEditorKeydown}
                        onkeyup={onEditorKeyup}
                        onpaste={onPaste}
                        ondragover={onDragOver}
                        ondragleave={() => (dropActive = false)}
                        ondrop={onDrop}
                        onmouseup={queuePreviewSync}
                        onfocus={queuePreviewSync}
                        class:hidden={startChoices}
                        required={!startChoices}
                    ></textarea>

                    <!-- After a converted paste, or while files are dragged over the text. -->
                    <div role="status" class:hidden={startChoices}>
                        {#if dropActive}
                            <p class="pt-2 text-xs text-base-content/70">{m.editor_drop_hint()}</p>
                        {:else if converted}
                            <div class="flex flex-wrap items-center gap-2 pt-2 text-xs">
                                <span>{converted.kind === 'table' ? m.editor_paste_table() : m.editor_paste_formatted()}</span>
                                <button type="button" class="btn btn-xs" onclick={pasteAsPlain}>
                                    {m.editor_paste_as_plain()}
                                </button>
                                <button type="button" class="btn btn-ghost btn-xs" onclick={() => (converted = null)}>
                                    {m.editor_paste_dismiss()}
                                </button>
                            </div>
                        {/if}
                    </div>

                    <!-- Status line: draft-check summary, then the shortcut hint at its end. -->
                    <div class="pt-2" class:hidden={startChoices}>
                        <DraftChecks
                            bind:this={draftChecks}
                            {checks}
                            bind:expanded={checksExpanded}
                            onGoTo={goToLine}
                            onFix={applyFix}
                            onEditTable={(check) => tableTools?.openAtLine(check.line)}
                        >
                            {#snippet trailing()}
                                <EditorShortcutHint />
                            {/snippet}
                        </DraftChecks>
                    </div>
                </div>

                <!-- In Side by side the pane takes the row's height without adding to it (h-0 min-h-full). -->
                <div
                    class="flex-col flex-grow min-h-0 border border-base-300 rounded-box bg-base-100 overflow-hidden {editorTab === 'preview' ? 'flex' : split ? 'hidden xl:flex xl:h-0 xl:min-h-full' : 'hidden'}"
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
                        bind:this={previewPane}
                        class="p-4 overflow-y-auto flex-grow min-h-[min(55vh,520px)] {split ? 'xl:min-h-0' : ''}"
                        role="region"
                        aria-label={m.editor_preview_region()}
                        tabindex="-1"
                    >
                        {#if !previewContent.trim()}
                            <p class="text-sm text-base-content/70 italic">
                                {m.editor_preview_empty()}
                            </p>
                        {:else}
                            <MarkdownRenderer content={previewContent} {assets} blockIdPrefix={blockPrefix} />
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

    {#if editor?.dialog}
        {@const dialog = editor.dialog}
        {#key dialog}
            {#if dialog.kind === 'link'}
                <LinkDialog
                    opened={dialog.state}
                    {assets}
                    oninsert={(edit) => editor.closeDialog(edit)}
                    oncancel={() => editor.closeDialog()}
                />
            {:else}
                <ImageDialog
                    opened={dialog.state}
                    fileName={dialog.fileName}
                    {assets}
                    oninsert={(edit) => editor.closeDialog(edit)}
                    oncancel={() => editor.closeDialog()}
                />
            {/if}
        {/key}
    {/if}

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
