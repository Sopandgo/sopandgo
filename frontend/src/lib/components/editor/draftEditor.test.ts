/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { imageDialogEdit, imageDialogStart } from '#lib/markdown/links.js';
import { DraftEditor } from './draftEditor.svelte';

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
});
