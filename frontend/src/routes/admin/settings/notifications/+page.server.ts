import { fail } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import { DELIVERY_STATUSES, NOTIFICATION_CHANNELS, NOTIFICATION_EVENTS } from '#lib/notifications.js';
import type {
    DeliveryStatus,
    NotificationChannel,
    NotificationEvent,
    NotificationPreview
} from '#lib/sdk/types.js';
import type { Actions, PageServerLoad } from './$types';

const PAGE_SIZE = 50;

function pick<T extends string>(value: string | null, allowed: readonly T[]): T | '' {
    return allowed.includes(value as T) ? (value as T) : '';
}

export const load: PageServerLoad = async ({ locals, url }) => {
    const filter = {
        status: pick<DeliveryStatus>(url.searchParams.get('status'), DELIVERY_STATUSES),
        channel: pick<NotificationChannel>(url.searchParams.get('channel'), NOTIFICATION_CHANNELS),
        event: pick<NotificationEvent>(url.searchParams.get('event'), NOTIFICATION_EVENTS),
        page: Math.max(1, Math.floor(Number(url.searchParams.get('page'))) || 1)
    };
    const [matrix, activity, versions] = await Promise.all([
        locals.api.admin.getNotifications().catch((err) => {
            console.error('Failed to load notification settings:', err);
            return null;
        }),
        locals.api.admin
            .listDeliveries({
                status: filter.status,
                channel: filter.channel,
                event: filter.event,
                limit: PAGE_SIZE,
                offset: (filter.page - 1) * PAGE_SIZE
            })
            .catch((err) => {
                console.error('Failed to load deliveries:', err);
                return null;
            }),
        locals.api.sops.listRecentPublishes(20).catch(() => [])
    ]);
    return { matrix, activity, versions, filter, pageSize: PAGE_SIZE };
};

type PreviewInput = { event: NotificationEvent; version_id: string };

function previewInput(fd: FormData): PreviewInput | null {
    const event = pick<NotificationEvent>(String(fd.get('event') ?? ''), NOTIFICATION_EVENTS);
    if (!event) return null;
    return { event, version_id: String(fd.get('version_id') ?? '').trim() };
}

function previewError(err: unknown): string {
    const code = err instanceof Error ? err.message : '';
    if (code === 'VERSION_NOT_FOUND') return m.notifications_preview_version_missing();
    if (code === 'PREVIEW_INVALID') return m.notifications_preview_version_required();
    console.error('Notification preview failed:', err);
    return m.notifications_preview_failed();
}

async function runPreview(
    locals: App.Locals,
    input: PreviewInput
): Promise<{ input: PreviewInput; result?: NotificationPreview; error?: string }> {
    try {
        const result = await locals.api.admin.previewNotification({
            event: input.event,
            version_id: input.version_id || undefined
        });
        return { input, result };
    } catch (err) {
        return { input, error: previewError(err) };
    }
}

export const actions: Actions = {
    saveRoutes: async ({ locals, request }) => {
        const fd = await request.formData();
        const routes: Partial<Record<NotificationEvent, Partial<Record<NotificationChannel, boolean>>>> = {};
        for (const event of NOTIFICATION_EVENTS) {
            routes[event] = {};
            for (const channel of NOTIFICATION_CHANNELS) {
                routes[event]![channel] = fd.get(`route:${event}:${channel}`) === 'on';
            }
        }
        const ops_email = String(fd.get('ops_email') ?? '').trim();
        try {
            await locals.api.admin.updateNotifications({ routes, ops_email });
            return { saveRoutes: { ok: true } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            if (code.includes('address')) {
                return fail(400, { saveRoutes: { error: m.notifications_ops_email_invalid() } });
            }
            console.error('Saving notification routes failed:', err);
            return fail(500, { saveRoutes: { error: m.notifications_save_failed() } });
        }
    },

    preview: async ({ locals, request }) => {
        const input = previewInput(await request.formData());
        if (!input) return fail(400, { preview: { error: m.notifications_preview_failed() } });
        const preview = await runPreview(locals, input);
        return preview.error ? fail(400, { preview }) : { preview };
    },

    // Sends the previewed message on one channel to the signed-in admin only,
    // then shows the same preview again.
    sendPreview: async ({ locals, request }) => {
        const fd = await request.formData();
        const input = previewInput(fd);
        const channel = pick<NotificationChannel>(String(fd.get('channel') ?? ''), NOTIFICATION_CHANNELS);
        if (!input || !channel) return fail(400, { preview: { error: m.notifications_preview_failed() } });
        const preview = await runPreview(locals, input);
        try {
            await locals.api.admin.sendNotificationPreview({
                event: input.event,
                version_id: input.version_id || undefined,
                channel
            });
            return { preview, sendPreview: { channel, ok: true } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            const error =
                code === 'CHANNEL_NOT_READY'
                    ? m.notifications_send_not_ready()
                    : code === 'PREVIEW_INVALID'
                      ? m.notifications_send_no_address()
                      : m.notifications_send_failed({ error: code });
            return fail(400, { preview, sendPreview: { channel, error } });
        }
    },

    resend: async ({ locals, request }) => {
        const id = String((await request.formData()).get('id') ?? '');
        try {
            await locals.api.admin.resendDelivery(id);
            return { resend: { id, ok: true } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            if (code !== 'NOT_RESENDABLE' && code !== 'DELIVERY_NOT_FOUND') {
                console.error('Resend failed:', err);
            }
            return fail(400, { resend: { id, error: m.notifications_resend_failed() } });
        }
    }
};
