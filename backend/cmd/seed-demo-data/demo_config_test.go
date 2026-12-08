package main

import (
	"slices"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/mail"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/secrets"
	"github.com/sopandgo/sopandgo/backend/internal/storage"
)

// demoTestKey is a valid SECRET_ENCRYPTION_KEY (32 bytes, base64).
const demoTestKey = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="

func seedDemoWithKey(t *testing.T, key string) (*storage.Storage, []byte) {
	t.Helper()
	t.Setenv(secrets.KeyEnv, key)
	dataDir := t.TempDir()
	if err := run(settings{DemoMode: "true"}, dataDir, shippedSOPs); err != nil {
		t.Fatalf("demo run: %v", err)
	}
	store, err := storage.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.DB.Close() })
	k, _ := secrets.KeyFromEnv()
	return store, k
}

func countRows(t *testing.T, store *storage.Storage, query string, args ...any) int {
	t.Helper()
	var n int
	if err := store.DB.QueryRow(query, args...).Scan(&n); err != nil {
		t.Fatalf("%s: %v", query, err)
	}
	return n
}

// Without a key the demo still gets routing, an ops address, an opt-out and a
// deactivated user, but no transports and no history.
func TestDemoConfigWithoutKey(t *testing.T) {
	store, key := seedDemoWithKey(t, "")
	ns := notify.NewSettingsStore(store.DB, key)

	routes, err := ns.Routes()
	if err != nil {
		t.Fatal(err)
	}
	if !routes[notify.EventSOPPublished][notify.ChannelSlack] || !routes[notify.EventBackupS3Failed][notify.ChannelWebhook] {
		t.Errorf("example routes not seeded: %+v", routes)
	}
	if ops, _ := ns.OpsEmail(); ops != demoOpsEmail {
		t.Errorf("ops address = %q, want %q", ops, demoOpsEmail)
	}
	optOuts, err := ns.AllOptOuts()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, events := range optOuts {
		found = found || slices.Contains(events, notify.EventSOPRejected)
	}
	if !found {
		t.Errorf("no seeded opt-out: %+v", optOuts)
	}
	if n := countRows(t, store, `SELECT COUNT(*) FROM users WHERE email = ? AND is_active = 0`, demoFormerUser.email); n != 1 {
		t.Errorf("deactivated former user rows = %d, want 1", n)
	}
	if n := countRows(t, store, `SELECT COUNT(*) FROM group_members m JOIN users u ON u.id = m.user_id JOIN groups g ON g.id = m.group_id
		WHERE u.email = ? AND g.name = ?`, demoFormerUser.email, demoBenchGroup); n != 1 {
		t.Errorf("the former user should stay on the bench: %d rows", n)
	}

	pub, err := ns.GetPublic()
	if err != nil {
		t.Fatal(err)
	}
	if pub.Slack.Configured || pub.Webhook.Configured {
		t.Errorf("channels configured without a key: %+v", pub)
	}
	smtp, err := mail.NewSMTPSettingsStore(store.DB, key).GetPublic()
	if err != nil {
		t.Fatal(err)
	}
	if smtp.Configured || smtp.EffectiveMailMode != mail.MailModeManualLinks {
		t.Errorf("email set up without a key: %+v", smtp)
	}
	if n := countRows(t, store, `SELECT COUNT(*) FROM notification_outbox`); n != 0 {
		t.Errorf("history without configured channels: %d rows", n)
	}
}

// With a key the demo also gets email, Slack and a signed webhook, and a
// delivery history that matches the seeded lifecycle.
func TestDemoConfigWithKey(t *testing.T) {
	store, key := seedDemoWithKey(t, demoTestKey)
	ns := notify.NewSettingsStore(store.DB, key)

	smtp, err := mail.NewSMTPSettingsStore(store.DB, key).GetPublic()
	if err != nil {
		t.Fatal(err)
	}
	if !smtp.Configured || smtp.EffectiveMailMode != mail.MailModeSMTP || smtp.Host != demoSMTPHost {
		t.Errorf("example SMTP = %+v", smtp)
	}
	pub, err := ns.GetPublic()
	if err != nil {
		t.Fatal(err)
	}
	if !pub.Slack.Enabled || !pub.Webhook.Enabled || !pub.Webhook.SigningSecretConfigured || pub.Gotify.Configured {
		t.Errorf("example channels = %+v", pub)
	}
	// The admin page shows the error only while the failure is the newest outcome.
	st := pub.Slack.Status
	if st.LastError != demoSlackFailure || st.LastSuccessAt == "" || st.LastFailureAt <= st.LastSuccessAt {
		t.Errorf("Slack status = %+v, want an earlier success and a newer seeded failure", st)
	}
	if pub.Webhook.Status.LastSuccessAt == "" || pub.Webhook.Status.LastError != "" {
		t.Errorf("webhook status = %+v, want delivered", pub.Webhook.Status)
	}

	if n := countRows(t, store, `SELECT COUNT(*) FROM notification_outbox WHERE status NOT IN (?, ?)`, notify.StatusSent, notify.StatusDead); n != 0 {
		t.Errorf("%d history rows the worker would send", n)
	}
	// One failure: Slack, about the release candidate still waiting.
	if n := countRows(t, store, `SELECT COUNT(*) FROM notification_outbox WHERE status = ? AND channel = ? AND event_type = ?`,
		notify.StatusDead, notify.ChannelSlack, notify.EventSOPRC); n != 1 {
		t.Errorf("failed Slack deliveries = %d, want 1", n)
	}
	if n := countRows(t, store, `SELECT COUNT(*) FROM notification_outbox WHERE status = ?`, notify.StatusDead); n != 1 {
		t.Errorf("failed deliveries = %d, want only the Slack one", n)
	}
	// Every publication reached readers by email, and every one is in the log.
	published := countRows(t, store, `SELECT COUNT(*) FROM sop_version_states WHERE state = 'published'`)
	if n := countRows(t, store, `SELECT COUNT(DISTINCT event_id) FROM notification_outbox WHERE event_type = ? AND channel = ?`,
		notify.EventSOPPublished, notify.ChannelEmail); n != published {
		t.Errorf("publish emails cover %d events, want %d", n, published)
	}
	// Nobody is emailed about their own action: the approver published everything.
	if n := countRows(t, store, `
		SELECT COUNT(*) FROM notification_outbox o JOIN users u ON u.id = o.recipient
		WHERE o.event_type = ? AND u.email = 'qa@demo.local'`, notify.EventSOPPublished); n != 0 {
		t.Errorf("the approver got %d emails about their own publications", n)
	}
}

// A lab's SEED_DEMO_DATA trial gets none of this: its admin sets it up.
func TestDemoConfigOnlyInDemoMode(t *testing.T) {
	t.Setenv(secrets.KeyEnv, demoTestKey)
	dataDir := t.TempDir()
	if err := run(settings{SeedDemoData: "true"}, dataDir, shippedSOPs); err != nil {
		t.Fatal(err)
	}
	store, err := storage.Open(dataDir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()
	if n := countRows(t, store, `SELECT COUNT(*) FROM notification_outbox`); n != 0 {
		t.Errorf("normal seed recorded %d deliveries", n)
	}
	if n := countRows(t, store, `SELECT COUNT(*) FROM users WHERE email = ?`, demoFormerUser.email); n != 0 {
		t.Error("normal seed created the former user")
	}
	if ops, err := notify.NewSettingsStore(store.DB, nil).OpsEmail(); err != nil || ops != "" {
		t.Errorf("normal seed set the ops address %q (%v)", ops, err)
	}
}
