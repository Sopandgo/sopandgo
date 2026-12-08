package notify

import (
	"context"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
)

// channelSender delivers one message to Slack, Gotify or the webhook.
type channelSender interface {
	Send(ctx context.Context, m Message) error
}

// Auditor writes audit events (satisfied by *audit.Logger).
type Auditor interface {
	Log(executor audit.DBTX, eventType, entityType, entityID string, actorUserID *string, payload any) error
}

// Mailer sends notification email. Available reports whether email can be
// sent at all (a transport is saved and switched on).
type Mailer interface {
	Send(to []string, subject, body string) error
	Available() (bool, error)
}

// Channel names, used in routes, the outbox, audit payloads and settings.
const (
	ChannelEmail   = "email"
	ChannelSlack   = "slack"
	ChannelGotify  = "gotify"
	ChannelWebhook = "webhook"
)

// AllChannels lists channels in the order the admin UI shows them.
var AllChannels = []string{ChannelEmail, ChannelSlack, ChannelGotify, ChannelWebhook}

func isChannel(c string) bool {
	for _, ch := range AllChannels {
		if ch == c {
			return true
		}
	}
	return false
}

// Why a delivery happens or is skipped. The admin preview and the CLI show
// these; the frontend translates them.
const (
	ReasonRouted        = "routed"         // Slack, Gotify, webhook: the route is on
	ReasonReader        = "reader"         // can sign as reader
	ReasonApprover      = "approver"       // can approve
	ReasonAuthor        = "author"         // created the version
	ReasonAdmin         = "admin"          // administers the instance
	ReasonOpsAddress    = "ops_address"    // the fixed ops address
	ReasonActor         = "actor"          // did it themselves
	ReasonInactive      = "inactive"       // account deactivated
	ReasonNoEmail       = "no_email"       // no address on the account
	ReasonOptedOut      = "opted_out"      // switched this email off
	ReasonRouteOff      = "route_off"      // the admin switched this event off for the channel
	ReasonChannelOff    = "channel_off"    // the channel is saved but switched off
	ReasonNotConfigured = "not_configured" // the channel is not set up
	ReasonMailOff       = "mail_off"       // no email transport is switched on
	ReasonNoAuthor      = "no_author"      // the version's author is unknown
	ReasonNotRequired   = "not_required"   // the SOP's groups leave this reader out
)
