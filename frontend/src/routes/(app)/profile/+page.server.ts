import { redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
    if (!locals.user) {
        throw redirect(303, '/login');
    }
    const [signatureStatus, groups] = await Promise.all([
        locals.api.auth.getSignatureStatus().catch(() => []),
        locals.api.groups.mine().catch(() => null)
    ]);

    return {
        user: locals.user,
        signatureStatus,
        groups
    };
};
