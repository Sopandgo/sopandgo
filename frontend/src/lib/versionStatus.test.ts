import { describe, expect, it } from 'vitest';
import { statusLabel } from './versionStatus';

describe('statusLabel', () => {
    it('names each version status, and an archived SOP', () => {
        expect(['draft', 'rc', 'published', 'rejected', 'superseded', 'archived'].map((s) => statusLabel(s))).toEqual([
            'draft',
            'release candidate',
            'published',
            'rejected',
            'superseded',
            'archived',
        ]);
    });

    it('says the status is unclear for anything else', () => {
        expect(statusLabel('pending')).toBe('status unclear');
        expect(statusLabel(null)).toBe('status unclear');
        expect(statusLabel(undefined)).toBe('status unclear');
    });
});
