package notify

import (
	"fmt"
	"slices"

	"github.com/sopandgo/sopandgo/backend/internal/i18n"
)

// Recipient is one user account as routing sees it.
type Recipient struct {
	ID          string
	Email       string
	DisplayName string
	Locale      string
	Active      bool
	// CanRead: may sign as reader. CanWrite: may author versions.
	// CanApprove: may approve. IsAdmin: administers the instance.
	CanRead, CanWrite, CanApprove, IsAdmin bool
}

// Directory lists the instance's user accounts.
type Directory interface {
	Recipients() ([]Recipient, error)
	// RequiredReaders returns the IDs of the people who owe a reader
	// signature on sopID (internal/group). The publish email goes to them.
	RequiredReaders(sopID string) (map[string]bool, error)
	// GroupsInUse reports whether the instance has any group, so who a
	// publish email reaches depends on the SOP.
	GroupsInUse() (bool, error)
}

// Recipient kinds in a delivery.
const (
	KindUser    = "user"    // Recipient is a user ID
	KindAddress = "address" // Recipient is the ops address
	KindChannel = "channel" // Recipient is the channel name
)

// Delivery is one message that will be sent, and why.
type Delivery struct {
	Channel       string `json:"channel"`
	RecipientKind string `json:"recipient_kind"`
	Recipient     string `json:"recipient"`
	RecipientName string `json:"recipient_name,omitempty"`
	Locale        string `json:"locale"`
	Reason        string `json:"reason"`
}

// Skip is a channel or recipient that gets nothing, and why.
type Skip struct {
	Channel       string `json:"channel"`
	RecipientKind string `json:"recipient_kind,omitempty"`
	Recipient     string `json:"recipient,omitempty"`
	RecipientName string `json:"recipient_name,omitempty"`
	Reason        string `json:"reason"`
}

// Plan answers, for one event, who gets what and why. Sending, the admin
// preview and the CLI all use it.
type Plan struct {
	Event      Event      `json:"event"`
	Deliveries []Delivery `json:"deliveries"`
	Skips      []Skip     `json:"skips"`
}

func (s *Service) orgLocale() string {
	return i18n.ReadDefaultLocale(s.store.db)
}

// Plan routes ev. It sends nothing.
func (s *Service) Plan(ev Event) (Plan, error) {
	p := Plan{Event: ev, Deliveries: []Delivery{}, Skips: []Skip{}}
	spec, ok := Spec(ev.Type)
	if !ok || ev.Type == EventTest {
		return p, fmt.Errorf("%w: %q", ErrInvalidEvent, ev.Type)
	}
	routes, err := s.store.Routes()
	if err != nil {
		return p, err
	}
	locale := s.orgLocale()

	if !routes[ev.Type][ChannelEmail] {
		p.Skips = append(p.Skips, Skip{Channel: ChannelEmail, Reason: ReasonRouteOff})
	} else if ok, err := s.mailAvailable(); err != nil {
		return p, err
	} else if !ok {
		p.Skips = append(p.Skips, Skip{Channel: ChannelEmail, Reason: ReasonMailOff})
	} else if err := s.planEmail(&p, ev, spec, locale); err != nil {
		return p, err
	}

	for _, ch := range []string{ChannelSlack, ChannelGotify, ChannelWebhook} {
		if !routes[ev.Type][ch] {
			p.Skips = append(p.Skips, Skip{Channel: ch, Reason: ReasonRouteOff})
			continue
		}
		ready, why, err := s.store.channelState(ch)
		if err != nil {
			return p, err
		}
		if !ready {
			p.Skips = append(p.Skips, Skip{Channel: ch, Reason: why})
			continue
		}
		p.Deliveries = append(p.Deliveries, Delivery{
			Channel: ch, RecipientKind: KindChannel, Recipient: ch, Locale: locale, Reason: ReasonRouted,
		})
	}
	return p, nil
}

func (s *Service) mailAvailable() (bool, error) {
	if s.mailer == nil {
		return false, nil
	}
	return s.mailer.Available()
}

// audienceReason says whether r belongs to spec's email audience for ev.
func audienceReason(spec EventSpec, ev Event, r Recipient) string {
	switch spec.Audience {
	case AudienceReaders:
		if r.CanRead {
			return ReasonReader
		}
	case AudienceApprovers:
		if r.CanApprove {
			return ReasonApprover
		}
	case AudienceAuthor:
		if ev.AuthorID != "" && r.ID == ev.AuthorID {
			return ReasonAuthor
		}
	case AudienceAdmins:
		if r.IsAdmin {
			return ReasonAdmin
		}
	}
	return ""
}

func (s *Service) planEmail(p *Plan, ev Event, spec EventSpec, orgLocale string) error {
	if spec.Audience == AudienceAuthor && ev.AuthorID == "" {
		p.Skips = append(p.Skips, Skip{Channel: ChannelEmail, Reason: ReasonNoAuthor})
	}
	if s.dir != nil {
		people, err := s.dir.Recipients()
		if err != nil {
			return err
		}
		optOuts, err := s.store.AllOptOuts()
		if err != nil {
			return err
		}
		// A reader email about an SOP goes to the people who owe a signature
		// on it, the same rule as signature coverage.
		var required map[string]bool
		if spec.Audience == AudienceReaders && ev.SOPID != "" {
			if required, err = s.dir.RequiredReaders(ev.SOPID); err != nil {
				return err
			}
		}
		for _, r := range people {
			reason := audienceReason(spec, ev, r)
			if reason == "" {
				continue
			}
			skip := func(why string) {
				p.Skips = append(p.Skips, Skip{Channel: ChannelEmail, RecipientKind: KindUser, Recipient: r.ID, RecipientName: r.DisplayName, Reason: why})
			}
			switch {
			case !r.Active:
				skip(ReasonInactive)
			case required != nil && !required[r.ID]:
				skip(ReasonNotRequired)
			case ev.ActorID != "" && r.ID == ev.ActorID:
				skip(ReasonActor)
			case r.Email == "":
				skip(ReasonNoEmail)
			case !spec.EmailMandatory && slices.Contains(optOuts[r.ID], ev.Type):
				skip(ReasonOptedOut)
			default:
				loc, ok := i18n.Normalize(r.Locale)
				if !ok {
					loc = orgLocale
				}
				p.Deliveries = append(p.Deliveries, Delivery{
					Channel: ChannelEmail, RecipientKind: KindUser, Recipient: r.ID, RecipientName: r.DisplayName,
					Locale: loc, Reason: reason,
				})
			}
		}
	}
	if spec.Audience == AudienceAdmins {
		addr, err := s.store.OpsEmail()
		if err != nil {
			return err
		}
		if addr != "" {
			p.Deliveries = append(p.Deliveries, Delivery{
				Channel: ChannelEmail, RecipientKind: KindAddress, Recipient: addr, Locale: orgLocale, Reason: ReasonOpsAddress,
			})
		}
	}
	return nil
}
