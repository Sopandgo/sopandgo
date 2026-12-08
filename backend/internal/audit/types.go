package audit

var strictAuditTypes = false

const (
	EntitySystem         = "system"
	EntityUser           = "user"
	EntitySOP            = "sop"
	EntitySOPVersion     = "sop_version"
	EntitySOPAsset       = "sop_asset"
	EntityTag            = "tag"
	EntityEmail          = "email"
	EntityAcknowledgment = "acknowledgment"
	EntityNotification   = "notification"
	EntityIntegration    = "integration"
	EntityGroup          = "group"
)

const (
	EventSystemRestart                = "system_restart"
	EventIntegrityCheck               = "integrity_check"
	EventLogin                        = "login"
	EventLoginFailed                  = "login_failed"
	EventLogout                       = "logout"
	EventUserCreated                  = "user_created"
	EventUserRoleUpdated              = "user_role_updated"
	EventUserStatusChanged            = "user_status_changed"
	EventUserPasswordUpdated          = "user_password_updated"
	EventUserAvatarUpdated            = "user_avatar_updated"
	EventUserAvatarRemoved            = "user_avatar_removed"
	EventAdminRevokedAllUserSessions  = "admin_revoked_all_user_sessions"
	EventSystemGlobalRevocation       = "system_global_revocation"
	EventSOPCreated                   = "sop_created"
	EventSOPArchived                  = "sop_archived"
	EventSOPUnarchived                = "sop_unarchived"
	EventSOPVersionCreated            = "sop_version_created"
	EventSOPVersionStateChanged       = "sop_version_state_changed"
	EventSOPAcknowledgmentCreated     = "sop_acknowledgment_created"
	EventAcknowledgmentAdded          = "acknowledgment_added"
	EventAssetAdded                   = "asset_added"
	EventTagCreated                   = "tag_created"
	EventTagAttached                  = "tag_attached"
	EventTagDetached                  = "tag_detached"
	EventTagRetired                   = "tag_retired"
	EventTagRevived                   = "tag_revived"
	EventEmailSent                    = "email_sent"
	EventEmailFailed                  = "email_failed"
	EventSmtpSettingsUpdated          = "smtp_settings_updated"
	EventMailModeUpdated              = "mail_mode_updated"
	EventDefaultLocaleUpdated         = "default_locale_updated"
	EventMailTransportUpdated         = "mail_transport_updated"
	EventResendSettingsUpdated        = "resend_settings_updated"
	EventManualInviteLinkGenerated    = "manual_invite_link_generated"
	EventManualResetLinkGenerated     = "manual_reset_link_generated"
	EventBackupExported               = "backup_exported"
	EventBackupImportValidated        = "backup_import_validated"
	EventBackupApplyStaged            = "backup_apply_staged"
	EventBackupS3Uploaded             = "backup_s3_uploaded"
	EventBackupS3Failed               = "backup_s3_failed"
	EventBackupS3SettingsUpdated      = "backup_s3_settings_updated"
	EventSOPVersionPDFArtifactCreated = "sop_version_pdf_artifact_created"
	EventSOPFavoriteAdded             = "sop_favorite_added"
	EventSOPFavoriteRemoved           = "sop_favorite_removed"
	EventNotificationSent             = "notification_sent"
	EventNotificationFailed           = "notification_failed"
	EventIntegrationSettingsUpdated   = "integration_settings_updated"
	// Notifications: the worker could not read or write the outbox; an admin
	// changed routing, resent a delivery or rotated the webhook signing
	// secret; a user changed which emails they get.
	EventNotificationWorkerFailed       = "notification_worker_failed"
	EventNotificationRoutesUpdated      = "notification_routes_updated"
	EventNotificationResent             = "notification_resent"
	EventNotificationPreferencesUpdated = "notification_preferences_updated"
	EventWebhookSigningSecretRotated    = "webhook_signing_secret_rotated"
	EventErrorReportingUpdated          = "error_reporting_settings_updated"
	EventErrorReportingTestSent         = "error_reporting_test_sent"
	EventTwoFactorEnabled               = "two_factor_enabled"
	EventTwoFactorDisabled              = "two_factor_disabled"
	EventTwoFactorReset                 = "two_factor_reset"
	EventTwoFactorRecoveryCodesIssued   = "two_factor_recovery_codes_generated"
	EventTwoFactorRecoveryCodeUsed      = "two_factor_recovery_code_used"
	EventTwoFactorPolicyUpdated         = "two_factor_policy_updated"
	EventAdminBreakGlassReset           = "admin_break_glass_reset"
	EventAdminBreakGlassFailed          = "admin_break_glass_failed"
	EventBrandingUpdated                = "branding_updated"
	EventBrandingLogoUpdated            = "branding_logo_updated"
	EventBrandingLogoRemoved            = "branding_logo_removed"
	EventBrandingReset                  = "branding_reset"
	EventAuditAnchored                  = "audit_anchored"
	EventAuditAnchorFailed              = "audit_anchor_failed"
	EventAuditAnchoringEnabled          = "audit_anchoring_enabled"
	EventAuditAnchoringDisabled         = "audit_anchoring_disabled"
	EventAuditAnchoringUpdated          = "audit_anchoring_settings_updated"
	EventIntegrityBaseline              = "integrity_baseline"
	EventBackupRestored                 = "backup_restored"
	EventAuditEvidenceExported          = "audit_evidence_exported"
	EventGroupCreated                   = "group_created"
	EventGroupUpdated                   = "group_updated"
	EventGroupDeleted                   = "group_deleted"
	EventGroupMemberAdded               = "group_member_added"
	EventGroupMemberRemoved             = "group_member_removed"
	EventSOPGroupsChanged               = "sop_groups_changed"
)

var knownEventTypes = map[string]struct{}{
	EventSystemRestart:                  {},
	EventIntegrityCheck:                 {},
	EventLogin:                          {},
	EventLoginFailed:                    {},
	EventLogout:                         {},
	EventUserCreated:                    {},
	EventUserRoleUpdated:                {},
	EventUserStatusChanged:              {},
	EventUserPasswordUpdated:            {},
	EventUserAvatarUpdated:              {},
	EventUserAvatarRemoved:              {},
	EventAdminRevokedAllUserSessions:    {},
	EventSystemGlobalRevocation:         {},
	EventSOPCreated:                     {},
	EventSOPArchived:                    {},
	EventSOPUnarchived:                  {},
	EventSOPVersionCreated:              {},
	EventSOPVersionStateChanged:         {},
	EventSOPAcknowledgmentCreated:       {},
	EventAcknowledgmentAdded:            {},
	EventAssetAdded:                     {},
	EventTagCreated:                     {},
	EventTagAttached:                    {},
	EventTagDetached:                    {},
	EventTagRetired:                     {},
	EventTagRevived:                     {},
	EventEmailSent:                      {},
	EventEmailFailed:                    {},
	EventSmtpSettingsUpdated:            {},
	EventMailModeUpdated:                {},
	EventDefaultLocaleUpdated:           {},
	EventMailTransportUpdated:           {},
	EventResendSettingsUpdated:          {},
	EventManualInviteLinkGenerated:      {},
	EventManualResetLinkGenerated:       {},
	EventBackupExported:                 {},
	EventBackupImportValidated:          {},
	EventBackupApplyStaged:              {},
	EventBackupS3Uploaded:               {},
	EventBackupS3Failed:                 {},
	EventBackupS3SettingsUpdated:        {},
	EventSOPVersionPDFArtifactCreated:   {},
	EventSOPFavoriteAdded:               {},
	EventSOPFavoriteRemoved:             {},
	EventNotificationSent:               {},
	EventNotificationFailed:             {},
	EventIntegrationSettingsUpdated:     {},
	EventNotificationWorkerFailed:       {},
	EventNotificationRoutesUpdated:      {},
	EventNotificationResent:             {},
	EventNotificationPreferencesUpdated: {},
	EventWebhookSigningSecretRotated:    {},
	EventErrorReportingUpdated:          {},
	EventErrorReportingTestSent:         {},
	EventTwoFactorEnabled:               {},
	EventTwoFactorDisabled:              {},
	EventTwoFactorReset:                 {},
	EventTwoFactorRecoveryCodesIssued:   {},
	EventTwoFactorRecoveryCodeUsed:      {},
	EventTwoFactorPolicyUpdated:         {},
	EventAdminBreakGlassReset:           {},
	EventAdminBreakGlassFailed:          {},
	EventBrandingUpdated:                {},
	EventBrandingLogoUpdated:            {},
	EventBrandingLogoRemoved:            {},
	EventBrandingReset:                  {},
	EventAuditAnchored:                  {},
	EventAuditAnchorFailed:              {},
	EventAuditAnchoringEnabled:          {},
	EventAuditAnchoringDisabled:         {},
	EventAuditAnchoringUpdated:          {},
	EventIntegrityBaseline:              {},
	EventBackupRestored:                 {},
	EventAuditEvidenceExported:          {},
	EventGroupCreated:                   {},
	EventGroupUpdated:                   {},
	EventGroupDeleted:                   {},
	EventGroupMemberAdded:               {},
	EventGroupMemberRemoved:             {},
	EventSOPGroupsChanged:               {},
}

var knownEntityTypes = map[string]struct{}{
	EntitySystem:         {},
	EntityUser:           {},
	EntitySOP:            {},
	EntitySOPVersion:     {},
	EntitySOPAsset:       {},
	EntityTag:            {},
	EntityEmail:          {},
	EntityAcknowledgment: {},
	EntityNotification:   {},
	EntityIntegration:    {},
	EntityGroup:          {},
}
