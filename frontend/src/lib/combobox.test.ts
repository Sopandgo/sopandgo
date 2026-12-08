import { describe, expect, it } from 'vitest';
import { matchOptions } from './combobox.js';

const people = [
    { value: 'u1', label: 'Anna Berger', description: 'anna.berger@lab.example.org · Viewer' },
    { value: 'u2', label: 'Anna Berger', description: 'a.berger@lab.example.org · Editor' },
    { value: 'u3', label: 'Leon Fischer', keywords: ['leon.fischer@lab.example.org'] },
    { value: 'u4', label: 'Marianne Lutz', hint: "Can't sign" }
];

describe('matchOptions', () => {
    it('shows every option, up to the limit, when nothing is typed', () => {
        expect(matchOptions(people, '', 10)).toEqual({ shown: people, total: 4 });
        expect(matchOptions(people, '   ', 2)).toEqual({ shown: people.slice(0, 2), total: 4 });
    });

    it('matches the label, the description and keywords, ignoring case', () => {
        expect(matchOptions(people, 'ANN', 10).shown.map((o) => o.value)).toEqual(['u1', 'u2', 'u4']);
        expect(matchOptions(people, 'anna.berger@', 10).shown.map((o) => o.value)).toEqual(['u1']);
        expect(matchOptions(people, 'fischer@lab', 10).shown.map((o) => o.value)).toEqual(['u3']);
        expect(matchOptions(people, 'editor', 10).shown.map((o) => o.value)).toEqual(['u2']);
    });

    it('counts every match, not only the ones shown', () => {
        const result = matchOptions(people, 'a', 2);
        expect(result.shown.map((o) => o.value)).toEqual(['u1', 'u2']);
        expect(result.total).toBe(4);
    });

    it('finds nothing for text no option has', () => {
        expect(matchOptions(people, 'zz', 10)).toEqual({ shown: [], total: 0 });
    });
});
