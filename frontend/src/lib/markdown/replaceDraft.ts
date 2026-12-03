import { applyEdit } from '#lib/components/editor/applyEdit.js';

/**
 * Replace the whole draft in the editor's textarea with `text` as one step the
 * browser can undo (Ctrl+Z). It is `applyEdit` over the full range, so it
 * follows the spec rule "Native undo" the same way as the toolbar. The caret
 * ends up at the start of the new text.
 */
export function replaceDraft(textarea: HTMLTextAreaElement, text: string): void {
    textarea.focus();
    applyEdit(textarea, { from: 0, to: textarea.value.length, insert: text, selectStart: 0, selectEnd: 0 });
}
