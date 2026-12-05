package notify

// Severity orders events by urgency. It sets the Gotify priority and how the
// admin UI marks the event.
type Severity string

const (
	SeverityInfo     Severity = "info"
	SeverityWarning  Severity = "warning"
	SeverityCritical Severity = "critical"
)

// Audience is who receives an event by email.
type Audience string

const (
	// AudienceReaders: active users who can sign as reader, minus the actor.
	AudienceReaders Audience = "readers"
	// AudienceApprovers: active users who can approve, minus the actor.
	AudienceApprovers Audience = "approvers"
	// AudienceAuthor: the version's author, unless they are the actor.
	AudienceAuthor Audience = "author"
	// AudienceAdmins: active admins, plus the optional ops address.
	AudienceAdmins Audience = "admins"
)

// Group is how the admin UI groups events.
type Group string

const (
	GroupLifecycle  Group = "lifecycle"
	GroupSecurity   Group = "security"
	GroupOperations Group = "operations"
)

// Reasons an email can't be switched off.
const (
	MandatoryVersionInForce = "version_in_force"
	MandatorySecurityAlert  = "security_alert"
)

// EventSpec describes one event type.
type EventSpec struct {
	Type     string   `json:"type"`
	Group    Group    `json:"group"`
	Severity Severity `json:"severity"`
	Audience Audience `json:"audience"`
	// EmailMandatory: a recipient can't opt out of this email. Readers must
	// sign published SOPs; admins must hear about break-glass use.
	EmailMandatory bool `json:"email_mandatory"`
	// MandatoryReason says why, as a code the UI words: "version_in_force"
	// (readers must know which version applies) or "security_alert".
	MandatoryReason string `json:"mandatory_reason,omitempty"`
	// titleKey and messageKey are the i18n keys for the channel text.
	// messageKey "" means the message is the event's Detail.
	titleKey, messageKey string
}

// Catalog lists every routable event, in the order the admin UI shows them.
var Catalog = []EventSpec{
	{Type: EventSOPRC, Group: GroupLifecycle, Severity: SeverityInfo, Audience: AudienceApprovers,
		titleKey: "notify.sop_rc.title", messageKey: "notify.sop_rc.message"},
	{Type: EventSOPPublished, Group: GroupLifecycle, Severity: SeverityInfo, Audience: AudienceReaders,
		EmailMandatory: true, MandatoryReason: MandatoryVersionInForce,
		titleKey: "notify.sop_published.title", messageKey: "notify.sop_published.message"},
	{Type: EventSOPRejected, Group: GroupLifecycle, Severity: SeverityWarning, Audience: AudienceAuthor,
		titleKey: "notify.sop_rejected.title", messageKey: "notify.sop_rejected.message"},
	{Type: EventBreakGlassUsed, Group: GroupSecurity, Severity: SeverityCritical, Audience: AudienceAdmins,
		EmailMandatory: true, MandatoryReason: MandatorySecurityAlert,
		titleKey: "notify.break_glass.title", messageKey: "notify.break_glass.message"},
	{Type: EventIntegrityCheckFailed, Group: GroupSecurity, Severity: SeverityCritical, Audience: AudienceAdmins,
		titleKey: "notify.integrity.title", messageKey: "notify.integrity.message"},
	{Type: EventAuditAnchorFailed, Group: GroupSecurity, Severity: SeverityCritical, Audience: AudienceAdmins,
		titleKey: "notify.anchor_failed.title"},
	{Type: EventAuditAnchoringChanged, Group: GroupSecurity, Severity: SeverityWarning, Audience: AudienceAdmins,
		titleKey: "notify.anchoring_changed.title"},
	{Type: EventBackupS3Failed, Group: GroupOperations, Severity: SeverityCritical, Audience: AudienceAdmins,
		titleKey: "notify.backup_failed.title"},
	{Type: EventBackupRestored, Group: GroupOperations, Severity: SeverityWarning, Audience: AudienceAdmins,
		titleKey: "notify.backup_restored.title", messageKey: "notify.backup_restored.message"},
}

var testSpec = EventSpec{Type: EventTest, Severity: SeverityInfo, titleKey: "notify.test.title", messageKey: "notify.test.message"}

// KnownEvents lists the routable event types in catalogue order.
var KnownEvents = func() []string {
	out := make([]string, len(Catalog))
	for i, s := range Catalog {
		out[i] = s.Type
	}
	return out
}()

// Spec returns the catalogue entry for t. The test ping has an entry too.
func Spec(t string) (EventSpec, bool) {
	if t == EventTest {
		return testSpec, true
	}
	for _, s := range Catalog {
		if s.Type == t {
			return s, true
		}
	}
	return EventSpec{}, false
}

// IsKnownEvent reports whether t is a routable event type.
func IsKnownEvent(t string) bool {
	s, ok := Spec(t)
	return ok && s.Type != EventTest
}

// gotifyPriority maps severity onto Gotify's 0–10 scale. 8 and up breaks
// through do-not-disturb on Android.
func gotifyPriority(eventType string) int {
	if eventType == EventTest {
		return 2
	}
	s, _ := Spec(eventType)
	switch s.Severity {
	case SeverityCritical:
		return 9
	case SeverityWarning:
		return 7
	default:
		return 5
	}
}
