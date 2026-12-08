import { error, fail } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import { SdkHttpError } from '#lib/sdk/httpError.js';
import { favorite, unfavorite } from '#lib/server/favoriteActions.js';
import { verifyAsset } from '#lib/server/integrityActions.js';
import type { Actions, PageServerLoad } from './$types';

const MAX_ARCHIVE_REASON = 500;

// Approvers and admins set an SOP's groups and see its signature coverage
// (sop:sign:approver, training:read).
const SIGN_OFF_ROLES = ['admin', 'approver'];

export const load: PageServerLoad = async ({ locals, parent }) => {
  const { sop } = await parent();
  const signsOff = SIGN_OFF_ROLES.includes(locals.user?.role ?? '');

  try {
    const [versions, assets, allTags, allGroups, signers] = await Promise.all([
      locals.api.sops.listVersions(sop.id),
      locals.api.assets.list(sop.id),
      locals.api.tags.list(),
      signsOff ? locals.api.groups.list() : Promise.resolve([]),
      // How many people each choice of groups reaches; without it the picker just leaves the count out
      signsOff
        ? locals.api.groups.signers().catch((err) => {
            console.error('Group signers load error:', err);
            return null;
          })
        : Promise.resolve(null)
    ]);
    // A failed coverage request shows its own message; the page still loads.
    const coverage = signsOff
      ? await locals.api.sops
          .trainingCoverage(sop.id)
          .then((rows) => rows[0] ?? null)
          .catch((err) => {
            console.error('SOP coverage load error:', err);
            return null;
          })
      : undefined;

    return { sop, versions, assets, allTags, allGroups, signers, coverage };
  } catch (err) {
    console.error('SOP Page Load Error:', err);
    throw error(500, 'Could not load SOP page data');
  }
};

export const actions: Actions = {
  verifyAsset,

  // One field for both cases: attach the tag with this title, or create it first
  add_tag: async ({ locals, request, params }) => {
    const form = await request.formData();
    const title = String(form.get('title') ?? '').trim();
    const sopId = params.sop_id;

    if (!sopId) return fail(400, { message: m.error_missing_sop() });
    if (!title) return fail(400, { message: m.error_missing_title() });

    let tagId: string;
    try {
      const existing = (await locals.api.tags.list()).find(
        (t) => t.title.toLowerCase() === title.toLowerCase()
      );
      if (existing && existing.is_active === false) {
        return fail(409, { message: m.error_tag_retired({ title: existing.title }) });
      }
      tagId = existing ? existing.id : (await locals.api.tags.create(title)).id;
    } catch (err) {
      console.error('ADD_TAG Error:', err);
      if ((err as Error)?.message === 'TAG_ALREADY_EXISTS') {
        return fail(409, { message: m.error_tag_exists() });
      }
      return fail(500, { message: m.error_create_tag() });
    }

    try {
      await locals.api.sops.attachTag(sopId, tagId);
      return { success: true };
    } catch (err) {
      console.error('ATTACH_TAG Error:', err);
      return fail(500, { message: m.error_attach_tag() });
    }
  },

  detach_tag: async ({ locals, request, params }) => {
    const form = await request.formData();
    const tagId = String(form.get('tag_id') ?? '').trim();
    const sopId = params.sop_id;

    if (!sopId) return fail(400, { message: m.error_missing_sop() });
    if (!tagId) return fail(400, { message: m.error_missing_tag() });

    try {
      await locals.api.sops.detachTag(sopId, tagId);
      return { success: true };
    } catch (err) {
      console.error('DETACH_TAG Error:', err);
      return fail(500, { message: m.error_detach_tag() });
    }
  },

  // Replaces the SOP's groups; none ticked puts it back on every reader.
  set_groups: async ({ locals, request, params }) => {
    const form = await request.formData();
    const groupIds = form.getAll('group_id').map(String).filter(Boolean);
    try {
      await locals.api.groups.setForSOP(params.sop_id, groupIds);
      return { action: 'set_groups', saved: true };
    } catch (err) {
      console.error('SET_SOP_GROUPS Error:', err);
      return fail(err instanceof SdkHttpError ? err.status : 500, {
        action: 'set_groups',
        message: m.error_sop_groups()
      });
    }
  },

  archive: async ({ locals, request, params }) => {
    const form = await request.formData();
    const reason = String(form.get('reason') ?? '').trim();

    if (!reason) {
      return fail(400, { action: 'archive', message: m.error_archive_reason() });
    }
    if ([...reason].length > MAX_ARCHIVE_REASON) {
      return fail(400, {
        action: 'archive',
        message: m.error_reject_reason_long({ max: String(MAX_ARCHIVE_REASON) }),
        reason
      });
    }

    try {
      await locals.api.sops.archive(params.sop_id, reason);
      return { success: true };
    } catch (err) {
      console.error('ARCHIVE_SOP Error:', err);
      // A release candidate waiting for review is the conflict people can fix here
      const message =
        err instanceof SdkHttpError && err.status === 409
          ? m.sop_archive_rc_hint()
          : m.error_archive_failed();
      return fail(err instanceof SdkHttpError ? err.status : 500, { action: 'archive', message, reason });
    }
  },

  unarchive: async ({ locals, params }) => {
    try {
      await locals.api.sops.unarchive(params.sop_id);
      return { success: true };
    } catch (err) {
      console.error('UNARCHIVE_SOP Error:', err);
      return fail(err instanceof SdkHttpError ? err.status : 500, {
        action: 'unarchive',
        message: m.error_unarchive_failed()
      });
    }
  },

  favorite,
  unfavorite
};
