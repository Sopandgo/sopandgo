import { tick } from 'svelte';
import { applyEdit } from '#lib/components/editor/applyEdit.js';
import type { DraftUploadResult } from '#lib/components/editor/uploadDraftAsset.js';
import { insertBlock, type Edit, type TextState } from '#lib/markdown/edits.js';
import { assetHref, fileLinkEdit, imageMarkdown, linkMarkdown } from '#lib/markdown/links.js';
import { removePlaceholder } from '#lib/markdown/paste.js';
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
 * the draft without owning the textarea: the asset sidebar (also in the side-by-side
 * drawer), and paste and drop. Every insert goes through `applyEdit`, so Ctrl+Z
 * takes it back, and focus returns to the textarea where the edit leaves it.
 *
 * Uploads (the sidebar's button, a pasted screenshot, a dropped file) also go
 * through here, so they share one error, which the sidebar shows.
 */
export class DraftEditor {
    textarea = $state<HTMLTextAreaElement>();
    dialog = $state<DraftDialog | null>(null);
    /** Uploads in progress. */
    uploading = $state(0);
    /** The last upload's error (or a refused drop), shown in the sidebar's error alert. */
    uploadError = $state<string | null>(null);
    private readonly uploader: (file: File) => Promise<DraftUploadResult>;

    /** `upload` sends a file to the SOP (the page passes uploadDraftAsset). */
    constructor(options: { upload?: (file: File) => Promise<DraftUploadResult> } = {}) {
        this.uploader = options.upload ?? (async () => ({ ok: false, message: '' }));
    }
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

    /** Uploads a file to the SOP; a failure's message goes to `uploadError`. */
    async upload(file: File): Promise<DraftUploadResult> {
        this.uploading++;
        this.uploadError = null;
        let result: DraftUploadResult;
        try {
            result = await this.uploader(file);
        } finally {
            this.uploading--;
        }
        if (!result.ok) this.uploadError = result.message;
        return result;
    }

    /**
     * Paste and drop: puts `placeholder` on its own line at `at` (default: the
     * cursor) while the file uploads as `name`, then writes the image or the link
     * in its place. An image then opens the image dialog on it, to ask for a
     * caption (`askCaption`). A failed upload removes the placeholder again.
     */
    async uploadAndInsert(
        file: File,
        options: { placeholder: string; name?: string; at?: number; askCaption?: boolean }
    ): Promise<DraftUploadResult> {
        const { placeholder, at, askCaption = true } = options;
        const named = options.name && options.name !== file.name ? new File([file], options.name, { type: file.type }) : file;
        await this.insert((s) => insertBlock(s, placeholder), at === undefined ? undefined : { start: at, end: at });

        const result = await this.upload(named);
        const el = this.textarea;
        if (!el) return result;
        if (!result.ok) {
            const removal = removePlaceholder(el.value, placeholder);
            if (removal) this.replaceKeepingSelection(el, removal);
            return result;
        }
        const from = el.value.indexOf(placeholder);
        if (from < 0) return result;
        const image = /^image\//.test(named.type) || assetKind(result.fileName) === 'image';
        const name = result.fileName.replace(/\.[^.]+$/, '') || result.fileName;
        const insert = image ? imageMarkdown('', result.fileName) : linkMarkdown(name, assetHref(result.fileName));
        this.replaceKeepingSelection(el, { from, to: from + placeholder.length, insert, selectStart: 0, selectEnd: 0 });
        if (image && askCaption) {
            const inside = from + 2;
            this.openImage({ fileName: result.fileName, state: { text: el.value, start: inside, end: inside } });
        }
        return result;
    }

    /** Applies an edit somewhere else in the text, leaving the person's selection where it was. */
    private replaceKeepingSelection(el: HTMLTextAreaElement, edit: Edit): void {
        const shift = (n: number) => (n <= edit.from ? n : n >= edit.to ? n + edit.insert.length - (edit.to - edit.from) : edit.from + edit.insert.length);
        const start = shift(el.selectionStart);
        const end = shift(el.selectionEnd);
        applyEdit(el, { ...edit, selectStart: start, selectEnd: end });
    }
}
