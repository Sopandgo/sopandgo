import { describe, expect, it } from 'vitest';
import {
    DELIVERY_STATUSES,
    NOTIFICATION_CHANNELS,
    NOTIFICATION_EVENTS,
    channelLabel,
    eventLabel,
    reasonLabel,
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
    'demo_mode',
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
