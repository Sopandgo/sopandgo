import { isHttpError } from '@sveltejs/kit';
import { describe, expect, it, vi } from 'vitest';
import { GET } from './+server';

const ASSET_ID = '3f2b8c1e-9a4d-4e7b-8c21-5d6f7a8b9c0d';

function run(id: string, upstream: Response = new Response('bytes'), user: unknown = { id: 'u1' }) {
    const fetch = vi.fn(async (_path: string, _options?: unknown) => upstream);
    const url = new URL('http://localhost/api/assets/download');
    url.searchParams.set('id', id);
    const response = Promise.resolve().then(() =>
        GET({ locals: { user, api: { fetch } }, url } as never)
    );
    return { fetch, response };
}

async function statusOf(response: Promise<unknown>): Promise<number | undefined> {
    try {
        await response;
    } catch (err) {
        if (isHttpError(err)) return err.status;
        throw err;
    }
    return undefined;
}

describe('asset download proxy', () => {
    it('keeps the headers that stop an upload from running as a page', async () => {
        const upstream = new Response('<script></script>', {
            headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Disposition': 'attachment; filename=page.html',
                'Content-Security-Policy': 'sandbox',
                'X-Content-Type-Options': 'nosniff'
            }
        });
        const res = (await run(ASSET_ID, upstream).response) as Response;

        expect(res.headers.get('content-type')).toBe('application/octet-stream');
        expect(res.headers.get('content-disposition')).toBe('attachment; filename=page.html');
        expect(res.headers.get('content-security-policy')).toBe('sandbox');
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it('never lets the browser guess the type', async () => {
        const res = (await run(ASSET_ID).response) as Response;
        expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    });

    it('asks the API for the asset', async () => {
        const { fetch, response } = run(ASSET_ID);
        await response;
        expect(fetch).toHaveBeenCalledWith(`/sops/not-yet-in-use/assets/${ASSET_ID}/download`, {
            method: 'GET'
        });
    });

    it.each([
        '../../../admin/backups/export?',
        `${ASSET_ID}/../../x`,
        `${ASSET_ID}?x=1`,
        'not-an-id'
    ])('refuses an id that is not an asset id: %s', async (id) => {
        const { fetch, response } = run(id);
        expect(await statusOf(response)).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
    });

    it('needs a signed-in user', async () => {
        const { fetch, response } = run(ASSET_ID, new Response('bytes'), null);
        expect(await statusOf(response)).toBe(401);
        expect(fetch).not.toHaveBeenCalled();
    });
});
