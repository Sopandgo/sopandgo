import { describe, expect, it } from 'vitest';
import { owedCount } from './groupSigners.js';

const signers = {
    all_readers: 7,
    groups: { bench: ['anna', 'leon'], owners: ['leon', 'sara'], empty: [] }
};

describe('owedCount', () => {
    it('counts every reader when no group is chosen', () => {
        expect(owedCount([], signers)).toBe(7);
    });

    it('counts each person once across the chosen groups', () => {
        expect(owedCount(['bench'], signers)).toBe(2);
        expect(owedCount(['bench', 'owners'], signers)).toBe(3);
    });

    it('is zero when the chosen groups have no one who can sign', () => {
        expect(owedCount(['empty'], signers)).toBe(0);
        expect(owedCount(['unknown'], signers)).toBe(0);
    });
});
