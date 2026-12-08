import { describe, expect, it } from 'vitest';
import {
    DELIVERY_STATUSES,
    NOTIFICATION_CHANNELS,
    NOTIFICATION_EVENTS,
    channelLabel,
    eventLabel,
    isSlackHost,
    mandatoryReasonLabel,
    previewFromForm,
    reasonLabel,
    routeField,
    routesFromForm,
    statusBadge,
    statusLabel
} from './notifications';

// The reasons internal/notify/model.go reports, plus the restore that cancels
// queued deliveries. A new one there needs words here.
const BACKEND_REASONS = [
    'routed',
    'reader',
    'approver',
    'author',
    'admin',
    'ops_address',
    'actor',
    'inactive',
    'no_email',
    'opted_out',
    'route_off',
    'channel_off',
    'not_configured',
    'mail_off',
    'no_author',
    'not_required',
    'backup_restored'
];

describe('notification labels', () => {
    it('names every event, channel, status and reason instead of showing its code', () => {
        for (const event of NOTIFICATION_EVENTS) expect(eventLabel(event)).not.toBe(event);
        for (const channel of NOTIFICATION_CHANNELS) expect(channelLabel(channel)).not.toBe(channel);
        for (const status of DELIVERY_STATUSES) expect(statusLabel(status)).not.toBe(status);
        for (const reason of BACKEND_REASONS) expect(reasonLabel(reason)).not.toBe(reason);
    });

    it('shows an unknown code as it is rather than nothing', () => {
        expect(reasonLabel('something_new')).toBe('something_new');
        expect(eventLabel('something_new')).toBe('something_new');
    });

    it('keeps red for failed deliveries only', () => {
        expect(statusBadge('dead')).toContain('badge-error');
        for (const status of DELIVERY_STATUSES.filter((s) => s !== 'dead')) {
            expect(statusBadge(status)).not.toContain('badge-error');
        }
    });
});

function form(entries: Record<string, string>): FormData {
    const fd = new FormData();
    for (const [k, v] of Object.entries(entries)) fd.set(k, v);
    return fd;
}

describe('routesFromForm', () => {
    it('sends every cell, so an unticked box switches a route off', () => {
        const routes = routesFromForm(
            form({ [routeField('sop_rc', 'email')]: 'on', [routeField('backup_s3_failed', 'gotify')]: 'on' })
        );
        expect(Object.keys(routes)).toHaveLength(NOTIFICATION_EVENTS.length);
        for (const event of NOTIFICATION_EVENTS) {
            expect(Object.keys(routes[event] ?? {})).toEqual(NOTIFICATION_CHANNELS);
        }
        expect(routes.sop_rc?.email).toBe(true);
        expect(routes.sop_rc?.slack).toBe(false);
        expect(routes.backup_s3_failed?.gotify).toBe(true);
        expect(routes.sop_published?.email).toBe(false);
    });

    it('ignores fields that are not cells of the table', () => {
        const routes = routesFromForm(form({ 'route:made_up:email': 'on', ops_email: 'ops@example.com' }));
        expect('made_up' in routes).toBe(false);
    });
});

describe('previewFromForm', () => {
    it('keeps the version for SOP events only', () => {
        expect(previewFromForm(form({ event: 'sop_rc', version_id: ' v1 ' }))).toEqual({
            event: 'sop_rc',
            version_id: 'v1'
        });
        expect(previewFromForm(form({ event: 'backup_s3_failed', version_id: 'v1' }))).toEqual({
            event: 'backup_s3_failed',
            version_id: ''
        });
    });

    it('refuses an unknown event, including the test ping', () => {
        expect(previewFromForm(form({ event: 'made_up' }))).toBeNull();
        expect(previewFromForm(form({ event: 'test' }))).toBeNull();
    });
});

describe('isSlackHost', () => {
    it('accepts Slack and flags other hosts and broken URLs', () => {
        expect(isSlackHost('https://hooks.slack.com/services/T/B/x')).toBe(true);
        expect(isSlackHost('https://HOOKS.SLACK.COM/services/T/B/x')).toBe(true);
        expect(isSlackHost('https://chat.lab.example/hooks/abc')).toBe(false);
        expect(isSlackHost('https://hooks.slack.com.evil.example/x')).toBe(false);
        expect(isSlackHost('not a url')).toBe(false);
    });
});

describe('mandatoryReasonLabel', () => {
    it('words each reason, with a generic line for an unknown one', () => {
        const published = mandatoryReasonLabel('version_in_force');
        const security = mandatoryReasonLabel('security_alert');
        expect(published).not.toBe(security);
        expect(mandatoryReasonLabel(undefined)).not.toBe(published);
    });
});
