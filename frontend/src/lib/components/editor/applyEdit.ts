import type { Edit, TextState } from '#lib/markdown/edits.js';

/** The textarea's text and selection, which the pure edit functions read (a blurred textarea keeps its selection). */
export function textStateOf(el: HTMLTextAreaElement): TextState {
    return { text: el.value, start: el.selectionStart, end: el.selectionEnd };
}

/**
 * Writes an edit into the textarea and sets the selection it asks for.
 *
 * It replaces only `from..to`, through `execCommand`, so the browser's own
 * undo (Ctrl+Z) takes back the whole toolbar action. `execCommand` is
 * deprecated but still the only way to keep native undo in a textarea. Where
 * it is missing or does nothing, or the textarea can't take focus (it is
 * hidden), `setRangeText` and an `input` event do the same change without
 * undo, and `bind:value` still sees it.
 */
export function applyEdit(el: HTMLTextAreaElement, e: Edit): void {
    const before = el.value;
    const expected = before.slice(0, e.from) + e.insert + before.slice(e.to);

    if (expected !== before) {
        el.focus();
        el.setSelectionRange(e.from, e.to);
        const doc = el.ownerDocument;
        let done = false;
        // execCommand types into whatever has focus, so only use it when that is the textarea.
        if (doc.activeElement === el && typeof doc.execCommand === 'function') {
            try {
                done = e.insert === '' ? doc.execCommand('delete', false, undefined) : doc.execCommand('insertText', false, e.insert);
            } catch {
                done = false;
            }
        }
        if (!done || el.value === before) {
            el.setRangeText(e.insert, e.from, e.to, 'end');
            el.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    el.setSelectionRange(e.selectStart, e.selectEnd);
}
