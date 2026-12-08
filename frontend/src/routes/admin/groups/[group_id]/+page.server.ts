import { error, fail, redirect } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import { GroupInUseError } from '#lib/sdk/groups.js';
import { SdkHttpError } from '#lib/sdk/httpError.js';
import type { GroupSOP } from '#lib/sdk/types.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params }) => {
    const group = (await locals.api.groups.list()).find((g) => g.id === params.group_id);
    if (!group) throw error(404, m.error_group_not_found());

    try {
        const [members, sops, users] = await Promise.all([
            locals.api.groups.members(group.id),
            locals.api.groups.sops(group.id),
            locals.api.admin.listUsers()
        ]);
        return { group, members, sops, users };
    } catch (err) {
        console.error('Failed to load group:', err);
        throw error(500, m.error_group_load());
    }
};

function status(err: unknown) {
    return err instanceof SdkHttpError ? err.status : 500;
}

export const actions: Actions = {
    update: async ({ locals, request, params }) => {
        const fd = await request.formData();
        const name = String(fd.get('name') ?? '').trim();
        const description = String(fd.get('description') ?? '').trim();
        if (!name) return fail(400, { update: { ok: false, error: m.error_group_name_required() } });
        try {
            await locals.api.groups.update(params.group_id, name, description);
            return { update: { ok: true, error: '' } };
        } catch (err) {
            console.error('Update group failed:', err);
            const taken = err instanceof SdkHttpError && err.apiError === 'group_name_taken';
            return fail(status(err), { update: { ok: false, error: taken ? m.error_group_name_taken() : m.error_group_save() } });
        }
    },

    add_member: async ({ locals, request, params }) => {
        const userId = String((await request.formData()).get('user_id') ?? '').trim();
        if (!userId) return fail(400, { member: { ok: false, error: m.error_missing_user() } });
        try {
            await locals.api.groups.addMember(params.group_id, userId);
            return { member: { ok: true, error: '' } };
        } catch (err) {
            console.error('Add group member failed:', err);
            return fail(status(err), { member: { ok: false, error: m.error_group_member() } });
        }
    },

    remove_member: async ({ locals, request, params }) => {
        const userId = String((await request.formData()).get('user_id') ?? '').trim();
        if (!userId) return fail(400, { member: { ok: false, error: m.error_missing_user() } });
        try {
            await locals.api.groups.removeMember(params.group_id, userId);
            return { member: { ok: true, error: '' } };
        } catch (err) {
            console.error('Remove group member failed:', err);
            return fail(status(err), { member: { ok: false, error: m.error_group_member() } });
        }
    },

    delete: async ({ locals, params }) => {
        try {
            await locals.api.groups.remove(params.group_id);
        } catch (err) {
            if (err instanceof GroupInUseError) {
                return fail(409, { delete: { error: m.group_in_use(), sops: err.sops } });
            }
            console.error('Delete group failed:', err);
            return fail(status(err), { delete: { error: m.error_group_delete(), sops: [] as GroupSOP[] } });
        }
        throw redirect(303, '/admin/groups');
    }
};
