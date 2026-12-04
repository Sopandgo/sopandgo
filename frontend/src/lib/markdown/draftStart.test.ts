import { describe, expect, it } from 'vitest';
import { hasOwnEdits, showStartChoices, startsTyping, type StartChoicesState } from './draftStart';

describe('hasOwnEdits', () => {
    const cases: Array<[string, string, string | null, boolean]> = [
        ['untouched base text', '## Purpose\n\nText\n', '## Purpose\n\nText\n', false],
        ['one changed word', '## Purpose\n\nTexts\n', '## Purpose\n\nText\n', true],
        ['a removed trailing newline', '## Purpose\n\nText', '## Purpose\n\nText\n', true],
        ['line endings the textarea turned into LF', 'a\nb\n', 'a\r\nb\r\n', false],
        ['an empty draft with no base', '', null, false],
        ['only blank lines with no base', '\n\n  ', null, false],
        ['typed text with no base', 'Hello', null, true]
    ];

    for (const [name, content, startedFrom, expected] of cases) {
        it(`${expected ? 'counts' : 'ignores'} ${name}`, () => {
            expect(hasOwnEdits(content, startedFrom)).toBe(expected);
        });
    }
});

describe('showStartChoices', () => {
    const first: StartChoicesState = { firstVersion: true, content: '', submitted: undefined, startedTyping: false };
    const cases: Array<[string, Partial<StartChoicesState>, boolean]> = [
        ["an SOP's first version with an empty draft", {}, true],
        ['an SOP that already has versions', { firstVersion: false }, false],
        ['a draft with text (an outline or a Word import)', { content: '## Purpose\n' }, false],
        ['only blank lines', { content: '\n  \n' }, true],
        ['after "Start typing" or a click into the box', { startedTyping: true }, false],
        ['the text that came back after a failed publish', { submitted: '## Purpose\n' }, false],
        ['an empty text that came back after a failed publish', { submitted: '' }, true]
    ];

    for (const [name, change, expected] of cases) {
        it(`${expected ? 'shows' : 'hides'} for ${name}`, () => {
            expect(showStartChoices({ ...first, ...change })).toBe(expected);
        });
    }
});

describe('startsTyping', () => {
    const key = (k: string, mods: Partial<Record<'ctrlKey' | 'metaKey' | 'altKey', boolean>> = {}) => ({
        key: k,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        ...mods
    });
    const cases: Array<[string, ReturnType<typeof key>, boolean, boolean]> = [
        ['a letter', key('a'), false, true],
        ['a letter on a choice button', key('a'), true, true],
        ['a non-Latin character', key('ä'), false, true],
        ['Space on a choice button (it presses the button)', key(' '), true, false],
        ['Space elsewhere in the panel', key(' '), false, true],
        ['Enter', key('Enter'), false, false],
        ['Tab', key('Tab'), false, false],
        ['an arrow key', key('ArrowDown'), false, false],
        ['a shortcut with Ctrl', key('v', { ctrlKey: true }), false, false],
        ['a shortcut with Cmd', key('c', { metaKey: true }), false, false],
        ['AltGr (Ctrl+Alt) typing a character', key('@', { ctrlKey: true, altKey: true }), false, true]
    ];

    for (const [name, event, onButton, expected] of cases) {
        it(`${expected ? 'starts' : 'does not start'} typing for ${name}`, () => {
            expect(startsTyping(event, onButton)).toBe(expected);
        });
    }
});
