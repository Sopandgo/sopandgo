import { fail, redirect } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import type { Actions, PageServerLoad } from './$types';
import type { SOPAsset } from '#lib/sdk/types.js';
import { loadDraftBase } from '#lib/server/draftBase.js';
import { editorViewCookieName, editorViewFromCookie } from '#lib/editorView.js';
import {
	messageForAssetUploadFailure,
	messageForPublishFailure
} from '#lib/utils/actionErrorMessages.js';

export const load: PageServerLoad = async ({ parent, locals, cookies }) => {
    const { sop } = await parent();
    // An archived SOP takes no new versions; its page says why
    if (sop.archive) throw redirect(303, `/sops/${sop.id}`);
    
    const loadAssets = async (): Promise<SOPAsset[]> => {
        try {
            // Fetch assets specifically for this SOP container
            return await locals.api.assets.list(sop.id);
        } catch (e) {
            console.error("Failed to load assets:", e);
            return [];
        }
    };

    // A new draft opens with the current version's text (docs/dev/architecture.md)
    const [assets, draft] = await Promise.all([loadAssets(), loadDraftBase(locals.api, sop)]);

    return {
        sop,
        assets,
        ...draft,
        // Side by side or Edit, as last chosen in this browser (applies only from xl)
        editorView: editorViewFromCookie(cookies.get(editorViewCookieName))
    };
};

export const actions: Actions = {
    // Action to Publish the Version
    publish: async ({ request, locals, params }) => {
        const formData = await request.formData();
        const content = formData.get('content')?.toString();
        const changeSummary = formData.get('change_summary')?.toString() ?? '';
        const sopId = params.sop_id;

        if (!content || content.trim().length === 0) {
            return fail(400, { message: m.error_content_required(), content, change_summary: changeSummary });
        }
        if (!changeSummary.trim()) {
            return fail(400, {
                message: m.error_describe_change(),
                content,
                change_summary: changeSummary
            });
        }

        try {
            const res = await locals.api.sops.createVersion(sopId, content, changeSummary.trim());
            throw redirect(303, `/sops/${sopId}/v/${res.id}`);
        } catch (err) {
            if ((err as { status?: number }).status === 303) throw err;
            console.error('Create Version Error:', err);
            const message = messageForPublishFailure(err);
            const status =
                typeof err === 'object' &&
                err !== null &&
                'status' in err &&
                typeof (err as { status: number }).status === 'number'
                    ? (err as { status: number }).status
                    : 500;
            const code = status >= 400 && status < 500 ? status : 500;
            return fail(code, { message, content, change_summary: changeSummary });
        }
    },

    // Action to upload an asset (called by uploadDraftAsset: sidebar, image dialog, paste and drop)
    upload: async ({ request, locals, params }) => {
        const formData = await request.formData();
        const file = formData.get('file') as File;
        const sopId = params.sop_id;

        if (!file || file.size === 0) {
            return fail(400, { uploadError: m.error_select_file() });
        }

        try {
            // The SDK expects (file, sopId)
            const asset = await locals.api.assets.upload(file, sopId);

            // SvelteKit re-runs 'load', refreshing the asset list. `uploaded` is the
            // stored name, so the image dialog can select the new file.
            return { uploadSuccess: true, uploaded: asset?.file_name ?? file.name };

        } catch (err) {
            console.error('Upload Error:', err);
            const uploadError = messageForAssetUploadFailure(err);
            const status =
                typeof err === 'object' &&
                err !== null &&
                'status' in err &&
                typeof (err as { status: number }).status === 'number'
                    ? (err as { status: number }).status
                    : 500;
            const code = status >= 400 && status < 500 ? status : 500;
            return fail(code, { uploadError });
        }
    }
};
