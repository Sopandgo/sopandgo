export type UserRole = 'admin' | 'approver' | 'editor' | 'viewer' | 'auditor';
export type ThemePreference = 'light' | 'dark' | 'system';

export interface User {
    /** UUID v4 */
    id: string;
    display_name: string;
    email: string;
    role: UserRole;
    is_active: boolean;
    /** When true, the user must change their password before using the app */
    must_change_password: boolean;
    /** BCP 47 tag from the supported locale list */
    locale: string;
    /** light, dark, or system */
    theme: ThemePreference;
    /** True when the user has uploaded a profile picture */
    has_avatar: boolean;
    /** Content hash of the current picture; use as a cache-busting `v` value */
    avatar_content_hash?: string;
    /** True when the user has a confirmed authenticator app */
    two_factor_enabled: boolean;
    /** True while the organization requires 2FA and this user has not set it up */
    must_enroll_two_factor: boolean;
    /** ISO 8601 Timestamp */
    created_at: string;
}

/** Ways to pass the second sign-in step. `recovery_code` is offered to admins only. */
export type TwoFactorMethod = 'totp' | 'email' | 'recovery_code';

/**
 * The organization's required second factor: `none`, `email` (an emailed code
 * or an app; admins need an app), or `totp` (an app for everyone).
 */
export type TwoFactorPolicy = 'none' | 'email' | 'totp';

/** Answer to a correct password when a second factor is required. */
export interface TwoFactorChallenge {
    challenge_token: string;
    methods: TwoFactorMethod[];
    /** True when email was the only method and the code was sent already */
    email_sent: boolean;
    /** Seconds until the challenge expires */
    expires_in: number;
}

export interface TwoFactorStatus {
    enabled: boolean;
    /** A new authenticator is waiting for its first code */
    pending_setup: boolean;
    policy: TwoFactorPolicy;
    /** The policy requires an authenticator app for this account */
    required: boolean;
    /** The policy accepts emailed sign-in codes for this account */
    email_codes: boolean;
    recovery_codes_remaining: number;
    /** Recovery codes exist for admins only */
    recovery_codes_available: boolean;
    encryption_key_configured: boolean;
}

/** Returned once when an authenticator is set up. */
export interface TwoFactorSetup {
    secret: string;
    otpauth_uri: string;
    qr_code_data_url: string;
}

/** Organization branding. Empty or missing fields mean the SOPandGO default. */
export interface Branding {
    name: string;
    has_logo: boolean;
    /** Content hash of the logo; changes with every upload, so it busts caches. */
    logo_hash?: string;
    primary_light?: string;
    primary_light_content?: string;
    primary_dark?: string;
    primary_dark_content?: string;
}

export interface BrandingInput {
    name: string;
    primary_light: string;
    primary_dark: string;
}

export interface SecuritySettings {
    two_factor_policy: TwoFactorPolicy;
    encryption_key_configured: boolean;
    /** An email transport is saved and switched on */
    email_transport_on: boolean;
}
    
export interface Acknowledgment {
    user_id: string;
    display_name: string;
    ack_type: string;
    created_at: string;
}

/**
 * Another user as non-admin responses show them: id, name and picture only.
 * Field names match `User`.
 */
export interface PublicUser {
    /** UUID v4 */
    id: string;
    display_name: string;
    /** True when the user has uploaded a profile picture */
    has_avatar: boolean;
    /** Content hash of the current picture; use as a cache-busting `v` value */
    avatar_content_hash?: string;
}

export interface AcknowledgmentWithUser extends Acknowledgment {
    user: PublicUser;
}

// 1. Define the specific failure shapes
export interface AdminSOPIntegrityFailure {
    sop_id: string;
    version?: number;
    asset_id?: string;
    error: string;
}

export interface AdminAuditIntegrityFailure {
    event_id: number;
    error: string;
}

// 2. Define the section shapes
export interface AdminSOPIntegritySection {
    checked: number;
    valid: number;
    invalid: number;
    failed?: AdminSOPIntegrityFailure[]; 
}

export interface AdminAuditIntegritySection {
    checked: number;
    valid: number;
    invalid: number;
    failed?: AdminAuditIntegrityFailure[]; 
}

// 3. Update the main payload to include the audit section
export interface AdminIntegrity {
    ok: boolean;
    checked_at: string;
    audit: AdminAuditIntegritySection;
    versions: AdminSOPIntegritySection;
    assets: AdminSOPIntegritySection;
    /** Present once audit anchoring has been used. */
    anchoring?: AnchorCheckReport;
}

export type AnchorFindingStatus =
    | 'tampered'
    | 'bad_receipt'
    | 'missing_from_server'
    | 'receipt_differs'
    | 'not_uploaded'
    | 'replaced_by_restore';

export interface AnchorFinding {
    source: 'server' | 's3';
    event_id: number;
    tip_hash: string;
    gen_time?: string;
    s3_key?: string;
    status: AnchorFindingStatus;
    /** problem fails the scan; explained needs review; warning weakens protection. */
    severity: 'problem' | 'explained' | 'warning';
    detail: string;
}

export interface AuditChainFailure {
    event_id: number;
    error: string;
}

export interface AnchorCheckReport {
    enabled: boolean;
    anchors: number;
    s3_receipts: number;
    ok: number;
    problems: number;
    explained: number;
    warnings: number;
    findings: AnchorFinding[];
    known_broken: AuditChainFailure[];
    object_lock?: boolean;
    s3_error?: string;
}

export interface AuditAnchor {
    id: number;
    event_id: number;
    tip_hash: string;
    hash_version: number;
    gen_time: string;
    tsa_url: string;
    s3_key: string;
    created_at: string;
}

export type AuditAnchoringAuth = 'none' | 'basic' | 'bearer';

export interface AuditAnchoringStatus {
    enabled: boolean;
    tsa_url: string;
    auth_type: AuditAnchoringAuth;
    username: string;
    secret_set: boolean;
    /** Go duration, e.g. `1h0m0s`. */
    interval: string;
    fingerprint?: string;
    subject?: string;
    instance_id?: string;
    /** Unknown until anchoring was switched on or a scan ran. */
    object_lock?: boolean;
    last_anchor?: AuditAnchor;
    anchors: number;
    pending_uploads: number;
    last_attempt_utc?: string;
    last_error?: string;
    next_run_utc?: string;
}

export interface AuditAnchoringInput {
    enabled: boolean;
    tsa_url: string;
    auth_type: AuditAnchoringAuth;
    username: string;
    /** Empty keeps the stored password or token. */
    secret: string;
    interval: string;
    /** For TSAs that send only their own certificate. */
    pinned_ca_pem?: string;
    repin?: boolean;
    confirm_fingerprint?: string;
    accept_broken?: number[];
}

/** What a test request to the TSA found; shown for the admin to confirm. */
export interface AuditAnchoringProbe {
    fingerprint: string;
    subject: string;
    pinned_ca_pem: string;
    object_lock: boolean;
    broken_rows: AuditChainFailure[];
    already_known: number;
}

export interface SOPAsset {
    id: string;
    file_name: string;
    content_hash: string;
    created_at: string;
}

export interface Integrity {
    hash_valid: boolean;
}

export interface SOP {
    id: string;
    title: string;
    created_at: string;
    tags: Tag[];
    /** Present on list/detail when the backend includes per-user favorite state */
    is_favorite?: boolean;
    /** When the SOP was archived; null while it is in use. */
    archived_at?: string | null;
}

/** Who archived an SOP, when and why. */
export interface SOPArchive {
    reason: string;
    actor_user_id: string;
    actor_name: string;
    archived_at: string;
}

/** A version as an SOP row or detail points at it: no content, just where it stands. */
export interface SOPVersionPointer {
    id: string;
    version: number;
    status: SOPVersionStatus;
    created_at: string;
}

/** A row of `GET /sops`: the SOP plus a summary of its versions. */
export interface SOPListItem extends SOP {
    /** Highest version number in its current state; null before the first version. */
    latest_version: SOPVersionPointer | null;
    /** Number of the version readers see; null until one is published. */
    published_version: number | null;
}

/** `GET /sops/{id}`: the SOP plus pointers to its newest and its published version. */
export interface SOPDetail extends SOP {
    latest_version: SOPVersionPointer | null;
    /** Number and id of the version readers see; both null until one is published. */
    published_version: number | null;
    published_version_id: string | null;
    /** Set while the SOP is archived: read-only, and hidden from the default list. */
    archive: SOPArchive | null;
    /** Groups whose members owe a reader signature; empty means every reader does. */
    groups: GroupRef[];
}

/** A group's id and name, as SOPs, users and coverage list them. */
export interface GroupRef {
    id: string;
    name: string;
}

/**
 * A group decides who owes a reader signature on the SOPs it is assigned to.
 * It never limits who can read or sign. `GET /groups`.
 */
export interface Group extends GroupRef {
    description: string;
    created_at: string;
    updated_at: string;
    member_count: number;
    /** SOPs with this group, archived ones included. */
    sop_count: number;
    /** SOPs with this group that are not archived: the ones it decides signatures for. */
    sops_in_use: number;
}

/** One person in a group. `can_sign` is false for auditors and deactivated accounts. */
export interface GroupMember {
    user_id: string;
    display_name: string;
    email: string;
    role: UserRole;
    is_active: boolean;
    can_sign: boolean;
}

/** An SOP that uses a group. */
export interface GroupSOP {
    id: string;
    title: string;
    archived: boolean;
}

/** A row of `GET /admin/users`: the account plus the groups it is in. */
export interface AdminUser extends User {
    groups: GroupRef[];
}

export interface Tag {
    /** UUID v4 */
    id: string;
    title: string;
    is_active: boolean;
}

// Add this near your other SOP interfaces
export interface SOPListResponse {
    sops: SOPListItem[];
    total: number;
}

export interface SOPHistory {
    id: string;
    title: string;
    versions: SOPVersion[];
}

export type SOPVersionStatus = 'draft' | 'rc' | 'published' | 'rejected' | 'superseded';

export interface SOPVersion {
    id: string;
    version: number;
    created_at: string;
    content_hash: string;
    change_summary: string;
    status: SOPVersionStatus;
}

export interface SOPVersionSummary {
    id: string;
    sop_id: string;
    title: string;
    version: number;
    created_at: string;
    change_summary: string;
    content: string;
    content_hash: string;
    hash_valid: boolean;
    status: SOPVersionStatus;
    assets: SOPAsset[];
    acknowledgments: AcknowledgmentWithUser[];
    tags: Tag[];
    /** Who rejected the version, when and why; null unless it is rejected. */
    rejection: VersionRejection | null;
}

export interface VersionRejection {
    /** Null for rejections recorded before reasons were stored. */
    reason: string | null;
    actor_user_id: string;
    actor_name: string;
    created_at: string;
}

export interface AuditEvent {
    id: string;
    event_type: string;
    entity_type: string;
    entity_id: string;
    actor_user_id: string | null;
    actor_name: string | null;
    payload: string;
    /** ISO 8601 timestamp */
    created_at: string;
    hash: string;
    prev_hash: string;
    hash_valid: boolean;
}

export interface AuditLogResponse {
    events: AuditEvent[];
    total: number;
}

export interface AuditFilterOptionsResponse {
    event_types: string[];
    entity_types: string[];
    /** Users who appear as actors in the log, by id and display name only */
    actors: { id: string; display_name: string }[];
}

/** Admin GET /admin/settings/email (no secrets); same shape as legacy /admin/settings/smtp */
export interface PublicSmtpSettings {
    host: string;
    port: string;
    username: string;
    from_address: string;
    mail_mode: 'smtp' | 'manual_links';
    /** What invites and resets actually use: email only when it is on and the chosen transport is saved. */
    effective_mail_mode: 'smtp' | 'manual_links';
    mail_transport: 'smtp' | 'resend';
    default_locale: string;
    password_configured: boolean;
    configured: boolean;
    encryption_key_set: boolean;
    resend_from_address: string;
    resend_configured: boolean;
    resend_api_key_configured: boolean;
}

export type NotificationEvent =
    | 'sop_published'
    | 'sop_rc'
    | 'sop_rejected'
    | 'backup_s3_failed'
    | 'integrity_check_failed'
    | 'break_glass_used'
    | 'audit_anchor_failed'
    | 'audit_anchoring_changed'
    | 'backup_restored';

export type NotificationChannel = 'email' | 'slack' | 'gotify' | 'webhook';
export type NotificationAudience = 'readers' | 'approvers' | 'author' | 'admins';
export type NotificationSeverity = 'info' | 'warning' | 'critical';
export type NotificationGroup = 'lifecycle' | 'security' | 'operations';
/** Why an email can't be switched off. */
export type MandatoryReason = 'version_in_force' | 'security_alert';

/** How a channel has been doing, from the delivery log. */
export interface ChannelStatus {
    last_success_at?: string;
    last_failure_at?: string;
    last_error?: string;
    pending: number;
}

export interface PublicIntegrationChannel {
    enabled: boolean;
    configured: boolean;
    secret_configured: boolean;
    url?: string;
    /** Gotify and webhook only: may the channel send to a LAN or loopback address. */
    allow_private_network: boolean;
    /** Webhook only. */
    signing_secret_configured?: boolean;
    status: ChannelStatus;
}

export interface PublicIntegrationSettings {
    encryption_key_set: boolean;
    slack: PublicIntegrationChannel;
    gotify: PublicIntegrationChannel;
    webhook: PublicIntegrationChannel;
}

/** One row of Settings → Notifications: an event and where it goes. */
export interface NotificationMatrixRow {
    type: NotificationEvent;
    group: NotificationGroup;
    severity: NotificationSeverity;
    audience: NotificationAudience;
    email_mandatory: boolean;
    mandatory_reason?: MandatoryReason;
    audience_count: number;
    /** The email goes to the readers an SOP's groups name: `audience_count` is the most it reaches. */
    audience_varies: boolean;
    routes: Partial<Record<NotificationChannel, boolean>>;
}

export interface NotificationMatrix {
    channels: Record<NotificationChannel, { available: boolean; reason?: string }>;
    events: NotificationMatrixRow[];
    ops_email: string;
}

export interface NotificationDelivery {
    channel: NotificationChannel;
    recipient_kind: 'user' | 'address' | 'channel';
    recipient: string;
    recipient_name?: string;
    locale: string;
    reason: string;
}

export interface NotificationSkip {
    channel: NotificationChannel;
    recipient_kind?: 'user' | 'address' | 'channel';
    recipient?: string;
    recipient_name?: string;
    reason: string;
}

export interface NotificationRender {
    channel: NotificationChannel;
    locale: string;
    email?: { subject: string; body: string };
    payload?: unknown;
}

export interface NotificationPreview {
    deliveries: NotificationDelivery[];
    skips: NotificationSkip[];
    renders: NotificationRender[];
}

export type DeliveryStatus = 'pending' | 'retrying' | 'sent' | 'dead' | 'cancelled';

export interface DeliveryRecord {
    id: string;
    event_id: string;
    event: NotificationEvent | 'test';
    channel: NotificationChannel;
    recipient_kind: string;
    recipient: string;
    recipient_name?: string;
    locale: string;
    status: DeliveryStatus;
    attempts: number;
    last_error?: string;
    sop_id?: string;
    sop_title?: string;
    version_id?: string;
    version?: number;
    created_at: string;
    next_attempt_at?: string;
    delivered_at?: string;
}

export interface DeliveryFilter {
    status?: DeliveryStatus | '';
    channel?: NotificationChannel | '';
    event?: NotificationEvent | '';
    limit?: number;
    offset?: number;
}

/** An email a user can get, and whether they get it. */
export interface EmailPreference {
    event: NotificationEvent;
    audience: NotificationAudience;
    mandatory: boolean;
    mandatory_reason?: MandatoryReason;
    enabled: boolean;
}

/** Error reporting to Sentry or GlitchTip (Settings → Error reporting). */
export interface ErrorReportingSettings {
    enabled: boolean;
    /** Not a secret: it only allows sending events (docs/adr/0004). */
    dsn: string;
    environment: string;
    browser_enabled: boolean;
    /** Empty until first saved. */
    updated_at: string;
}

export interface AdminCreateUserResponse {
    id: string;
    warning?: string;
    message?: string;
    invite_link?: string;
    link?: string;
}

export interface AdminPasswordResetResponse {
    message: string;
    link?: string;
}

export interface BackupManifest {
    backup_format_version: number;
    app_version: string;
    created_at_utc: string;
    db_schema_version: number;
    data_layout_version: number;
}

/** Saved scheduled S3 backup settings (Settings → Backup). The secret is never returned. */
export interface BackupS3Settings {
    encryption_key_set: boolean;
    enabled: boolean;
    /** A bucket is saved. */
    configured: boolean;
    bucket: string;
    region: string;
    key_prefix: string;
    endpoint: string;
    use_path_style: boolean;
    /** Empty = the server's default AWS credential chain. */
    access_key_id: string;
    secret_configured: boolean;
    /** Go duration, e.g. `24h0m0s`. */
    interval: string;
    retention_max: number;
    retention_days: number;
}

/** PUT body: an empty `secret_access_key` keeps the stored secret. */
export interface BackupS3SettingsInput {
    enabled: boolean;
    bucket: string;
    region: string;
    key_prefix: string;
    endpoint: string;
    use_path_style: boolean;
    access_key_id: string;
    secret_access_key: string;
    interval: string;
    retention_max: number;
    retention_days: number;
}

/** Admin backup status: automatic S3 uploads (when switched on under Settings → Backup). */
export interface S3ScheduledBackupStatus {
    enabled: boolean;
    bucket?: string;
    key_prefix?: string;
    interval?: string;
    retention_max_objects?: number;
    retention_days?: number;
    last_run_utc?: string;
    last_success_utc?: string;
    last_object_key?: string;
    last_error?: string;
    next_run_utc?: string;
}

export interface BackupStatus {
    locked: boolean;
    message: string;
    pending_restore: boolean;
    s3_scheduled?: S3ScheduledBackupStatus;
}

export interface BackupImportValidation {
    ok: boolean;
    manifest: BackupManifest;
    note: string;
}

export interface BackupApplyResponse {
    ok: boolean;
    manifest: BackupManifest;
    requires_restart: boolean;
    pre_apply_backup: string;
    note: string;
}

export interface DiffLine {
    kind: 'context' | 'add' | 'del';
    text: string;
}

export interface VersionDiff {
    comparable: boolean;
    from_version_id?: string;
    from_version?: number;
    to_version_id: string;
    to_version: number;
    lines: DiffLine[];
}

export interface PublishedActivity {
    sop_id: string;
    title: string;
    version_id: string;
    version: number;
    change_summary: string;
    published_at: string;
    published_by: string;
}

export interface TrainingMember {
    user_id: string;
    display_name: string;
    signed_at?: string;
}

export interface SOPTrainingCoverage {
    sop_id: string;
    title: string;
    has_published: boolean;
    version_id?: string;
    version?: number;
    /** The SOP's groups; empty means every reader owes a signature. */
    groups: GroupRef[];
    /** The SOP has groups, but no member can sign. */
    no_one_required: boolean;
    /** Required readers who signed the published version. */
    signed: TrainingMember[];
    /** Required readers who have not. */
    unsigned: TrainingMember[];
    /** Readers who signed without owing it. */
    signed_not_required: TrainingMember[];
}

export interface UserSignatureStatus {
    sop_id: string;
    title: string;
    latest_version_id: string;
    latest_version: number;
    has_signed_latest: boolean;
    signed_older_version: boolean;
    last_sign_date?: string;
    /** The user owes a signature on this SOP; the others they may sign voluntarily. */
    required: boolean;
}
/** `GET /api/groups/signers`: who can sign, overall and per group (approvers and admins). */
export interface GroupSigners {
    /** Everyone who can sign as a reader: who owes an SOP with no groups. */
    all_readers: number;
    /** Each group's members who can sign, by user id. */
    groups: Record<string, string[]>;
}
