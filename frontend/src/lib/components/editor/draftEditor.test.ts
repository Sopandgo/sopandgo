/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { imageDialogEdit, imageDialogStart } from '#lib/markdown/links.js';
import { DraftEditor } from './draftEditor.svelte';
import type { DraftUploadResult } from './uploadDraftAsset';

function editorWith(value: string, start: number, end = start): DraftEditor {
    const el = document.createElement('textarea');
    el.value = value;
    document.body.append(el);
    el.setSelectionRange(start, end);
    const editor = new DraftEditor();
    editor.textarea = el;
    return editor;
}

afterEach(() => {
    document.body.innerHTML = '';
});

describe('DraftEditor', () => {
    it('links an uploaded PDF at the cursor and leaves focus after it', async () => {
        const editor = editorWith('Wear gloves.', 11);
        await editor.linkFile('sds.pdf');
        expect(editor.textarea!.value).toBe('Wear gloves[sds](assets/sds.pdf).');
        expect(document.activeElement).toBe(editor.textarea);
        expect(editor.textarea!.selectionStart).toBe('Wear gloves[sds](assets/sds.pdf)'.length);
    });

    it('opens the image dialog on the current selection with a file selected', () => {
        const editor = editorWith('Step one.', 9);
        editor.openImage({ fileName: 'gel.png' });
        expect(editor.dialog).toEqual({ kind: 'image', state: { text: 'Step one.', start: 9, end: 9 }, fileName: 'gel.png' });
    });

    it('restores focus and the selection when a dialog is cancelled', async () => {
        const editor = editorWith('Read the data sheet.', 9, 19);
        editor.openLink();
        editor.textarea!.setSelectionRange(0, 0);
        editor.textarea!.blur();
        await editor.closeDialog();
        expect(editor.dialog).toBeNull();
        expect(document.activeElement).toBe(editor.textarea);
        expect([editor.textarea!.selectionStart, editor.textarea!.selectionEnd]).toEqual([9, 19]);
        expect(editor.textarea!.value).toBe('Read the data sheet.');
    });

    it('applies the dialog result at the selection the dialog was opened on', async () => {
        const editor = editorWith('Step one.\nStep two.', 9);
        editor.openImage();
        const start = imageDialogStart(editor.dialog!.state);
        editor.textarea!.setSelectionRange(0, 0);
        await editor.closeDialog((s) => imageDialogEdit(s, start, 'Gel', 'gel.png'));
        expect(editor.textarea!.value).toBe('Step one.\n\n![Gel](assets/gel.png)\n\nStep two.');
        expect(document.activeElement).toBe(editor.textarea);
    });

    it('inserts a sidebar file by kind: a PDF as a link, an image through the dialog', async () => {
        const editor = editorWith('', 0);
        await editor.insertAsset('SDS.PDF');
        expect(editor.textarea!.value).toBe('[SDS](assets/SDS.PDF)');
        expect(editor.dialog).toBeNull();
        await editor.insertAsset('gel.png');
        expect(editor.dialog).toMatchObject({ kind: 'image', fileName: 'gel.png' });
        expect(editor.textarea!.value).toBe('[SDS](assets/SDS.PDF)');
    });

    it('shows the textarea before inserting', async () => {
        const editor = editorWith('x', 1);
        const calls: string[] = [];
        editor.reveal = async () => {
            calls.push('reveal');
        };
        await editor.linkFile('a.pdf');
        expect(calls).toEqual(['reveal']);
    });

    describe('uploadAndInsert', () => {
        const file = (name: string) => new File([new Uint8Array([1])], name, { type: name.endsWith('.pdf') ? 'application/pdf' : 'image/png' });

        function uploadingEditor(value: string, at: number, result: DraftUploadResult) {
            const el = document.createElement('textarea');
            el.value = value;
            document.body.append(el);
            el.setSelectionRange(at, at);
            const uploaded: File[] = [];
            let finish!: () => void;
            const done = new Promise<void>((resolve) => (finish = resolve));
            const editor = new DraftEditor({
                upload: async (f) => {
                    uploaded.push(f);
                    await done;
                    return result;
                }
            });
            editor.textarea = el;
            return { editor, el, uploaded, finish };
        }

        it('shows a placeholder while uploading, then the image, and asks for its caption', async () => {
            const { editor, el, uploaded, finish } = uploadingEditor('Step one.', 9, { ok: true, fileName: 'shot.png' });
            const pending = editor.uploadAndInsert(file('image.png'), { name: 'shot.png', placeholder: 'Uploading shot.png…' });
            await new Promise((resolve) => setTimeout(resolve, 0));
            expect(el.value).toBe('Step one.\n\nUploading shot.png…\n\n');
            expect(editor.uploading).toBe(1);
            expect(uploaded.map((f) => [f.name, f.type])).toEqual([['shot.png', 'image/png']]);
            finish();
            await pending;
            expect(el.value).toBe('Step one.\n\n![](assets/shot.png)\n\n');
            expect(editor.uploading).toBe(0);
            expect(editor.dialog).toEqual({
                kind: 'image',
                fileName: 'shot.png',
                state: { text: el.value, start: 13, end: 13 }
            });
        });

        it('links an uploaded PDF where it was dropped', async () => {
            const { editor, el, finish } = uploadingEditor('Read this.', 0, { ok: true, fileName: 'SDS (v2).pdf' });
            finish();
            await editor.uploadAndInsert(file('SDS (v2).pdf'), { placeholder: 'Uploading…', at: 10 });
            expect(el.value).toBe('Read this.\n\n[SDS (v2)](assets/SDS%20%28v2%29.pdf)\n\n');
            expect(editor.dialog).toBeNull();
        });

        it('removes the placeholder and keeps the error for the sidebar when the upload fails', async () => {
            const { editor, el, finish } = uploadingEditor('Step one.', 9, { ok: false, message: 'That file name already exists.' });
            finish();
            const result = await editor.uploadAndInsert(file('image.png'), { name: 'a.png', placeholder: 'Uploading a.png…' });
            expect(result.ok).toBe(false);
            expect(el.value).toBe('Step one.');
            expect(editor.uploadError).toBe('That file name already exists.');
            expect(editor.dialog).toBeNull();
        });

        it('clears an earlier error when the next upload starts', async () => {
            const { editor, finish } = uploadingEditor('', 0, { ok: true, fileName: 'b.pdf' });
            editor.uploadError = 'Old error';
            finish();
            await editor.upload(file('b.pdf'));
            expect(editor.uploadError).toBeNull();
        });
    });
});
