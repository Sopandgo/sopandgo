<script lang="ts">
    import EditorDialog from '#lib/components/editor/EditorDialog.svelte';
    import type { Edit, TextState } from '#lib/markdown/edits.js';
    import {
        checkEmailAddress,
        checkWebAddress,
        linkDialogEdit,
        linkDialogStart,
        linkFieldValue,
        linkHref,
        linkKind,
        linkMarkdown,
        type AddressCheck,
        type LinkKind
    } from '#lib/markdown/links.js';
    import type { SOPAsset } from '#lib/sdk/types.js';
    import { findAsset } from '#lib/sopAssets.js';
    import { LinkIcon } from '@lucide/svelte';
    import * as m from '#lib/paraglide/messages.js';

    /*
     * Insert or edit a link (docs/dev/architecture.md → Draft editor and preview).
     * Mounted while open. The address is checked as the server will check it
     * (links.ts), so a bad link is caught here and not on Publish.
     */
    let {
        opened,
        assets = [],
        oninsert,
        oncancel
    }: {
        /** The text and selection the dialog was opened on. */
        opened: TextState;
        assets?: SOPAsset[];
        oninsert: (edit: (s: TextState) => Edit) => void;
        oncancel: () => void;
    } = $props();

    const uid = $props.id();

    // svelte-ignore state_referenced_locally
    const start = linkDialogStart(opened);
    // svelte-ignore state_referenced_locally
    const startAsset = linkKind(start.href) === 'file' ? findAsset(start.href, assets) : undefined;

    let text = $state(start.text);
    let kind = $state<LinkKind>(linkKind(start.href));
    let address = $state(linkKind(start.href) === 'file' ? '' : linkFieldValue(start.href));
    // svelte-ignore state_referenced_locally
    let fileName = $state(startAsset?.file_name ?? assets[0]?.file_name ?? '');

    const check = $derived<AddressCheck>(
        kind === 'web' ? checkWebAddress(address) : kind === 'email' ? checkEmailAddress(address) : fileName ? { status: 'ok' } : { status: 'empty' }
    );
    /** An unchanged existing file link keeps its address as written. */
    const href = $derived(
        start.editing && kind === linkKind(start.href) && (kind === 'file' ? fileName === startAsset?.file_name : linkFieldValue(start.href) === address)
            ? start.href
            : linkHref(kind, kind === 'file' ? fileName : address)
    );
    const canInsert = $derived(check.status === 'ok');

    const kinds: { kind: LinkKind; label: () => string }[] = [
        { kind: 'web', label: m.editor_link_kind_web },
        { kind: 'email', label: m.editor_link_kind_email },
        { kind: 'file', label: m.editor_link_kind_file }
    ];

    function blockedMessage(code: string): string {
        switch (code) {
            case 'disallowed_scheme':
                return m.editor_link_scheme();
            case 'invalid_url':
                return m.editor_link_invalid();
            case 'url_too_long':
                return m.editor_link_too_long();
            case 'not_email':
                return m.editor_link_not_email();
            default:
                return m.editor_link_relative();
        }
    }

    function insert() {
        if (!canInsert) return;
        const value = { text, href };
        oninsert((s) => linkDialogEdit(s, start, value.text, value.href));
    }
</script>

<EditorDialog
    title={start.editing ? m.editor_link_title_edit() : m.editor_link_title_insert()}
    icon={LinkIcon}
    onsubmit={insert}
    {oncancel}
    copyText={canInsert ? linkMarkdown(text, href) : ''}
>
    <label class="flex flex-col gap-1">
        <span class="font-medium">{m.editor_link_text()}</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input class="input w-full" bind:value={text} autofocus={!start.text} aria-describedby="{uid}-text-help" />
        <span id="{uid}-text-help" class="text-xs text-base-content/70">{m.editor_link_text_help()}</span>
    </label>

    <fieldset class="flex flex-col gap-1">
        <legend class="mb-1 font-medium">{m.editor_link_to()}</legend>
        <div class="join flex-wrap">
            {#each kinds as option (option.kind)}
                <input
                    type="radio"
                    name="{uid}-kind"
                    class="join-item btn btn-sm"
                    aria-label={option.label()}
                    value={option.kind}
                    bind:group={kind}
                />
            {/each}
        </div>
    </fieldset>

    {#if kind === 'file'}
        <label class="flex flex-col gap-1">
            <span class="font-medium">{m.editor_link_file()}</span>
            {#if assets.length > 0}
                <select class="select w-full" bind:value={fileName} aria-describedby="{uid}-file-help">
                    {#each assets as asset (asset.id)}
                        <option value={asset.file_name}>{asset.file_name}</option>
                    {/each}
                </select>
                <span id="{uid}-file-help" class="text-xs text-base-content/70">{m.editor_link_file_help()}</span>
            {:else}
                <span class="text-xs text-base-content/70">{m.editor_link_no_files()}</span>
            {/if}
        </label>
    {:else}
        <div class="flex flex-col gap-1">
            <label for="{uid}-address" class="font-medium">
                {kind === 'email' ? m.editor_link_email() : m.editor_link_address()}
            </label>
            <!-- svelte-ignore a11y_autofocus -->
            <input
                id="{uid}-address"
                class="input w-full {check.status === 'blocked' ? 'input-error' : ''}"
                type={kind === 'email' ? 'email' : 'text'}
                inputmode={kind === 'email' ? 'email' : 'url'}
                autocomplete="off"
                spellcheck="false"
                bind:value={address}
                autofocus={!!start.text}
                aria-invalid={check.status === 'blocked'}
                aria-describedby="{uid}-address-msg"
            />
            <div id="{uid}-address-msg" class="flex flex-wrap items-center gap-2 text-xs" aria-live="polite">
                {#if check.status === 'blocked'}
                    <span class="text-error">{blockedMessage(check.code)}</span>
                {:else if check.status === 'fix' && check.kind === 'https'}
                    {@const fixed = check.fixed}
                    <span>{m.editor_link_needs_https()}</span>
                    <button type="button" class="btn btn-xs" onclick={() => (address = fixed)}>{m.editor_link_add_https()}</button>
                {:else if check.status === 'fix'}
                    {@const fixed = check.fixed}
                    <span>{m.editor_link_looks_like_email()}</span>
                    <button
                        type="button"
                        class="btn btn-xs"
                        onclick={() => {
                            kind = 'email';
                            address = fixed;
                        }}>{m.editor_link_make_email()}</button
                    >
                {:else if kind === 'web'}
                    <span class="text-base-content/70">{m.editor_link_web_help()}</span>
                {/if}
            </div>
        </div>
    {/if}

    {#if canInsert}
        <p class="text-xs text-base-content/70">
            {m.editor_dialog_writes()} <code class="break-all text-base-content">{linkMarkdown(text, href)}</code>
        </p>
    {/if}

    {#snippet actions()}
        <button type="submit" class="btn btn-primary" disabled={!canInsert}>
            {start.editing ? m.editor_link_update() : m.editor_link_insert()}
        </button>
    {/snippet}
</EditorDialog>
