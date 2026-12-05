package notify

import "time"

// Notification event types. The catalogue (catalog.go) says, for each one,
// how severe it is, who receives it by email and whether that email can be
// switched off.
const (
	EventSOPPublished         = "sop_published"
	EventSOPRC                = "sop_rc"
	EventSOPRejected          = "sop_rejected"
	EventBackupS3Failed       = "backup_s3_failed"
	EventIntegrityCheckFailed = "integrity_check_failed"
	// EventBreakGlassUsed is sent when the host-only recover-admin command resets an admin.
	EventBreakGlassUsed = "break_glass_used"
	// Audit anchoring: a run failed; anchoring was switched on, off or
	// reconfigured; a backup restore replaced the audit chain.
	EventAuditAnchorFailed     = "audit_anchor_failed"
	EventAuditAnchoringChanged = "audit_anchoring_changed"
	EventBackupRestored        = "backup_restored"
	// EventTest is an admin's test ping. It is never routed or stored.
	EventTest = "test"
)

// Event is what happened, in data rather than prose: each channel renders
// it in the language its recipient needs (see render.go). The fields are
// snapshotted into the outbox when the event is emitted.
type Event struct {
	Type       string    `json:"event"`
	OccurredAt time.Time `json:"occurred_at"`

	// SOP lifecycle.
	SOPID         string `json:"sop_id,omitempty"`
	SOPTitle      string `json:"sop_title,omitempty"`
	VersionID     string `json:"version_id,omitempty"`
	Version       int    `json:"version,omitempty"`
	ChangeSummary string `json:"change_summary,omitempty"`
	Reason        string `json:"reason,omitempty"`
	// AuthorID is who created the version; a rejection is emailed to them.
	AuthorID string `json:"author_id,omitempty"`
	URL      string `json:"url,omitempty"`

	// ActorID did what caused the event. They are never emailed about it.
	ActorID   string `json:"actor_id,omitempty"`
	ActorName string `json:"actor,omitempty"`

	// Detail is free text for an ops alert, such as the error a backup ran
	// into. It is shown as written, in whatever language produced it.
	Detail string `json:"detail,omitempty"`
	// Params fill the placeholders of the event's catalogue message
	// (for example the counts of an integrity check).
	Params map[string]string `json:"params,omitempty"`
	// Extra is passed through to the webhook envelope unchanged.
	Extra map[string]any `json:"extra,omitempty"`
}
