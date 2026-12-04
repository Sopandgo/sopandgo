import { isRedirect } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SOPDetail, SOPVersionPointer, SOPVersionStatus, SOPVersionSummary } from '#lib/sdk/types.js';
import { load } from './+page.server';

function pointer(id: string, version: number, status: SOPVersionStatus): SOPVersionPointer {
    return { id, version, status, created_at: '2026-11-14T10:00:00Z' };
}

function sopDetail(overrides: Partial<SOPDetail> = {}): SOPDetail {
    return {
        id: 'sop-1',
        title: 'Glycerol stocks',
        latest_version: null,
        published_version: null,
        published_version_id: null,
        archive: null,
        ...overrides
    } as SOPDetail;
}

/** Version texts the fake API serves, by version id. */
function fakeApi(texts: Record<string, { version: number; status: SOPVersionStatus; content: string }>) {
    const getVersionSummary = vi.fn(async (id: string) => {
        const text = texts[id];
        if (!text) throw new Error('FETCH_SUMMARY_FAILED');
        return { id, ...text } as SOPVersionSummary;
    });
    return {
        getVersionSummary,
        api: {
            sops: { getVersionSummary },
            assets: { list: vi.fn(async () => []) }
        }
    };
}

function runLoad(sop: SOPDetail, api: unknown, cookieJar: Record<string, string> = {}) {
    const cookies = { get: (name: string) => cookieJar[name] };
    return load({ parent: async () => ({ sop }), locals: { api }, cookies } as never) as Promise<{
        base: { id: string; version: number; status: SOPVersionStatus; content: string } | null;
        newer: { id: string; version: number; status: SOPVersionStatus; content: string } | null;
        baseLoadFailed: boolean;
        editorView: 'edit' | 'split';
    }>;
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('new draft load', () => {
    it('opens in the editor view last chosen in this browser', async () => {
        const { api } = fakeApi({});
        expect((await runLoad(sopDetail(), api)).editorView).toBe('edit');
        expect((await runLoad(sopDetail(), api, { editor_view: 'split' })).editorView).toBe('split');
        expect((await runLoad(sopDetail(), api, { editor_view: 'bogus' })).editorView).toBe('edit');
    });

    it('starts from the published version, byte for byte', async () => {
        const content = '## Purpose\r\n\nKeep stocks at -80 °C.  \n\n| A | B |\n| --- | --- |\n';
        const { api } = fakeApi({ v3: { version: 3, status: 'published', content } });
        const sop = sopDetail({
            latest_version: pointer('v3', 3, 'published'),
            published_version: 3,
            published_version_id: 'v3'
        });

        const data = await runLoad(sop, api);

        expect(data.base).toEqual({ id: 'v3', version: 3, status: 'published', content });
        expect(data.newer).toBeNull();
        expect(data.baseLoadFailed).toBe(false);
    });

    it('starts from the newest version when nothing is published', async () => {
        const { api } = fakeApi({ v2: { version: 2, status: 'rejected', content: '## Steps\n' } });
        const sop = sopDetail({ latest_version: pointer('v2', 2, 'rejected') });

        const data = await runLoad(sop, api);

        expect(data.base).toEqual({ id: 'v2', version: 2, status: 'rejected', content: '## Steps\n' });
        expect(data.newer).toBeNull();
    });

    it('opens empty for an SOP without versions', async () => {
        const { api, getVersionSummary } = fakeApi({});

        const data = await runLoad(sopDetail(), api);

        expect(data.base).toBeNull();
        expect(data.newer).toBeNull();
        expect(data.baseLoadFailed).toBe(false);
        expect(getVersionSummary).not.toHaveBeenCalled();
    });

    it('starts from the published version and offers a newer draft', async () => {
        const { api } = fakeApi({
            v3: { version: 3, status: 'published', content: 'published text\n' },
            v4: { version: 4, status: 'draft', content: 'draft text\n' }
        });
        const sop = sopDetail({
            latest_version: pointer('v4', 4, 'draft'),
            published_version: 3,
            published_version_id: 'v3'
        });

        const data = await runLoad(sop, api);

        expect(data.base).toEqual({ id: 'v3', version: 3, status: 'published', content: 'published text\n' });
        expect(data.newer).toEqual({ id: 'v4', version: 4, status: 'draft', content: 'draft text\n' });
    });

    it('falls back to an empty draft with a warning when the base text cannot be loaded', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { api } = fakeApi({ v4: { version: 4, status: 'draft', content: 'draft text\n' } });
        const sop = sopDetail({
            latest_version: pointer('v4', 4, 'draft'),
            published_version: 3,
            published_version_id: 'v3'
        });

        const data = await runLoad(sop, api);

        expect(data.base).toBeNull();
        expect(data.newer).toBeNull();
        expect(data.baseLoadFailed).toBe(true);
        expect(logged).toHaveBeenCalled();
    });

    it('drops only the offer when the newer draft cannot be loaded', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { api } = fakeApi({ v3: { version: 3, status: 'published', content: 'published text\n' } });
        const sop = sopDetail({
            latest_version: pointer('v4', 4, 'rc'),
            published_version: 3,
            published_version_id: 'v3'
        });

        const data = await runLoad(sop, api);

        expect(data.base?.content).toBe('published text\n');
        expect(data.newer).toBeNull();
        expect(data.baseLoadFailed).toBe(false);
    });

    it('still sends an archived SOP back to its page', async () => {
        const { api } = fakeApi({});
        const sop = sopDetail({ archive: { archived_at: '2026-11-01T00:00:00Z' } as SOPDetail['archive'] });

        const outcome = await runLoad(sop, api).catch((err: unknown) => err);

        expect(isRedirect(outcome)).toBe(true);
        expect(outcome).toMatchObject({ status: 303, location: '/sops/sop-1' });
    });
});
