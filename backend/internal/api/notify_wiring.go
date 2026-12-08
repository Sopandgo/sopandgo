package api

import (
	"context"
	"fmt"
	"log"
	"strings"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/group"
	"github.com/sopandgo/sopandgo/backend/internal/i18n"
	"github.com/sopandgo/sopandgo/backend/internal/mail"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/sop"
)

// NotifyDirectory lists user accounts for notification routing, and asks
// the group rule who owes a signature on an SOP.
type NotifyDirectory struct {
	Auth   *auth.Service
	Groups *group.Service
}

// Recipients implements notify.Directory.
func (d NotifyDirectory) Recipients() ([]notify.Recipient, error) {
	users, err := d.Auth.ListUsers()
	if err != nil {
		return nil, err
	}
	out := make([]notify.Recipient, 0, len(users))
	for _, u := range users {
		out = append(out, recipientFromUser(u))
	}
	return out, nil
}

// RequiredReaders implements notify.Directory with the group rule.
func (d NotifyDirectory) RequiredReaders(sopID string) (map[string]bool, error) {
	users, err := d.Auth.ListUsers()
	if err != nil {
		return nil, err
	}
	required, err := d.Groups.RequiredReaders(sopID, users)
	if err != nil {
		return nil, err
	}
	out := make(map[string]bool, len(required))
	for _, u := range required {
		out[u.ID] = true
	}
	return out, nil
}

// GroupsInUse implements notify.Directory.
func (d NotifyDirectory) GroupsInUse() (bool, error) {
	duties, err := d.Groups.Duties()
	if err != nil {
		return false, err
	}
	return duties.AnyGroup(), nil
}

func recipientFromUser(u auth.User) notify.Recipient {
	return notify.Recipient{
		ID:          u.ID,
		Email:       strings.TrimSpace(u.Email),
		DisplayName: u.DisplayName,
		Locale:      u.Locale,
		Active:      u.IsActive,
		CanRead:     auth.HasPermission(u.Role, auth.ScopeSOPSignReader),
		CanWrite:    auth.HasPermission(u.Role, auth.ScopeSOPWrite),
		CanApprove:  auth.HasPermission(u.Role, auth.ScopeSOPSignApprover),
		IsAdmin:     u.Role == auth.RoleAdmin,
	}
}

// NotifyMailer sends notification email through the mail service, and only
// while an email transport is saved and switched on.
type NotifyMailer struct {
	Mail     *mail.Service
	Settings *mail.SMTPSettingsStore
}

// Send implements notify.Mailer.
func (m NotifyMailer) Send(to []string, subject, body string) error {
	return m.Mail.SendNotification(to, subject, body)
}

// Available implements notify.Mailer.
func (m NotifyMailer) Available() (bool, error) {
	mode, err := m.Settings.EffectiveMailMode()
	if err != nil {
		return false, err
	}
	return mode != mail.MailModeManualLinks, nil
}

// WireNotify connects the notification service to users, email and this
// instance's name. api.New calls it; so does the CLI.
func WireNotify(n *notify.Service, a *auth.Service, g *group.Service, m *mail.Service, settings *mail.SMTPSettingsStore, origin string) {
	if n == nil {
		return
	}
	if a != nil && g != nil {
		n.SetDirectory(NotifyDirectory{Auth: a, Groups: g})
	}
	if m != nil && settings != nil {
		n.SetMailer(NotifyMailer{Mail: m, Settings: settings})
	}
	n.SetInstance(func() notify.Instance {
		return notify.Instance{Origin: strings.TrimRight(origin, "/"), Name: i18n.AppName()}
	})
}

func (s *Server) lifecycleEvent(eventType, versionID, actorID, rejectReason string) (notify.Event, error) {
	return LifecycleEvent(s.sopService, s.authService, s.Config.Origin, eventType, versionID, actorID, rejectReason)
}

// LifecycleEvent builds the event for a version's promotion, publication or
// rejection. actorID "" (a preview) leaves no one out as the actor.
func LifecycleEvent(sops *sop.Service, users *auth.Service, origin, eventType, versionID, actorID, rejectReason string) (notify.Event, error) {
	version, err := sops.GetSOPVersionByID(versionID)
	if err != nil {
		return notify.Event{}, err
	}
	sopRow, err := sops.GetSOPByID(version.SOPID)
	if err != nil {
		return notify.Event{}, err
	}
	authorID, err := sops.VersionAuthorID(versionID)
	if err != nil {
		return notify.Event{}, err
	}
	actorName := ""
	if actorID != "" {
		if u, err := users.GetUserByID(actorID); err == nil && u != nil {
			actorName = u.DisplayName
		}
	}
	origin = strings.TrimRight(origin, "/")
	link := fmt.Sprintf("%s/sops/%s/v/%s", origin, version.SOPID, version.ID)
	switch eventType {
	case notify.EventSOPPublished:
		link = fmt.Sprintf("%s/sops/%s/v/latest", origin, version.SOPID)
	case notify.EventSOPRC:
		// Approvers land on the Changes tab.
		link += "?view=changes"
	}
	return notify.Event{
		Type:          eventType,
		SOPID:         version.SOPID,
		SOPTitle:      sopRow.Title,
		VersionID:     version.ID,
		Version:       version.Version,
		ChangeSummary: version.ChangeSummary,
		Reason:        rejectReason,
		AuthorID:      authorID,
		URL:           link,
		ActorID:       actorID,
		ActorName:     actorName,
	}, nil
}

// notifyLifecycle queues a lifecycle notification. It never fails the
// request: the lifecycle change has already happened.
func (s *Server) notifyLifecycle(eventType, versionID, actorID, rejectReason string) {
	if s.notifyService == nil {
		return
	}
	ev, err := s.lifecycleEvent(eventType, versionID, actorID, rejectReason)
	if err != nil {
		log.Printf("notify %s skipped: version %s: %v", eventType, versionID, err)
		return
	}
	s.notifyService.Emit(context.Background(), ev)
}
