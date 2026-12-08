import type { Client } from './client';
import type {
    AdminUser,
    User, 
    UserRole, 
    AdminIntegrity, 
    AuditLogResponse,
    AuditFilterOptionsResponse,
    PublicSmtpSettings,
    PublicIntegrationSettings,
    NotificationMatrix,
    NotificationChannel,
    NotificationEvent,
    NotificationPreview,
    DeliveryRecord,
    DeliveryFilter,
    AdminCreateUserResponse,
    AdminPasswordResetResponse,
    BackupStatus,
    BackupImportValidation,
    BackupApplyResponse,
    BackupS3Settings,
    BackupS3SettingsInput,
    SecuritySettings,
    TwoFactorPolicy,
    Branding,
    BrandingInput,
    AuditAnchoringStatus,
    AuditAnchoringInput,
    AuditAnchoringProbe,
    AuditAnchor,
    ErrorReportingSettings
} from './types';

/** The result of saving audit anchoring settings. */
export type AuditAnchoringSaveResult =
    | { ok: true; status: AuditAnchoringStatus }
    | { ok: false; confirm: AuditAnchoringProbe };

export const admin = (client: Client) => ({
    
    // --- User Management ---

    /**
     * List all registered users.
     */
    listUsers: async (): Promise<AdminUser[]> => {
        const res = await client.fetch('/admin/users', {
            method: 'GET'
        });
        if (!res.ok) throw new Error('ADMIN_FETCH_USERS_FAILED');
        return await res.json();
    },

    /**
     * Create a new user account.
     */
    createUser: async (payload: { 
        display_name: string; 
        email: string; 
        role: UserRole;
        locale?: string;
    }): Promise<AdminCreateUserResponse> => {
        const res = await client.fetch('/admin/users/register', {
            method: 'POST',
            body: payload
        });
        if (!res.ok) throw new Error('USER_CREATION_FAILED');
        return await res.json();
    },

    /**
     * Triggers a password reset for a user account.
     */
    triggerPasswordReset: async (userId: string): Promise<AdminPasswordResetResponse> => {
        const res = await client.fetch(`/admin/users/${userId}/reset-password`, {
            method: 'POST',
        });
        if (!res.ok) throw new Error('TRIGGER_RESET_FAILED');
        return await res.json();
    },

    /**
     * Update a user's role.
     */
    updateRole: async (userId: string, newRole: UserRole): Promise<void> => {
        const res = await client.fetch(`/admin/users/${userId}/update-role`, {
            method: 'PATCH',
            body: { new_role: newRole }
        });
        if (!res.ok) throw new Error('UPDATE_ROLE_FAILED');
    },

    /**
     * Enable or Disable a user.
     */
    updateStatus: async (userId: string, active: boolean): Promise<void> => {
        const res = await client.fetch(`/admin/users/${userId}/update-status`, {
            method: 'PATCH',
            body: { active }
        });
        if (!res.ok) {
            if (res.status === 403) throw new Error('CANNOT_DISABLE_SELF');
            throw new Error('UPDATE_STATUS_FAILED');
        }
    },

    // --- Session Management ---

    /**
     * List all active system sessions.
     */
    listSessions: async (): Promise<any[]> => {
        const res = await client.fetch('/admin/sessions', {
            method: 'GET'
        });
        if (!res.ok) throw new Error('FETCH_SESSIONS_FAILED');
        return await res.json();
    },

    /**
     * Revoke all sessions for a specific user.
     */
    revokeUserSessions: async (userId: string): Promise<void> => {
        const res = await client.fetch(`/admin/users/${userId}/session`, {
            method: 'DELETE'
        });
        if (!res.ok) throw new Error('REVOKE_FAILED');
    },

    /**
     * System-wide "Panic Button": Revoke ALL sessions for everyone.
     */
    revokeAllSessions: async (reason: string): Promise<void> => {
        if (!reason || reason.trim() === '') {
            throw new Error('REASON_REQUIRED');
        }

        const res = await client.fetch('/admin/sessions', {
            method: 'DELETE',
            body: { reason }
        });
        if (!res.ok) throw new Error('GLOBAL_REVOKE_FAILED');
    },

    // --- System Health ---

    /**
     * Fetch system audit logs.
     */
    getAuditLogs: async (
        limit = 50,
        offset = 0,
        filters?: {
            type?: string;
            entity_type?: string;
            actor_user_id?: string;
            sop_id?: string;
        }
    ): Promise<AuditLogResponse> => {
        const params = new URLSearchParams({
            limit: limit.toString(),
            offset: offset.toString()
        });

        if (filters?.type) {
            params.append('type', filters.type);
        }
        if (filters?.entity_type) {
            params.append('entity_type', filters.entity_type);
        }
        if (filters?.actor_user_id) {
            params.append('actor_user_id', filters.actor_user_id);
        }
        if (filters?.sop_id) {
            params.append('sop_id', filters.sop_id);
        }

        const res = await client.fetch(`/admin/audit-logs?${params.toString()}`, { 
            method: 'GET' 
        });

        if (!res.ok) throw new Error('FETCH_LOGS_FAILED');

        // Automatically matches the AuditLogResponse interface
        return await res.json(); 
    },

    getAuditFilterOptions: async (): Promise<AuditFilterOptionsResponse> => {
        const res = await client.fetch('/admin/audit-logs/options', {
            method: 'GET'
        });
        if (!res.ok) throw new Error('FETCH_AUDIT_FILTER_OPTIONS_FAILED');
        return await res.json();
    },

    /**
     * Global system-wide integrity check.
     */
    checkIntegrity: async (): Promise<AdminIntegrity> => {
        const res = await client.fetch('/admin/integrity', { 
            method: 'GET'
        });
        // The public demo limits how often one visitor runs the check.
        if (res.status === 429) throw new Error('TOO_MANY_ATTEMPTS');
        if (!res.ok) throw new Error('INTEGRITY_CHECK_FAILED');
        return await res.json();
    },

    /**
     * Clears a normal user's 2FA so they set it up again. Admin accounts are
     * refused (ADMIN_TARGET); they recover with recovery codes or recover-admin.
     */
    resetUserTwoFactor: async (userId: string): Promise<void> => {
        const res = await client.fetch(`/admin/users/${userId}/two-factor`, { method: 'DELETE' });
        if (res.status === 403) throw new Error('ADMIN_TARGET');
        if (!res.ok) throw new Error('RESET_TWO_FACTOR_FAILED');
    },

    // --- Security (organization-wide 2FA) ---

    getSecuritySettings: async (): Promise<SecuritySettings> => {
        const res = await client.fetch('/admin/settings/security', { method: 'GET' });
        if (!res.ok) throw new Error('SECURITY_SETTINGS_FETCH_FAILED');
        return await res.json();
    },

    /** Errors carry the API code in upper case, e.g. ACTOR_NEEDS_TWO_FACTOR. */
    updateSecuritySettings: async (two_factor_policy: TwoFactorPolicy): Promise<SecuritySettings> => {
        const res = await client.fetch('/admin/settings/security', {
            method: 'PATCH',
            body: { two_factor_policy }
        });
        if (!res.ok) {
            let code = 'SECURITY_SETTINGS_UPDATE_FAILED';
            try {
                const body = (await res.json()) as { error?: string };
                if (body?.error) code = body.error.toUpperCase();
            } catch {
                /* plain-text error */
            }
            throw new Error(code);
        }
        return await res.json();
    },

    // --- Branding (name, logo, primary colour) ---

    /** Errors carry the API code in upper case, e.g. COLOUR_CONTRAST or INVALID_IMAGE. */
    updateBranding: async (input: BrandingInput): Promise<Branding> => {
        const res = await client.fetch('/admin/settings/branding', { method: 'PUT', body: input });
        if (!res.ok) throw new Error(await apiErrorCode(res, 'BRANDING_UPDATE_FAILED'));
        return await res.json();
    },

    uploadBrandingLogo: async (file: File): Promise<Branding> => {
        const body = new FormData();
        body.append('file', file, file.name);
        const res = await client.fetch('/admin/settings/branding/logo', { method: 'POST', body });
        if (!res.ok) throw new Error(await apiErrorCode(res, 'BRANDING_LOGO_UPLOAD_FAILED'));
        return await res.json();
    },

    /** Back to the SOPandGO name, colours, and logo in one step. */
    resetBranding: async (): Promise<Branding> => {
        const res = await client.fetch('/admin/settings/branding', { method: 'DELETE' });
        if (!res.ok) throw new Error(await apiErrorCode(res, 'BRANDING_RESET_FAILED'));
        return await res.json();
    },

    removeBrandingLogo: async (): Promise<Branding> => {
        const res = await client.fetch('/admin/settings/branding/logo', { method: 'DELETE' });
        if (!res.ok) throw new Error(await apiErrorCode(res, 'BRANDING_LOGO_REMOVE_FAILED'));
        return await res.json();
    },

    // --- Email / SMTP (admin UI) ---

    /** Loads outbound email settings (SMTP + Resend + mail mode). Prefer over legacy path. */
    getEmailSettings: async (): Promise<PublicSmtpSettings> => {
        const res = await client.fetch('/admin/settings/email', { method: 'GET' });
        if (!res.ok) throw new Error('EMAIL_SETTINGS_FETCH_FAILED');
        return await res.json();
    },

    updateSmtpSettings: async (payload: {
        host: string;
        port: string;
        username: string;
        from_address: string;
        password: string;
    }): Promise<void> => {
        const res = await client.fetch('/admin/settings/smtp', {
            method: 'PUT',
            body: payload
        });
        if (res.status === 412) throw new Error('SMTP_ENCRYPTION_KEY_MISSING');
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'SMTP_SETTINGS_VALIDATION_FAILED');
        }
        if (!res.ok) throw new Error('SMTP_SETTINGS_SAVE_FAILED');
    },

    sendSmtpTest: async (to: string): Promise<void> => {
        const res = await client.fetch('/admin/settings/smtp/test', {
            method: 'POST',
            body: { to }
        });
        if (res.status === 412) throw new Error('MAIL_TEST_NOT_READY');
        if (res.status === 502) {
            const t = await res.text();
            throw new Error(t || 'SMTP_TEST_SEND_FAILED');
        }
        if (!res.ok) throw new Error('SMTP_TEST_FAILED');
    },

    updateMailTransport: async (mail_transport: 'smtp' | 'resend'): Promise<void> => {
        const res = await client.fetch('/admin/settings/mail-transport', {
            method: 'PATCH',
            body: { mail_transport }
        });
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'MAIL_TRANSPORT_INVALID');
        }
        if (!res.ok) throw new Error('MAIL_TRANSPORT_UPDATE_FAILED');
    },

    updateResendSettings: async (payload: { from_address: string; api_key: string }): Promise<void> => {
        const res = await client.fetch('/admin/settings/resend', {
            method: 'PUT',
            body: payload
        });
        if (res.status === 412) throw new Error('SMTP_ENCRYPTION_KEY_MISSING');
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'RESEND_SETTINGS_VALIDATION_FAILED');
        }
        if (!res.ok) throw new Error('RESEND_SETTINGS_SAVE_FAILED');
    },

    updateDefaultLocale: async (default_locale: string): Promise<void> => {
        const res = await client.fetch('/admin/settings/default-locale', {
            method: 'PATCH',
            body: { default_locale }
        });
        if (res.status === 400) throw new Error('UNSUPPORTED_LOCALE');
        if (!res.ok) throw new Error('DEFAULT_LOCALE_UPDATE_FAILED');
    },

    updateMailMode: async (mail_mode: 'smtp' | 'manual_links'): Promise<void> => {
        const res = await client.fetch('/admin/settings/mail-mode', {
            method: 'PATCH',
            body: { mail_mode }
        });
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'MAIL_MODE_INVALID');
        }
        if (!res.ok) throw new Error('MAIL_MODE_UPDATE_FAILED');
    },

    // --- Integrations (Slack / Gotify / webhook) ---

    getIntegrationSettings: async (): Promise<PublicIntegrationSettings> => {
        const res = await client.fetch('/admin/settings/integrations', { method: 'GET' });
        if (!res.ok) throw new Error('INTEGRATION_SETTINGS_FETCH_FAILED');
        return await res.json();
    },

    updateSlackIntegration: async (payload: {
        enabled: boolean;
        webhook_url: string;
    }): Promise<void> => {
        const res = await client.fetch('/admin/settings/integrations/slack', {
            method: 'PUT',
            body: payload
        });
        if (res.status === 412) throw new Error('SMTP_ENCRYPTION_KEY_MISSING');
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'SLACK_SETTINGS_VALIDATION_FAILED');
        }
        if (!res.ok) throw new Error('SLACK_SETTINGS_SAVE_FAILED');
    },

    updateGotifyIntegration: async (payload: {
        enabled: boolean;
        url: string;
        token: string;
        allow_private_network?: boolean;
    }): Promise<void> => {
        const res = await client.fetch('/admin/settings/integrations/gotify', {
            method: 'PUT',
            body: payload
        });
        if (res.status === 412) throw new Error('SMTP_ENCRYPTION_KEY_MISSING');
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'GOTIFY_SETTINGS_VALIDATION_FAILED');
        }
        if (!res.ok) throw new Error('GOTIFY_SETTINGS_SAVE_FAILED');
    },

    updateWebhookIntegration: async (payload: {
        enabled: boolean;
        url: string;
        bearer_token: string;
        allow_private_network?: boolean;
    }): Promise<string | null> => {
        const res = await client.fetch('/admin/settings/integrations/webhook', {
            method: 'PUT',
            body: payload
        });
        if (res.status === 412) throw new Error('SMTP_ENCRYPTION_KEY_MISSING');
        if (res.status === 400) {
            const t = await res.text();
            throw new Error(t || 'WEBHOOK_SETTINGS_VALIDATION_FAILED');
        }
        if (!res.ok) throw new Error('WEBHOOK_SETTINGS_SAVE_FAILED');
        // The first save of a webhook creates its signing secret and returns it once.
        if (res.status === 200) {
            const body = (await res.json()) as { signing_secret?: string };
            return body.signing_secret || null;
        }
        return null;
    },

    sendIntegrationTest: async (channel: 'slack' | 'gotify' | 'webhook'): Promise<void> => {
        const res = await client.fetch(`/admin/settings/integrations/${channel}/test`, {
            method: 'POST',
            body: {}
        });
        if (res.status === 412) throw new Error('INTEGRATION_TEST_NOT_READY');
        if (res.status === 502) {
            const t = await res.text();
            throw new Error(t || 'INTEGRATION_TEST_SEND_FAILED');
        }
        if (!res.ok) throw new Error('INTEGRATION_TEST_FAILED');
    },

    /** Makes a new webhook signing secret and returns it; it is shown only this once. */
    rotateWebhookSigningSecret: async (): Promise<string> => {
        const res = await client.fetch('/admin/settings/integrations/webhook/signing-secret', {
            method: 'POST',
            body: {}
        });
        if (res.status === 412) throw new Error('SMTP_ENCRYPTION_KEY_MISSING');
        if (!res.ok) throw new Error('WEBHOOK_SIGNING_ROTATE_FAILED');
        const body = (await res.json()) as { secret: string };
        return body.secret;
    },

    // --- Notifications (routing, preview, delivery log) ---

    getNotifications: async (): Promise<NotificationMatrix> => {
        const res = await client.fetch('/admin/notifications', { method: 'GET' });
        if (!res.ok) throw new Error('NOTIFICATIONS_FETCH_FAILED');
        return await res.json();
    },

    /** Throws the API's message on a 400, such as a malformed ops address. */
    updateNotifications: async (payload: {
        routes: Partial<Record<NotificationEvent, Partial<Record<NotificationChannel, boolean>>>>;
        ops_email?: string;
    }): Promise<void> => {
        const res = await client.fetch('/admin/notifications', { method: 'PUT', body: payload });
        if (res.status === 400) throw new Error((await res.text()).trim() || 'NOTIFICATIONS_INVALID');
        if (!res.ok) throw new Error('NOTIFICATIONS_SAVE_FAILED');
    },

    /** Who an event would reach and what they would get. Sends nothing. */
    previewNotification: async (payload: {
        event: NotificationEvent;
        version_id?: string;
    }): Promise<NotificationPreview> => {
        const res = await client.fetch('/admin/notifications/preview', { method: 'POST', body: payload });
        if (res.status === 404) throw new Error('VERSION_NOT_FOUND');
        if (res.status === 400) throw new Error('PREVIEW_INVALID');
        if (!res.ok) throw new Error('PREVIEW_FAILED');
        return await res.json();
    },

    /** Sends the previewed message to the signed-in admin on one channel. */
    sendNotificationPreview: async (payload: {
        event: NotificationEvent;
        version_id?: string;
        channel: NotificationChannel;
    }): Promise<void> => {
        const res = await client.fetch('/admin/notifications/preview/send', { method: 'POST', body: payload });
        if (res.status === 412) throw new Error('CHANNEL_NOT_READY');
        if (res.status === 400) throw new Error('PREVIEW_INVALID');
        if (res.status === 502) throw new Error((await res.text()).trim() || 'PREVIEW_SEND_FAILED');
        if (!res.ok) throw new Error('PREVIEW_SEND_FAILED');
    },

    listDeliveries: async (filter: DeliveryFilter = {}): Promise<{ deliveries: DeliveryRecord[]; total: number }> => {
        const q = new URLSearchParams();
        for (const [k, v] of Object.entries(filter)) {
            if (v !== undefined && v !== '') q.set(k, String(v));
        }
        const res = await client.fetch(`/admin/notifications/deliveries?${q}`, { method: 'GET' });
        if (!res.ok) throw new Error('DELIVERIES_FETCH_FAILED');
        return await res.json();
    },

    resendDelivery: async (id: string): Promise<void> => {
        const res = await client.fetch(`/admin/notifications/deliveries/${encodeURIComponent(id)}/resend`, {
            method: 'POST',
            body: {}
        });
        if (res.status === 409) throw new Error('NOT_RESENDABLE');
        if (res.status === 404) throw new Error('DELIVERY_NOT_FOUND');
        if (!res.ok) throw new Error('RESEND_FAILED');
    },

    /** Every user's switched-off emails, keyed by user ID. */
    getNotificationOptOuts: async (): Promise<Record<string, NotificationEvent[]>> => {
        const res = await client.fetch('/admin/notifications/opt-outs', { method: 'GET' });
        if (!res.ok) throw new Error('OPT_OUTS_FETCH_FAILED');
        return await res.json();
    },

    // --- Error reporting (Sentry / GlitchTip) ---

    getErrorReporting: async (): Promise<ErrorReportingSettings> => {
        const res = await client.fetch('/admin/settings/error-reporting', { method: 'GET' });
        if (!res.ok) throw new Error('ERROR_REPORTING_FETCH_FAILED');
        return await res.json();
    },

    /** Throws the API's code: dsn_required, dsn_invalid or environment_invalid. */
    updateErrorReporting: async (payload: {
        enabled: boolean;
        dsn: string;
        environment: string;
        browser_enabled: boolean;
    }): Promise<void> => {
        const res = await client.fetch('/admin/settings/error-reporting', { method: 'PUT', body: payload });
        if (res.status === 400) {
            const body = await res.json().catch(() => null);
            throw new Error(body?.error || 'ERROR_REPORTING_INVALID');
        }
        if (!res.ok) throw new Error('ERROR_REPORTING_SAVE_FAILED');
    },

    /** Returns the event ID. Throws not_enabled or delivery_failed. */
    sendErrorReportingTest: async (): Promise<string> => {
        const res = await client.fetch('/admin/settings/error-reporting/test', { method: 'POST', body: {} });
        if (res.status === 409 || res.status === 502) {
            const body = await res.json().catch(() => null);
            throw new Error(body?.error || 'ERROR_REPORTING_TEST_FAILED');
        }
        if (!res.ok) throw new Error('ERROR_REPORTING_TEST_FAILED');
        const body = (await res.json()) as { event_id: string };
        return body.event_id;
    },

    getBackupStatus: async (): Promise<BackupStatus> => {
        const res = await client.fetch('/admin/backups/status', { method: 'GET' });
        if (!res.ok) throw new Error('BACKUP_STATUS_FAILED');
        return await res.json();
    },

    validateBackupImport: async (backupFile: File): Promise<BackupImportValidation> => {
        const fd = new FormData();
        fd.set('backup', backupFile);

        const res = await client.fetch('/admin/backups/import', {
            method: 'POST',
            body: fd
        });
        if (res.status === 422) {
            const t = await res.text();
            throw new Error(t || 'BACKUP_IMPORT_INCOMPATIBLE');
        }
        if (res.status === 409) {
            const t = await res.text();
            if (t.includes('waiting for restart')) throw new Error('BACKUP_PENDING_RESTART');
            throw new Error('BACKUP_BUSY');
        }
        if (res.status === 400) throw new Error('BACKUP_INVALID_ARCHIVE');
        if (!res.ok) throw new Error('BACKUP_IMPORT_VALIDATION_FAILED');
        return await res.json();
    },

    applyBackup: async (backupFile: File, confirmation: string): Promise<BackupApplyResponse> => {
        const fd = new FormData();
        fd.set('backup', backupFile);
        fd.set('confirmation', confirmation);

        const res = await client.fetch('/admin/backups/apply', {
            method: 'POST',
            body: fd
        });
        if (res.status === 422) {
            const t = await res.text();
            throw new Error(t || 'BACKUP_APPLY_INCOMPATIBLE');
        }
        if (res.status === 409) {
            const t = await res.text();
            if (t.includes('waiting for restart')) throw new Error('BACKUP_PENDING_RESTART');
            throw new Error('BACKUP_BUSY');
        }
        if (res.status === 400) {
            const t = await res.text();
            if (t.includes('confirmation must equal')) throw new Error('BACKUP_CONFIRMATION_REQUIRED');
            throw new Error(t || 'BACKUP_APPLY_INVALID');
        }
        if (!res.ok) throw new Error('BACKUP_APPLY_FAILED');
        return await res.json();
    },

    // --- Scheduled S3 backups ---

    getBackupS3Settings: async (): Promise<BackupS3Settings> => {
        const res = await client.fetch('/admin/settings/backup-s3', { method: 'GET' });
        if (!res.ok) throw new Error('BACKUP_S3_SETTINGS_FETCH_FAILED');
        return await res.json();
    },

    /** Throws the server's message for validation failures (400). Saving does not contact S3. */
    updateBackupS3Settings: async (payload: BackupS3SettingsInput): Promise<void> => {
        const res = await client.fetch('/admin/settings/backup-s3', { method: 'PUT', body: payload });
        if (res.status === 412) throw new Error('SECRET_ENCRYPTION_KEY_MISSING');
        if (res.status === 400) {
            throw new Error((await res.text()).trim() || 'BACKUP_S3_SETTINGS_INVALID');
        }
        if (!res.ok) throw new Error('BACKUP_S3_SETTINGS_SAVE_FAILED');
    },

    /** Writes and deletes a probe object with the saved settings. Throws the S3 error text. */
    testBackupS3: async (): Promise<void> => {
        const res = await client.fetch('/admin/settings/backup-s3/test', { method: 'POST' });
        if (res.status === 412) throw new Error('BACKUP_S3_NOT_CONFIGURED');
        if (!res.ok) throw new Error((await res.text()).trim() || 'BACKUP_S3_TEST_FAILED');
    },

    /** Uploads one backup now; returns the object key. */
    runBackupS3Now: async (): Promise<{ object_key: string }> => {
        const res = await client.fetch('/admin/backups/s3/run', { method: 'POST' });
        if (res.status === 412) throw new Error('BACKUP_S3_OFF');
        if (res.status === 409) throw new Error('BACKUP_BUSY');
        if (!res.ok) throw new Error((await res.text()).trim() || 'BACKUP_S3_RUN_FAILED');
        return await res.json();
    },

    // --- Audit anchoring (RFC 3161 receipts of the audit chain, copied to S3) ---

    getAuditAnchoring: async (): Promise<AuditAnchoringStatus> => {
        const res = await client.fetch('/admin/audit-anchoring', { method: 'GET' });
        if (!res.ok) throw new Error('AUDIT_ANCHORING_FETCH_FAILED');
        return await res.json();
    },

    /**
     * Saves the settings. Switching on, changing the TSA, or re-pinning first
     * returns `{ ok: false, confirm }` with what the admin must confirm; repeat
     * the call with `confirm_fingerprint` and `accept_broken`. Other failures
     * throw the server's message.
     */
    saveAuditAnchoring: async (payload: AuditAnchoringInput): Promise<AuditAnchoringSaveResult> => {
        const res = await client.fetch('/admin/audit-anchoring', { method: 'PUT', body: payload });
        if (res.status === 409) {
            const body = (await res.json()) as { probe: AuditAnchoringProbe };
            return { ok: false, confirm: body.probe };
        }
        if (!res.ok) throw new Error(await apiErrorDetail(res, 'AUDIT_ANCHORING_SAVE_FAILED'));
        return { ok: true, status: await res.json() };
    },

    /** Takes an anchor now. `skipped` means nothing new was logged since the last one. */
    runAuditAnchoring: async (): Promise<{ anchor: AuditAnchor | null; skipped: boolean; warning?: string }> => {
        const res = await client.fetch('/admin/audit-anchoring/run', { method: 'POST' });
        if (!res.ok) throw new Error(await apiErrorDetail(res, 'AUDIT_ANCHORING_RUN_FAILED'));
        return await res.json();
    }
});

/** The API's JSON `detail`, falling back to its `error` code or plain text. */
async function apiErrorDetail(res: Response, fallback: string): Promise<string> {
    const text = (await res.text()).trim();
    try {
        const body = JSON.parse(text) as { error?: string; detail?: string };
        return body.detail || body.error || fallback;
    } catch {
        return text || fallback;
    }
}

/** The API's JSON `error` code in upper case, or the fallback. */
async function apiErrorCode(res: Response, fallback: string): Promise<string> {
    try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) return body.error.toUpperCase();
    } catch {
        /* plain-text error */
    }
    return fallback;
}
