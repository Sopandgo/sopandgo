package sop

import (
	"errors"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/group"
)

const (
	MaxChangeSummaryRunes = 500
	MaxRejectReasonRunes  = 500
	MaxArchiveReasonRunes = 500
)

var (
	ErrChangeSummaryRequired = errkind.New(errkind.Invalid, "change summary is required")
	ErrChangeSummaryTooLong  = errkind.New(errkind.Invalid, "change summary must be 500 characters or fewer")
	ErrRejectReasonRequired  = errkind.New(errkind.Invalid, "a reason for rejecting is required")
	ErrRejectReasonTooLong   = errkind.New(errkind.Invalid, "the reason for rejecting must be 500 characters or fewer")
	ErrArchiveReasonRequired = errkind.New(errkind.Invalid, "a reason for archiving is required")
	ErrArchiveReasonTooLong  = errkind.New(errkind.Invalid, "the reason for archiving must be 500 characters or fewer")
	// ErrActorRequired refuses a lifecycle change without a named actor, before anything is written.
	ErrActorRequired = errors.New("an actor is required for a lifecycle change")
	// ErrSOPArchived blocks every change to an archived SOP's content, lifecycle and
	// signatures. It is a conflict.
	ErrSOPArchived = errkind.New(errkind.Conflict, "this SOP is archived; unarchive it first")

	// ErrInvalidAssetReference refuses version content that links an asset the
	// SOP doesn't have, or an asset URL that can't be decoded. The message names
	// the reference ("referenced asset not found: assets/x.png"); the frontend
	// reads that text.
	ErrInvalidAssetReference = errkind.New(errkind.Invalid, "invalid asset reference")
	// ErrAssetExists refuses an upload whose file name the SOP already uses.
	ErrAssetExists = errkind.New(errkind.Conflict, "asset already exists")
	// ErrInvalidAssetFilename refuses an upload whose file name would leave the
	// SOP's asset folder.
	ErrInvalidAssetFilename = errkind.New(errkind.Invalid, "invalid asset file name")
)

// ArchiveFilter selects SOPs by archive state in ListSOPs.
type ArchiveFilter string

const (
	ArchiveFilterActive ArchiveFilter = ""     // SOPs in use (the default)
	ArchiveFilterOnly   ArchiveFilter = "only" // archived SOPs only
	ArchiveFilterAll    ArchiveFilter = "all"  // both
)

type SOP struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	CreatedAt time.Time `json:"created_at"`
	// ArchivedAt is nil while the SOP is in use.
	ArchivedAt *time.Time `json:"archived_at"`
}

// SOPArchive says who archived an SOP, when and why.
type SOPArchive struct {
	Reason      string    `json:"reason"`
	ActorUserID string    `json:"actor_user_id"`
	ActorName   string    `json:"actor_name"`
	ArchivedAt  time.Time `json:"archived_at"`
}

type SOPWithTags struct {
	ID         string    `json:"id"`
	Title      string    `json:"title"`
	CreatedAt  time.Time `json:"created_at"`
	Tags       []Tag     `json:"tags"`
	IsFavorite bool      `json:"is_favorite"`
	// Archive is nil while the SOP is in use.
	Archive *SOPArchive `json:"archive"`
	// LatestVersion is the highest version number in its current state; nil before the first version.
	LatestVersion *SOPListVersion `json:"latest_version"`
	// PublishedVersion and PublishedVersionID name the version readers see; nil until one is published.
	// Both are read from the version states each time, never stored on the SOP.
	PublishedVersion   *int    `json:"published_version"`
	PublishedVersionID *string `json:"published_version_id"`
	// Groups decide who owes a signature; none means every reader does.
	Groups []group.Ref `json:"groups"`
}

type SOPListItem struct {
	SOP
	Tags       []Tag `json:"tags"`
	IsFavorite bool  `json:"is_favorite"`
	// LatestVersion is the highest version number in its current state; nil before the first version.
	LatestVersion *SOPListVersion `json:"latest_version"`
	// PublishedVersion is the number of the version readers see; nil until one is published.
	PublishedVersion *int `json:"published_version"`
}

type SOPListVersion struct {
	ID        string    `json:"id"`
	Version   int       `json:"version"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"created_at"`
}

type Tag struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	IsActive bool   `json:"is_active"`
}

type SOPVersion struct {
	ID            string    `json:"id"`
	SOPID         string    `json:"sop_id"`
	Version       int       `json:"version"`
	ContentPath   string    `json:"content_path"`
	ContentHash   string    `json:"content_hash"`
	ChangeSummary string    `json:"change_summary"`
	CreatedAt     time.Time `json:"created_at"`
	Status        string    `json:"status"`
}

// SOP version states
const (
	StateDraft      = "draft"
	StateRC         = "rc"
	StatePublished  = "published"
	StateRejected   = "rejected"
	StateSuperseded = "superseded"
)

type SOPVersionState struct {
	ID           string    `json:"id"`
	SOPVersionID string    `json:"sop_version_id"`
	State        string    `json:"state"`
	ActorUserID  string    `json:"actor_user_id"`
	CreatedAt    time.Time `json:"created_at"`
}

type SOPVersionSummary struct {
	ID              string                      `json:"id"`
	SOPID           string                      `json:"sop_id"`
	Version         int                         `json:"version"`
	Status          string                      `json:"status"`
	ChangeSummary   string                      `json:"change_summary"`
	Content         string                      `json:"content"`
	ContentHash     string                      `json:"content_hash"`
	Assets          []SOPAsset                  `json:"assets"`
	Acknowledgments []SOPAcknowledgmentWithUser `json:"acknowledgments"`
	CreatedAt       time.Time                   `json:"created_at"`
	HashValid       bool                        `json:"hash_valid"`
	Tags            []Tag                       `json:"tags"`
	// Rejection says who rejected the version, when and why; nil unless it is rejected.
	Rejection *VersionRejection `json:"rejection"`
}

// VersionRejection is the state row that rejected a version.
type VersionRejection struct {
	// Reason is nil for rejections recorded before reasons were stored.
	Reason      *string   `json:"reason"`
	ActorUserID string    `json:"actor_user_id"`
	ActorName   string    `json:"actor_name"`
	CreatedAt   time.Time `json:"created_at"`
}

type SOPVersionPDFArtifact struct {
	ID               string    `json:"id"`
	SOPID            string    `json:"sop_id"`
	SOPVersionID     string    `json:"sop_version_id"`
	Stage            string    `json:"stage"`
	GeneratorVersion string    `json:"generator_version"`
	FilePath         string    `json:"file_path"`
	ContentHash      string    `json:"content_hash"`
	SizeBytes        int64     `json:"size_bytes"`
	CreatedAt        time.Time `json:"created_at"`
	CreatedBy        string    `json:"created_by"`
}

type SOPAsset struct {
	ID          string    `json:"id"`
	SOPID       string    `json:"sop_id"`
	Filename    string    `json:"file_name"`
	ContentPath string    `json:"content_path"`
	ContentHash string    `json:"content_hash"`
	CreatedAt   time.Time `json:"created_at"`
}

type SOPAcknowledgment struct {
	ID                 string    `json:"id"`
	SOPVersionID       string    `json:"sop_version_id"`
	UserID             string    `json:"user_id"`
	AcknowledgmentType string    `json:"ack_type"`
	CreatedAt          time.Time `json:"created_at"`
}

type SOPAcknowledgmentWithUser struct {
	ID                 string    `json:"id"`
	SOPVersionID       string    `json:"sop_version_id"`
	UserID             string    `json:"user_id"`
	AcknowledgmentType string    `json:"ack_type"`
	CreatedAt          time.Time `json:"created_at"`
	// User is the signer by public fields only.
	User auth.PublicUser `json:"user"`
}

// Acknowledgment Types
const (
	AckTypeAuthor   = "author"
	AckTypeApproved = "approver"
	AckTypeRead     = "reader"
)

// Integrity

type SystemIntegrityReport struct {
	OK        bool             `json:"ok"`
	CheckedAt string           `json:"checked_at"`
	Versions  IntegritySection `json:"versions"`
	Assets    IntegritySection `json:"assets"`
}

type IntegritySection struct {
	Checked int                `json:"checked"`
	Valid   int                `json:"valid"`
	Invalid int                `json:"invalid"`
	Failed  []IntegrityFailure `json:"failed,omitempty"` // Changed from map to struct
}

type IntegrityFailure struct {
	SOPID   string `json:"sop_id"`
	Version int    `json:"version,omitempty"`  // Only for version failures
	AssetID string `json:"asset_id,omitempty"` // Only for asset failures
	Error   string `json:"error"`
}

// User Signature Tracking

type DiffLine struct {
	Kind string `json:"kind"` // context, add, del
	Text string `json:"text"`
}

type VersionDiff struct {
	Comparable    bool       `json:"comparable"`
	FromVersionID string     `json:"from_version_id,omitempty"`
	FromVersion   int        `json:"from_version,omitempty"`
	ToVersionID   string     `json:"to_version_id"`
	ToVersion     int        `json:"to_version"`
	Lines         []DiffLine `json:"lines"`
}

type PublishedActivity struct {
	SOPID         string    `json:"sop_id"`
	Title         string    `json:"title"`
	VersionID     string    `json:"version_id"`
	Version       int       `json:"version"`
	ChangeSummary string    `json:"change_summary"`
	PublishedAt   time.Time `json:"published_at"`
	PublishedBy   string    `json:"published_by"`
}

type TrainingMember struct {
	UserID      string  `json:"user_id"`
	DisplayName string  `json:"display_name"`
	SignedAt    *string `json:"signed_at,omitempty"`
}

// SOPTrainingCoverage is who owes a reader signature on an SOP's published
// version, and who has given one.
type SOPTrainingCoverage struct {
	SOPID        string `json:"sop_id"`
	Title        string `json:"title"`
	HasPublished bool   `json:"has_published"`
	VersionID    string `json:"version_id,omitempty"`
	Version      int    `json:"version,omitempty"`
	// Groups are the SOP's groups; none means every reader owes a signature.
	Groups []group.Ref `json:"groups"`
	// NoOneRequired: the SOP has groups, but none of their members can sign.
	NoOneRequired bool `json:"no_one_required"`
	// Signed and Unsigned list the required readers only.
	Signed   []TrainingMember `json:"signed"`
	Unsigned []TrainingMember `json:"unsigned"`
	// SignedNotRequired lists readers who signed without owing it.
	SignedNotRequired []TrainingMember `json:"signed_not_required"`
}

type UserSignatureStatus struct {
	SOPID              string  `json:"sop_id"`
	Title              string  `json:"title"`
	LatestVersionID    string  `json:"latest_version_id"`
	LatestVersion      int     `json:"latest_version"`
	HasSignedLatest    bool    `json:"has_signed_latest"`
	SignedOlderVersion bool    `json:"signed_older_version"`
	LastSignDate       *string `json:"last_sign_date,omitempty"` // Pointer to handle nulls
	// Required: the user owes a signature on this SOP (see group.Duties).
	// The other rows are SOPs they may sign voluntarily.
	Required bool `json:"required"`
}
