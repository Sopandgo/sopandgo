import { describe, expect, it } from 'vitest';
import { hasOwnEdits } from './draftStart';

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
