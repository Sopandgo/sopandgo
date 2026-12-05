import * as m from '#lib/paraglide/messages.js';
import type {
    DeliveryStatus,
    NotificationAudience,
    NotificationChannel,
    NotificationEvent,
    NotificationGroup,
    NotificationSeverity
} from '#lib/sdk/types.js';

/*
 * Words for the notification catalogue, shared by Settings → Notifications,
 * Account settings and Admin → Users. The backend owns the catalogue
 * (internal/notify/catalog.go); these only name what it sends.
 */

export const NOTIFICATION_CHANNELS: NotificationChannel[] = ['email', 'slack', 'gotify', 'webhook'];

export const DELIVERY_STATUSES: DeliveryStatus[] = ['pending', 'retrying', 'sent', 'dead', 'cancelled'];

export const NOTIFICATION_EVENTS: NotificationEvent[] = [
    'sop_rc',
    'sop_published',
    'sop_rejected',
    'break_glass_used',
    'integrity_check_failed',
    'audit_anchor_failed',
    'audit_anchoring_changed',
    'backup_s3_failed',
    'backup_restored'
];

export function eventLabel(event: string): string {
    switch (event) {
        case 'sop_published':
            return m.notify_event_published();
        case 'sop_rc':
            return m.notify_event_rc();
        case 'sop_rejected':
            return m.notify_event_rejected();
        case 'backup_s3_failed':
            return m.notify_event_backup();
        case 'integrity_check_failed':
            return m.notify_event_integrity();
        case 'break_glass_used':
            return m.notify_event_break_glass();
        case 'audit_anchor_failed':
            return m.notify_event_anchor_failed();
        case 'audit_anchoring_changed':
            return m.notify_event_anchoring_changed();
        case 'backup_restored':
            return m.notify_event_backup_restored();
        case 'test':
            return m.notifications_event_test();
        default:
            return event;
    }
}

export function channelLabel(channel: string): string {
    switch (channel) {
        case 'email':
            return m.settings_email();
        case 'slack':
            return m.notifications_channel_slack();
        case 'gotify':
            return m.settings_gotify();
        case 'webhook':
            return m.notifications_channel_webhook();
        default:
            return channel;
    }
}

export function audienceLabel(audience: NotificationAudience): string {
    switch (audience) {
        case 'readers':
            return m.notifications_audience_readers();
        case 'approvers':
            return m.notifications_audience_approvers();
        case 'author':
            return m.notifications_audience_author();
        case 'admins':
            return m.notifications_audience_admins();
    }
}

export function groupLabel(group: NotificationGroup): string {
    switch (group) {
        case 'lifecycle':
            return m.notifications_group_lifecycle();
        case 'security':
            return m.notifications_group_security();
        case 'operations':
            return m.notifications_group_operations();
    }
}

/** Info is the normal case and carries no badge. */
export function severityLabel(severity: NotificationSeverity): string | null {
    switch (severity) {
        case 'warning':
            return m.notifications_severity_warning();
        case 'critical':
            return m.notifications_severity_critical();
        default:
            return null;
    }
}

export function statusLabel(status: DeliveryStatus): string {
    switch (status) {
        case 'pending':
            return m.notifications_status_pending();
        case 'retrying':
            return m.notifications_status_retrying();
        case 'sent':
            return m.notifications_status_sent();
        case 'dead':
            return m.notifications_status_dead();
        case 'cancelled':
            return m.notifications_status_cancelled();
    }
}

/** Badge classes for a delivery status: words are always shown beside the colour. */
export function statusBadge(status: DeliveryStatus): string {
    switch (status) {
        case 'sent':
            return 'badge badge-soft badge-success';
        case 'retrying':
            return 'badge badge-soft badge-warning';
        case 'dead':
            return 'badge badge-soft badge-error';
        default:
            return 'badge badge-outline';
    }
}

/** Why a delivery is sent or skipped, as the routing preview reports it. */
export function reasonLabel(reason: string): string {
    switch (reason) {
        case 'routed':
            return m.notifications_reason_routed();
        case 'reader':
            return m.notifications_reason_reader();
        case 'approver':
            return m.notifications_reason_approver();
        case 'author':
            return m.notifications_reason_author();
        case 'admin':
            return m.notifications_reason_admin();
        case 'ops_address':
            return m.notifications_reason_ops_address();
        case 'actor':
            return m.notifications_reason_actor();
        case 'inactive':
            return m.notifications_reason_inactive();
        case 'no_email':
            return m.notifications_reason_no_email();
        case 'opted_out':
            return m.notifications_reason_opted_out();
        case 'route_off':
            return m.notifications_reason_route_off();
        case 'channel_off':
            return m.notifications_reason_channel_off();
        case 'not_configured':
            return m.notifications_reason_not_configured();
        case 'mail_off':
            return m.notifications_reason_mail_off();
        case 'no_author':
            return m.notifications_reason_no_author();
        case 'demo_mode':
            return m.notifications_reason_demo_mode();
        case 'backup_restored':
            return m.notifications_reason_backup_restored();
        default:
            return reason;
    }
}
