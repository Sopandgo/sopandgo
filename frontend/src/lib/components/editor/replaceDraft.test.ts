/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { replaceDraft } from './replaceDraft';

function textarea(value: string): HTMLTextAreaElement {
    const el = document.createElement('textarea');
    el.value = value;
    document.body.append(el);
    return el;
}

afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
});

describe('replaceDraft', () => {
    it('replaces the whole text and tells bind:value about it', () => {
        const el = textarea('## Purpose\n\nOld text\n');
        const inputs: string[] = [];
        el.addEventListener('input', () => inputs.push(el.value));

        replaceDraft(el, '## Scope\n\nNew text\n');

        expect(el.value).toBe('## Scope\n\nNew text\n');
        expect(inputs).toEqual(['## Scope\n\nNew text\n']);
    });

    it("uses the browser's undoable insert when it is available", () => {
        const el = textarea('old');
        const insertText = vi.fn((command: string, _ui: boolean, text: string) => {
            if (command !== 'insertText' || document.activeElement !== el) return false;
            el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
            el.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        });
        Object.defineProperty(document, 'execCommand', { value: insertText, configurable: true });
        const inputs: string[] = [];
        el.addEventListener('input', () => inputs.push(el.value));

        replaceDraft(el, 'new text');

        expect(insertText).toHaveBeenCalledWith('insertText', false, 'new text');
        expect(el.value).toBe('new text');
        expect(inputs).toEqual(['new text']);
        delete (document as { execCommand?: unknown }).execCommand;
    });

    it('can empty the draft', () => {
        const el = textarea('something');

        replaceDraft(el, '');

        expect(el.value).toBe('');
    });
});
