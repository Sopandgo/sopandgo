package main

import (
	"database/sql"
	"fmt"
	"log"
	"os"
	"strings"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/api"
	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/group"
	"github.com/sopandgo/sopandgo/backend/internal/mail"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/sop"
)

// Example destinations for the public demo. The .invalid top-level domain
// never resolves, and a demo sends nothing anyway: mail and notifications
// are silenced, and the demo API refuses tests and resends.
const (
	demoSMTPHost     = "smtp.example.invalid"
	demoMailFrom     = "SOPandGO Demo <sopandgo@demo.local>"
	demoSlackURL     = "https://hooks.slack.example.invalid/services/DEMO"
	demoWebhookURL   = "https://lims.example.invalid/hooks/sopandgo"
	demoOpsEmail     = "lab-ops@demo.local"
	demoSlackFailure = "slack: POST https://hooks.slack.example.invalid: status 404: no_service"
)

// demoFormerUser is a deactivated account, so Admin → Users shows one.
var demoFormerUser = demoUser{"former", "Former Lab Technician", "former@demo.local", auth.RoleViewer}

// seedDemoConfig gives a public demo's admin area something to show. It
// always seeds what needs no SECRET_ENCRYPTION_KEY: notification routing, an
// ops address, an email a user switched off, and a deactivated user who stays
// in a group. With the
// key it also configures SMTP, Slack and a signed webhook, and records the
// deliveries the seeded lifecycle would have made. Without the key those stay
// unconfigured, and the admin pages show the missing-key warnings instead.
func seedDemoConfig(db *sql.DB, auditLogger *audit.Logger, authService *auth.Service, sopService *sop.Service, groupService *group.Service, userIDs, groupIDs map[string]string, key []byte, origin string) error {
	smtpStore := mail.NewSMTPSettingsStore(db, key)
	settings := notify.NewSettingsStore(db, key)
	n := notify.NewService(settings, auditLogger)

	routes, err := settings.Routes()
	if err != nil {
		return fmt.Errorf("read notification routes: %w", err)
	}
	routes[notify.EventSOPRC][notify.ChannelSlack] = true
	routes[notify.EventSOPPublished][notify.ChannelSlack] = true
	routes[notify.EventSOPPublished][notify.ChannelWebhook] = true
	for _, spec := range notify.Catalog {
		if spec.Group != notify.GroupLifecycle {
			routes[spec.Type][notify.ChannelWebhook] = true
		}
	}
	if err := settings.SetRoutes(routes); err != nil {
		return fmt.Errorf("save notification routes: %w", err)
	}
	if err := settings.SetOpsEmail(demoOpsEmail); err != nil {
		return fmt.Errorf("save ops address: %w", err)
	}

	// The lab manager writes every version and asked not to hear about rejections.
	manager := notify.Recipient{ID: userIDs[userManager], Active: true, CanRead: true, CanWrite: true}
	if err := n.SetEmailPreference(manager, notify.EventSOPRejected, false); err != nil {
		return fmt.Errorf("switch off an email for the manager: %w", err)
	}

	formerID, err := authService.RegisterUser(demoFormerUser.name, demoFormerUser.email, demoFormerUser.role, nil)
	if err != nil {
		return fmt.Errorf("create the former user: %w", err)
	}
	if err := authService.SetUserActiveStatus(formerID, false, nil); err != nil {
		return fmt.Errorf("deactivate the former user: %w", err)
	}
	// They keep their bench membership but owe nothing while deactivated.
	if err := groupService.AddMember(groupIDs[demoBenchGroup], formerID, nil); err != nil {
		return fmt.Errorf("add the former user to the bench: %w", err)
	}

	if len(key) == 0 {
		log.Println("SECRET_ENCRYPTION_KEY not set: the demo shows email and integrations unconfigured")
		return nil
	}

	if err := smtpStore.Save(mail.SaveSMTPInput{
		Host: demoSMTPHost, Port: "587", Username: "sopandgo", FromAddress: demoMailFrom, Password: "demo-only",
	}); err != nil {
		return fmt.Errorf("save example SMTP settings: %w", err)
	}
	if err := smtpStore.SetMailTransport(mail.MailTransportSMTP); err != nil {
		return fmt.Errorf("choose SMTP: %w", err)
	}
	if err := smtpStore.SetMailMode(mail.MailModeSMTP); err != nil {
		return fmt.Errorf("switch email on: %w", err)
	}
	if err := settings.SaveSlack(notify.SaveSlackInput{Enabled: true, WebhookURL: demoSlackURL}); err != nil {
		return fmt.Errorf("save example Slack settings: %w", err)
	}
	if _, err := settings.SaveWebhook(notify.SaveWebhookInput{Enabled: true, URL: demoWebhookURL}); err != nil {
		return fmt.Errorf("save example webhook: %w", err)
	}

	// Plan with the same wiring as the API, so the history names the
	// recipients a lab with these settings would have had.
	mailService, err := mail.NewService(mail.NewDatabaseSender(smtpStore), auditLogger)
	if err != nil {
		return fmt.Errorf("mail service: %w", err)
	}
	api.WireNotify(n, authService, groupService, mailService, smtpStore, origin)
	return recordLifecycleHistory(db, n, authService, sopService, origin)
}

// lifecycleStep is one promotion or publication the seeder made.
type lifecycleStep struct {
	versionID, state, actorID string
	at                        time.Time
}

// recordLifecycleHistory writes, for every promotion and publication in the
// seeded data, the deliveries that event would have made, at the time it
// happened. All of them were delivered, except the Slack message about the
// release candidate still waiting for review. A failed delivery is retried
// for hours before it is given up, so it is recorded last: its final attempt
// is newer than every success, and Settings → Integrations shows the error.
func recordLifecycleHistory(db *sql.DB, n *notify.Service, authService *auth.Service, sopService *sop.Service, origin string) error {
	rows, err := db.Query(`
		SELECT sop_version_id, state, actor_user_id, created_at FROM sop_version_states
		WHERE state IN (?, ?) ORDER BY created_at, id
	`, sop.StateRC, sop.StatePublished)
	if err != nil {
		return fmt.Errorf("read the seeded lifecycle: %w", err)
	}
	var steps []lifecycleStep
	published := map[string]bool{}
	for rows.Next() {
		var s lifecycleStep
		var at string
		if err := rows.Scan(&s.versionID, &s.state, &s.actorID, &at); err != nil {
			rows.Close()
			return err
		}
		if s.at, err = time.Parse(time.RFC3339Nano, at); err != nil {
			rows.Close()
			return fmt.Errorf("version state time %q: %w", at, err)
		}
		if s.state == sop.StatePublished {
			published[s.versionID] = true
		}
		steps = append(steps, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	var failures []notify.Plan
	for _, s := range steps {
		eventType := notify.EventSOPPublished
		if s.state == sop.StateRC {
			eventType = notify.EventSOPRC
		}
		ev, err := api.LifecycleEvent(sopService, authService, origin, eventType, s.versionID, s.actorID, "")
		if err != nil {
			return fmt.Errorf("build %s for %s: %w", eventType, s.versionID, err)
		}
		ev.OccurredAt = s.at
		plan, err := n.Plan(ev)
		if err != nil {
			return fmt.Errorf("plan %s for %s: %w", eventType, s.versionID, err)
		}
		waiting := s.state == sop.StateRC && !published[s.versionID]
		sent, failed := plan, plan
		sent.Deliveries, failed.Deliveries = nil, nil
		for _, d := range plan.Deliveries {
			if waiting && d.Channel == notify.ChannelSlack {
				failed.Deliveries = append(failed.Deliveries, d)
			} else {
				sent.Deliveries = append(sent.Deliveries, d)
			}
		}
		if err := n.RecordHistory(sent, notify.StatusSent, s.at, ""); err != nil {
			return fmt.Errorf("record delivered %s: %w", eventType, err)
		}
		if len(failed.Deliveries) > 0 {
			failures = append(failures, failed)
		}
	}
	for _, failed := range failures {
		if err := n.RecordHistory(failed, notify.StatusDead, time.Now(), demoSlackFailure); err != nil {
			return fmt.Errorf("record failed %s: %w", failed.Event.Type, err)
		}
	}
	log.Printf("recorded notification history for %d lifecycle steps", len(steps))
	return nil
}

// demoOrigin is the address links in the seeded notifications point to: the
// instance's ORIGIN, as the API uses it.
func demoOrigin() string {
	if o := strings.TrimSpace(os.Getenv("ORIGIN")); o != "" {
		return strings.TrimRight(o, "/")
	}
	return "http://localhost:8087"
}
