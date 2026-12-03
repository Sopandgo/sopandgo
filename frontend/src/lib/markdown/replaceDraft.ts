/**
 * Replace the whole draft in the editor's textarea with `text` as one step the
 * browser can undo (Ctrl+Z), following the spec rule "Native undo":
 * `document.execCommand('insertText')` over the full range, and when that is
 * unavailable (hidden textarea, old browser), `setRangeText` plus an `input`
 * event so Svelte's `bind:value` still sees the new text.
 */
export function replaceDraft(textarea: HTMLTextAreaElement, text: string): void {
    textarea.focus();
    textarea.select();
    if (document.activeElement === textarea && insertText(text) && textarea.value === text) return;

    textarea.setRangeText(text, 0, textarea.value.length, 'start');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

function insertText(text: string): boolean {
    if (typeof document.execCommand !== 'function') return false;
    try {
        return document.execCommand('insertText', false, text);
    } catch {
        return false;
    }
}
