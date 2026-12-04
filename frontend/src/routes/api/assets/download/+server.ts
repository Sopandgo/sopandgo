import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const assetIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The API decides what a browser may do with an uploaded file. Dropping one of
// these would let an uploaded page run on this origin, with the reader's session.
const forwardedHeaders = [
    'content-length',
    'content-disposition',
    'content-security-policy'
];

export const GET: RequestHandler = async ({ locals, url }) => {
    // 1. MANDATORY SECURITY CHECK
    // If hooks.server.ts didn't find a user, don't even talk to the Go backend.
    if (!locals.user) {
        throw error(401, 'Unauthorized');
    }

    // const sopId = url.searchParams.get('sopId');
    const sopId = "not-yet-in-use";
    const assetId = url.searchParams.get('id');
    if (!assetId) {
        throw error(400, 'Missing asset ID');
    }
    // The id becomes part of the API path, so nothing but an id may reach it.
    if (!assetIdPattern.test(assetId)) {
        throw error(400, 'Invalid asset ID');
    }

    // 2. FETCH FROM GO BACKEND
    // Since locals.user exists, your SDK will now automatically 
    // attach the Authorization header.
    const res = await locals.api.fetch(`/sops/${sopId}/assets/${assetId}/download`, {
        method: 'GET'
    });

    if (!res.ok || !res.body) {
        // If Go backend says 403, we pass that through
        throw error(res.status, 'Asset not found or access denied');
    }

    const headers = new Headers({
        'Content-Type': res.headers.get('content-type') || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=3600' // Optional: cache for 1 hour
    });
    for (const name of forwardedHeaders) {
        const value = res.headers.get(name);
        if (value) headers.set(name, value);
    }

    // 3. STREAM THE RESPONSE
    return new Response(res.body, { headers });
};
