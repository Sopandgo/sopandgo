package notify

// ChannelAvailability says whether a channel can send at all, and why not.
type ChannelAvailability struct {
	Available bool   `json:"available"`
	Reason    string `json:"reason,omitempty"`
}

// MatrixRow is one event in the routing table.
type MatrixRow struct {
	EventSpec
	// AudienceCount is how many active accounts with an address the email
	// audience has now (for the author audience: who could be an author).
	AudienceCount int `json:"audience_count"`
	// AudienceVaries: the email goes to the readers an SOP's groups name, so
	// AudienceCount is the most it reaches ("up to N"). True once the
	// instance has a group.
	AudienceVaries bool            `json:"audience_varies"`
	Routes         map[string]bool `json:"routes"`
}

// Matrix is the whole routing table for the admin UI.
type Matrix struct {
	Channels map[string]ChannelAvailability `json:"channels"`
	Events   []MatrixRow                    `json:"events"`
	OpsEmail string                         `json:"ops_email"`
}

// Matrix returns the routing table with each channel's availability and
// each event's email audience size.
func (s *Service) Matrix() (Matrix, error) {
	out := Matrix{Channels: map[string]ChannelAvailability{}, Events: []MatrixRow{}}
	routes, err := s.store.Routes()
	if err != nil {
		return out, err
	}
	if out.OpsEmail, err = s.store.OpsEmail(); err != nil {
		return out, err
	}
	mailOK, err := s.mailAvailable()
	if err != nil {
		return out, err
	}
	out.Channels[ChannelEmail] = ChannelAvailability{Available: mailOK}
	if !mailOK {
		out.Channels[ChannelEmail] = ChannelAvailability{Reason: ReasonMailOff}
	}
	for _, ch := range []string{ChannelSlack, ChannelGotify, ChannelWebhook} {
		ok, why, err := s.store.channelState(ch)
		if err != nil {
			return out, err
		}
		out.Channels[ch] = ChannelAvailability{Available: ok, Reason: why}
	}
	var people []Recipient
	groupsInUse := false
	if s.dir != nil {
		if people, err = s.dir.Recipients(); err != nil {
			return out, err
		}
		if groupsInUse, err = s.dir.GroupsInUse(); err != nil {
			return out, err
		}
	}
	for _, spec := range Catalog {
		row := MatrixRow{EventSpec: spec, Routes: routes[spec.Type], AudienceVaries: groupsInUse && spec.Audience == AudienceReaders}
		for _, p := range people {
			if p.Active && p.Email != "" && eligible(spec, p) {
				row.AudienceCount++
			}
		}
		out.Events = append(out.Events, row)
	}
	return out, nil
}
