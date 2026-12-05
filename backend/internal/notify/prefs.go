package notify

// EmailPreference is one email a user can receive, and whether they get it.
type EmailPreference struct {
	Event     string   `json:"event"`
	Audience  Audience `json:"audience"`
	Mandatory bool     `json:"mandatory"`
	// MandatoryReason is why a mandatory email can't be switched off.
	MandatoryReason string `json:"mandatory_reason,omitempty"`
	Enabled         bool   `json:"enabled"`
}

// eligible reports whether r's role puts them in spec's email audience.
// An author is anyone who can write versions.
func eligible(spec EventSpec, r Recipient) bool {
	switch spec.Audience {
	case AudienceReaders:
		return r.CanRead
	case AudienceApprovers:
		return r.CanApprove
	case AudienceAuthor:
		return r.CanWrite
	case AudienceAdmins:
		return r.IsAdmin
	}
	return false
}

// EmailPreferences lists the emails r can receive. Mandatory ones are
// always enabled.
func (s *Service) EmailPreferences(r Recipient) ([]EmailPreference, error) {
	off, err := s.store.emailOptOuts(r.ID)
	if err != nil {
		return nil, err
	}
	out := []EmailPreference{}
	for _, spec := range Catalog {
		if !eligible(spec, r) {
			continue
		}
		out = append(out, EmailPreference{
			Event:           spec.Type,
			Audience:        spec.Audience,
			Mandatory:       spec.EmailMandatory,
			MandatoryReason: spec.MandatoryReason,
			Enabled:         spec.EmailMandatory || !off[spec.Type],
		})
	}
	return out, nil
}

// SetEmailPreference switches one optional email on or off for r.
func (s *Service) SetEmailPreference(r Recipient, event string, enabled bool) error {
	spec, ok := Spec(event)
	if !ok || event == EventTest {
		return ErrInvalidEvent
	}
	if !eligible(spec, r) {
		return ErrNotYourEmail
	}
	if spec.EmailMandatory && !enabled {
		return ErrMandatoryEmail
	}
	return s.store.setEmailPref(r.ID, event, enabled)
}
