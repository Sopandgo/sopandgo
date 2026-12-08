import { error, fail, redirect } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import { SdkHttpError } from '#lib/sdk/httpError.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
    try {
        return { groups: await locals.api.groups.list() };
    } catch (err) {
        console.error('Failed to load groups:', err);
        throw error(500, m.error_group_save());
    }
};

export const actions: Actions = {
    create: async ({ locals, request }) => {
        const fd = await request.formData();
        const name = String(fd.get('name') ?? '').trim();
        const description = String(fd.get('description') ?? '').trim();
        if (!name) {
            return fail(400, { create: { error: m.error_group_name_required() }, values: { name, description } });
        }

        let id: string;
        try {
            id = (await locals.api.groups.create(name, description)).id;
        } catch (err) {
            console.error('Create group failed:', err);
            const taken = err instanceof SdkHttpError && err.apiError === 'group_name_taken';
            const invalid = err instanceof SdkHttpError && err.status === 400;
            return fail(err instanceof SdkHttpError ? err.status : 500, {
                create: {
                    error: taken
                        ? m.error_group_name_taken()
                        : invalid && err.detail
                          ? err.detail
                          : m.error_group_save()
                },
                values: { name, description }
            });
        }
        // Members come next, on the group's own page.
        throw redirect(303, `/admin/groups/${id}`);
    }
};
