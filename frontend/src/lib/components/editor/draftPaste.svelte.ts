import { applyEdit, textStateOf } from '#lib/components/editor/applyEdit.js';
import type { DraftEditor } from '#lib/components/editor/draftEditor.svelte.js';
import {
    classifyPaste,
    convertedPasteEdit,
    pastedAsPlainEdit,
    screenshotName,
    sortDroppedFiles,
    type ConvertedPaste
} from '#lib/markdown/paste.js';
import type { SOPAsset } from '#lib/sdk/types.js';
import * as m from '#lib/paraglide/messages.js';

/** What the paste and drop wiring reads from, and tells, the editor that owns the textarea. */
export interface DraftPasteHost {
    textarea(): HTMLTextAreaElement | undefined;
    /** The page's insert path; without it, screenshots and drops are left to the browser. */
    editor(): DraftEditor | undefined;
    assets(): SOPAsset[];
    /** A paste changed the textarea's text. */
    changed(text: string): void;
}

/**
 * Smart paste and drop on the draft textarea (docs/dev/architecture.md → Paste
 * and drop). `lib/markdown/paste.ts` decides what a paste or a drop becomes;
 * this wires the textarea's events to it, and uploads and inserts go through
 * the DraftEditor. `SopVersionEditor` creates one and passes its handlers on.
 */
export class DraftPaste {
    /** The last converted paste, for "Paste as plain text instead". */
    converted = $state<(ConvertedPaste & { kind: 'table' | 'html' }) | null>(null);
    /** Files are being dragged over the textarea. */
    dropActive = $state(false);
    /** Ctrl+Shift+V was pressed: the paste that follows stays plain text. */
    private plainPasteNext = false;
    private readonly host: DraftPasteHost;

    constructor(host: DraftPasteHost) {
        this.host = host;
    }

    /** The notice goes once the converted text is changed. Call when the text changes. */
    textChanged(text: string): void {
        if (this.converted && !pastedAsPlainEdit(text, this.converted)) this.converted = null;
    }

    keydown = (e: KeyboardEvent): void => {
        this.plainPasteNext = (e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v';
    };

    keyup = (): void => {
        this.plainPasteNext = false;
    };

    paste = (e: ClipboardEvent): void => {
        const plainOnly = this.plainPasteNext;
        this.plainPasteNext = false;
        const textarea = this.host.textarea();
        const editor = this.host.editor();
        if (!e.clipboardData || !textarea) return;
        const decision = classifyPaste(e.clipboardData, { plainOnly });
        if (decision.kind === 'default' || (decision.kind === 'images' && !editor)) {
            this.converted = null;
            return;
        }
        e.preventDefault();
        if (decision.kind === 'images') {
            void this.uploadPastedImages(decision.files);
            return;
        }
        const edit = convertedPasteEdit(textStateOf(textarea), decision);
        applyEdit(textarea, edit);
        this.host.changed(textarea.value);
        this.converted = { kind: decision.kind, from: edit.from, markdown: edit.insert, plain: decision.plain };
    };

    /** "Paste as plain text instead": the clipboard's plain text in place of the converted text. */
    pasteAsPlain = (): void => {
        const textarea = this.host.textarea();
        const edit = textarea && this.converted ? pastedAsPlainEdit(textarea.value, this.converted) : null;
        this.converted = null;
        if (!textarea || !edit) return;
        applyEdit(textarea, edit);
        this.host.changed(textarea.value);
    };

    dismiss = (): void => {
        this.converted = null;
    };

    /** Screenshots get a dated name, since every pasted image is called image.png. */
    private async uploadPastedImages(files: File[]): Promise<void> {
        const editor = this.host.editor();
        if (!editor) return;
        const taken = this.host.assets().map((a) => a.file_name);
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

    private draggingFiles(e: DragEvent): boolean {
        return !!this.host.editor() && !!e.dataTransfer?.types.includes('Files');
    }

    dragover = (e: DragEvent): void => {
        if (!this.draggingFiles(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
        this.dropActive = true;
    };

    dragleave = (): void => {
        this.dropActive = false;
    };

    /** Dropped images and PDFs upload and land where they were dropped; other types are refused. */
    drop = async (e: DragEvent): Promise<void> => {
        this.dropActive = false;
        const editor = this.host.editor();
        if (!this.draggingFiles(e) || !editor) return;
        e.preventDefault();
        const { accepted, refused } = sortDroppedFiles(Array.from(e.dataTransfer?.files ?? []));
        let at = this.dropOffset(e);
        for (const file of accepted) {
            await editor.uploadAndInsert(file, {
                placeholder: m.editor_paste_uploading({ name: file.name }),
                at,
                askCaption: accepted.length === 1
            });
            at = undefined;
        }
        if (refused.length) editor.uploadError = m.editor_drop_type({ name: refused.map((f) => f.name).join(', ') });
    };

    /** The offset in the text under the pointer, where browsers can tell. */
    private dropOffset(e: DragEvent): number | undefined {
        const doc = document as Document & {
            caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
        };
        const pos = doc.caretPositionFromPoint?.(e.clientX, e.clientY);
        return pos && pos.offsetNode === this.host.textarea() ? pos.offset : undefined;
    }
}
