import { fail } from '@sveltejs/kit';
import * as m from '#lib/paraglide/messages.js';
import { isSlackHost } from '#lib/notifications.js';
import type { Actions, PageServerLoad } from './$types';
/** The channel's own answer when a test reached it and failed, already free of secrets. */
function sendFailure(msg: string): string {
    const prefix = 'failed to send test notification: ';
    return msg.startsWith(prefix) ? msg.slice(prefix.length) : '';
}

export const load: PageServerLoad = async ({ locals }) => {
    let integrations = null;
    try {
        integrations = await locals.api.admin.getIntegrationSettings();
    } catch (err) {
        console.error('Failed to load integration settings:', err);
    }
    return { integrations };
};

export const actions: Actions = {
    saveSlack: async ({ locals, request }) => {
        const fd = await request.formData();
        const enabled = fd.get('enabled') === 'on';
        const webhook_url = String(fd.get('webhook_url') ?? '').trim();
        try {
            await locals.api.admin.updateSlackIntegration({ enabled, webhook_url });
            // Saved either way: Mattermost and Rocket.Chat take Slack messages on their own hosts.
            const warning = webhook_url && !isSlackHost(webhook_url) ? m.settings_slack_host_warning() : undefined;
            return { saveSlack: { ok: true, warning } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            if (code === 'SMTP_ENCRYPTION_KEY_MISSING') {
                return fail(400, {
                    saveSlack: {
                        error: m.error_slack_key()
                    }
                });
            }
            console.error('Slack save failed:', err);
            return fail(500, {
                saveSlack: { error: code.startsWith('slack') || code.includes('URL') ? code : m.error_slack_save() }
            });
        }
    },

    saveGotify: async ({ locals, request }) => {
        const fd = await request.formData();
        const enabled = fd.get('enabled') === 'on';
        const url = String(fd.get('url') ?? '').trim();
        const token = String(fd.get('token') ?? '');
        const allow_private_network = fd.get('allow_private_network') === 'on';
        try {
            await locals.api.admin.updateGotifyIntegration({ enabled, url, token, allow_private_network });
            return { saveGotify: { ok: true } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            if (code === 'SMTP_ENCRYPTION_KEY_MISSING') {
                return fail(400, {
                    saveGotify: {
                        error: m.error_gotify_key()
                    }
                });
            }
            console.error('Gotify save failed:', err);
            return fail(500, {
                saveGotify: { error: m.error_gotify_save() }
            });
        }
    },

    saveWebhook: async ({ locals, request }) => {
        const fd = await request.formData();
        const enabled = fd.get('enabled') === 'on';
        const url = String(fd.get('url') ?? '').trim();
        const bearer_token = String(fd.get('bearer_token') ?? '');
        const allow_private_network = fd.get('allow_private_network') === 'on';
        try {
            const signingSecret = await locals.api.admin.updateWebhookIntegration({
                enabled,
                url,
                bearer_token,
                allow_private_network
            });
            return { saveWebhook: { ok: true, signingSecret } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            if (code === 'SMTP_ENCRYPTION_KEY_MISSING') {
                return fail(400, {
                    saveWebhook: {
                        error: m.error_webhook_key()
                    }
                });
            }
            console.error('Webhook save failed:', err);
            return fail(500, {
                saveWebhook: { error: m.error_webhook_save() }
            });
        }
    },

    // The header toggle: flips only `enabled`. Plain URLs are sent back as stored
    // (the backend overwrites them); blank secrets and an omitted private-network
    // choice keep the stored ones.
    setEnabled: async ({ locals, request }) => {
        const fd = await request.formData();
        const channel = String(fd.get('channel') ?? '');
        const enabled = fd.get('enabled') === 'on';
        if (channel !== 'slack' && channel !== 'gotify' && channel !== 'webhook') {
            return fail(400, { setEnabled: { channel, error: m.settings_integration_toggle_error() } });
        }
        try {
            const current = await locals.api.admin.getIntegrationSettings();
            const { url = '' } = current[channel];
            if (channel === 'slack') {
                await locals.api.admin.updateSlackIntegration({ enabled, webhook_url: '' });
            } else if (channel === 'gotify') {
                await locals.api.admin.updateGotifyIntegration({ enabled, url, token: '' });
            } else {
                await locals.api.admin.updateWebhookIntegration({ enabled, url, bearer_token: '' });
            }
            return { setEnabled: { channel, ok: true } };
        } catch (err: unknown) {
            console.error(`${channel} toggle failed:`, err);
            return fail(500, { setEnabled: { channel, error: m.settings_integration_toggle_error() } });
        }
    },

    testSlack: async ({ locals }) => {
        try {
            await locals.api.admin.sendIntegrationTest('slack');
            return { testSlack: { ok: true } };
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : '';
            if (msg === 'INTEGRATION_TEST_NOT_READY') {
                return fail(400, { testSlack: { error: m.error_slack_test_first() } });
            }
            console.error('Slack test failed:', err);
            const detail = sendFailure(msg);
            return fail(500, { testSlack: { error: detail ? m.integration_test_failed({ error: detail }) : m.error_slack_test() } });
        }
    },

    testGotify: async ({ locals }) => {
        try {
            await locals.api.admin.sendIntegrationTest('gotify');
            return { testGotify: { ok: true } };
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : '';
            if (msg === 'INTEGRATION_TEST_NOT_READY') {
                return fail(400, { testGotify: { error: m.error_gotify_test_first() } });
            }
            console.error('Gotify test failed:', err);
            const detail = sendFailure(msg);
            return fail(500, { testGotify: { error: detail ? m.integration_test_failed({ error: detail }) : m.error_gotify_test() } });
        }
    },

    testWebhook: async ({ locals }) => {
        try {
            await locals.api.admin.sendIntegrationTest('webhook');
            return { testWebhook: { ok: true } };
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : '';
            if (msg === 'INTEGRATION_TEST_NOT_READY') {
                return fail(400, { testWebhook: { error: m.error_webhook_test_first() } });
            }
            console.error('Webhook test failed:', err);
            const detail = sendFailure(msg);
            return fail(500, { testWebhook: { error: detail ? m.integration_test_failed({ error: detail }) : m.error_webhook_test() } });
        }
    },

    // Makes a new signing secret. The previous one keeps signing beside it for
    // 24 hours, so receivers can switch over. The secret is shown only now.
    rotateSigning: async ({ locals }) => {
        try {
            const secret = await locals.api.admin.rotateWebhookSigningSecret();
            return { rotateSigning: { ok: true, secret } };
        } catch (err: unknown) {
            const code = err instanceof Error ? err.message : '';
            if (code === 'SMTP_ENCRYPTION_KEY_MISSING') {
                return fail(400, { rotateSigning: { error: m.error_webhook_key() } });
            }
            console.error('Webhook signing secret rotation failed:', err);
            return fail(500, { rotateSigning: { error: m.settings_webhook_signing_failed() } });
        }
    }
};
