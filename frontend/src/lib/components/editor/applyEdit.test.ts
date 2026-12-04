/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, textStateOf } from './applyEdit';

function textarea(value: string): HTMLTextAreaElement {
    const el = document.createElement('textarea');
    el.value = value;
    document.body.append(el);
    return el;
}

type ExecCommand = (command: string, showUI?: boolean, value?: string) => boolean;

/** jsdom has no execCommand; install one for a test. */
function mockExecCommand(impl: ExecCommand = () => false) {
    const exec = vi.fn(impl);
    Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
    return exec;
}

afterEach(() => {
    delete (document as { execCommand?: unknown }).execCommand;
    document.body.innerHTML = '';
});

describe('applyEdit', () => {
    it('falls back to setRangeText and fires input when the browser has no execCommand', () => {
        const el = textarea('Mix the buffer well.');
        const inputs: string[] = [];
        el.addEventListener('input', () => inputs.push(el.value));

        applyEdit(el, { from: 8, to: 14, insert: '**buffer**', selectStart: 10, selectEnd: 16 });

        expect(el.value).toBe('Mix the **buffer** well.');
        expect(inputs).toEqual(['Mix the **buffer** well.']);
        expect([el.selectionStart, el.selectionEnd]).toEqual([10, 16]);
    });

    it('uses insertText on the replaced span, so the browser can undo it', () => {
        const el = textarea('Mix the buffer well.');
        const exec = mockExecCommand((command, _ui, value) => {
            // What a browser does: replace the selection and fire input.
            expect([el.selectionStart, el.selectionEnd]).toEqual([8, 14]);
            el.setRangeText(command === 'insertText' ? (value ?? '') : '', el.selectionStart, el.selectionEnd, 'end');
            el.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        });
        const inputs: string[] = [];
        el.addEventListener('input', () => inputs.push(el.value));

        applyEdit(el, { from: 8, to: 14, insert: '**buffer**', selectStart: 10, selectEnd: 16 });

        expect(exec).toHaveBeenCalledWith('insertText', false, '**buffer**');
        expect(el.value).toBe('Mix the **buffer** well.');
        expect(inputs).toHaveLength(1);
        expect([el.selectionStart, el.selectionEnd]).toEqual([10, 16]);
    });

    it('deletes with the delete command when nothing is inserted', () => {
        const el = textarea('- one');
        const exec = mockExecCommand();

        applyEdit(el, { from: 0, to: 2, insert: '', selectStart: 0, selectEnd: 0 });

        expect(exec).toHaveBeenCalledWith('delete', false, undefined);
        expect(el.value).toBe('one');
    });

    it('falls back when insertText reports success but changes nothing', () => {
        const el = textarea('one');
        mockExecCommand(() => true);

        applyEdit(el, { from: 0, to: 0, insert: '- ', selectStart: 5, selectEnd: 5 });

        expect(el.value).toBe('- one');
        expect([el.selectionStart, el.selectionEnd]).toEqual([5, 5]);
    });

    it('never types into another field when the textarea cannot take focus', () => {
        const other = document.createElement('input');
        document.body.append(other);
        other.focus();
        const el = textarea('one');
        // A hidden textarea (Preview tab) refuses focus.
        el.focus = () => {};
        const exec = mockExecCommand(() => true);

        applyEdit(el, { from: 0, to: 0, insert: '- ', selectStart: 5, selectEnd: 5 });

        expect(exec).not.toHaveBeenCalled();
        expect(other.value).toBe('');
        expect(el.value).toBe('- one');
    });

    it('only moves the selection when the edit changes nothing', () => {
        const el = textarea('- one');
        const exec = mockExecCommand();
        const input = vi.fn();
        el.addEventListener('input', input);

        applyEdit(el, { from: 3, to: 3, insert: '', selectStart: 2, selectEnd: 5 });

        expect(exec).not.toHaveBeenCalled();
        expect(input).not.toHaveBeenCalled();
        expect([el.selectionStart, el.selectionEnd]).toEqual([2, 5]);
    });
});

describe('textStateOf', () => {
    it('reads the text and the selection, which a blurred textarea keeps', () => {
        const el = textarea('Mix well.');
        el.setSelectionRange(4, 8);
        el.blur();
        expect(textStateOf(el)).toEqual({ text: 'Mix well.', start: 4, end: 8 });
    });
});
