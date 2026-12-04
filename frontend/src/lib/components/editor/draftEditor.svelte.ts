import { tick } from 'svelte';
import { applyEdit } from '#lib/components/editor/applyEdit.js';
import type { Edit, TextState } from '#lib/markdown/edits.js';
import { fileLinkEdit } from '#lib/markdown/links.js';
import { assetKind } from '#lib/sopAssets.js';

/** An open link or image dialog, with the selection it was opened on. */
export type DraftDialog =
    | { kind: 'link'; state: TextState }
    /** `fileName`: the uploaded image to select (sidebar Insert, a pasted screenshot). */
    | { kind: 'image'; state: TextState; fileName?: string };

/**
 * The draft page's insert path (docs/dev/architecture.md → Draft editor and
 * preview). The page creates one and hands it to the editor, which binds its
 * textarea here and shows the dialogs, and to anything else that inserts into
 * the draft without owning the textarea: the asset sidebar, and later paste and
 * drop or a sidebar drawer. Every insert goes through `applyEdit`, so Ctrl+Z
 * takes it back, and focus returns to the textarea where the edit leaves it.
 */
export class DraftEditor {
    textarea = $state<HTMLTextAreaElement>();
    dialog = $state<DraftDialog | null>(null);
    /** Set by the editor: shows the textarea (the Edit tab) before an insert. */
    reveal: () => Promise<void> = async () => {};

    /** The draft's text and selection now (a blurred textarea keeps its selection). */
    current(): TextState | null {
        const el = this.textarea;
        return el ? { text: el.value, start: el.selectionStart, end: el.selectionEnd } : null;
    }

    /** Opens the link dialog on the selection (the toolbar passes the state it read). */
    openLink(state: TextState | null = this.current()): void {
        if (state) this.dialog = { kind: 'link', state };
    }

    /** Opens the image dialog at the cursor, optionally with an uploaded image selected. */
    openImage(options: { fileName?: string; state?: TextState } = {}): void {
        const state = options.state ?? this.current();
        if (state) this.dialog = { kind: 'image', state, fileName: options.fileName };
    }

    /**
     * The sidebar's Insert / Link: an image opens the image dialog with it
     * selected (to ask for a caption); any other file is linked at the cursor,
     * so a PDF is never written as an image.
     */
    async insertAsset(fileName: string): Promise<void> {
        if (assetKind(fileName) === 'image') this.openImage({ fileName });
        else await this.linkFile(fileName);
    }

    /** Inserts a link to an uploaded file (a PDF) at the cursor. */
    async linkFile(fileName: string): Promise<void> {
        await this.insert((s) => fileLinkEdit(s, fileName));
    }

    /**
     * Applies an edit computed from the textarea's current text and selection,
     * then leaves focus in the textarea.
     */
    async insert(edit: (state: TextState) => Edit, selection?: { start: number; end: number }): Promise<void> {
        await this.reveal();
        const el = this.textarea;
        if (!el) return;
        const state: TextState = {
            text: el.value,
            start: selection?.start ?? el.selectionStart,
            end: selection?.end ?? el.selectionEnd
        };
        el.focus();
        applyEdit(el, edit(state));
    }

    /**
     * Closes the dialog. With an edit (Insert), applies it to the selection the
     * dialog was opened on; without one (Cancel), puts that selection back.
     */
    async closeDialog(edit?: (state: TextState) => Edit): Promise<void> {
        const open = this.dialog;
        this.dialog = null;
        if (!open) return;
        // The modal must be gone before the textarea can take focus.
        await tick();
        const selection = { start: open.state.start, end: open.state.end };
        if (edit) {
            await this.insert(edit, selection);
            return;
        }
        await this.reveal();
        const el = this.textarea;
        if (!el) return;
        el.focus();
        el.setSelectionRange(selection.start, selection.end);
    }
}
