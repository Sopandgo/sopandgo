import { deserialize } from '$app/forms';
import { invalidateAll } from '$app/navigation';
import * as m from '#lib/paraglide/messages.js';

export type DraftUploadResult = { ok: true; fileName: string } | { ok: false; message: string };

/**
 * Uploads a file to the SOP through the draft page's `?/upload` action, without
 * a form, and reloads the page data so the new file is in `assets`. Used by the
 * image dialog's "Upload new…" (and paste or drop of a file). Unlike a form
 * submit, it leaves the page's `form` alone, so typed fields keep their text.
 */
export async function uploadDraftAsset(file: File): Promise<DraftUploadResult> {
    const body = new FormData();
    body.append('file', file);
    try {
        const res = await fetch('?/upload', {
            method: 'POST',
            body,
            headers: { 'x-sveltekit-action': 'true' }
        });
        const result = deserialize(await res.text());
        if (result.type === 'success') {
            await invalidateAll();
            const uploaded = result.data?.uploaded;
            return { ok: true, fileName: typeof uploaded === 'string' ? uploaded : file.name };
        }
        if (result.type === 'failure' && typeof result.data?.uploadError === 'string') {
            return { ok: false, message: result.data.uploadError };
        }
    } catch (err) {
        console.error('Upload failed', err);
    }
    return { ok: false, message: m.error_upload_retry() };
}
