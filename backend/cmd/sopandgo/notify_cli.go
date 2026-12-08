package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"text/tabwriter"

	"github.com/sopandgo/sopandgo/backend/internal/api"
	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/group"
	"github.com/sopandgo/sopandgo/backend/internal/i18n"
	"github.com/sopandgo/sopandgo/backend/internal/mail"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/secrets"
	"github.com/sopandgo/sopandgo/backend/internal/sop"
	"github.com/sopandgo/sopandgo/backend/internal/storage"
)

func cliOrigin() string {
	if o := os.Getenv("ORIGIN"); o != "" {
		return o
	}
	return "http://localhost:8087"
}

// cliNotifier builds the notification service the way the server does, for
// commands that run beside it on the same database.
func cliNotifier(store *storage.Storage, auditLogger *audit.Logger, authService *auth.Service, encKey []byte) *notify.Service {
	smtpStore := mail.NewSMTPSettingsStore(store.DB, encKey)
	n := notify.NewService(notify.NewSettingsStore(store.DB, encKey), auditLogger)
	mailService, err := mail.NewService(mail.NewDatabaseSender(smtpStore), auditLogger)
	if err != nil {
		mailService = nil
	}
	api.WireNotify(n, authService, group.NewService(store.DB, auditLogger), mailService, smtpStore, cliOrigin())
	return n
}

// notifyCommand runs "sopandgo notify plan": it prints who an event would
// reach and why, without sending anything.
func notifyCommand(args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 || args[0] != "plan" {
		fmt.Fprintln(stderr, "usage: sopandgo notify plan --event <type> [--version <id>] [--json]")
		return 2
	}
	fs := flag.NewFlagSet("notify plan", flag.ContinueOnError)
	fs.SetOutput(stderr)
	eventType := fs.String("event", "", "event type, one of: "+fmt.Sprint(notify.KnownEvents))
	versionID := fs.String("version", "", "SOP version ID (required for sop_rc, sop_published, sop_rejected)")
	asJSON := fs.Bool("json", false, "print the full preview, rendered messages included, as JSON")
	if err := fs.Parse(args[1:]); err != nil {
		return 2
	}
	dataDir := os.Getenv("DATA_DIR")
	if dataDir == "" {
		dataDir = "./data"
	}
	if _, err := os.Stat(filepath.Join(dataDir, "app.db")); err != nil {
		fmt.Fprintf(stderr, "no database at %s: %v\n", filepath.Join(dataDir, "app.db"), err)
		return 1
	}
	store, err := storage.Open(dataDir)
	if err != nil {
		fmt.Fprintf(stderr, "open database: %v\n", err)
		return 1
	}
	defer store.DB.Close()
	auditLogger, err := audit.New(store.DB)
	if err != nil {
		fmt.Fprintf(stderr, "audit: %v\n", err)
		return 1
	}
	encKey, _ := secrets.KeyFromEnv()
	authService := auth.NewService(store.DB, auditLogger, dataDir, encKey)
	sopService := sop.NewService(store.DB, auditLogger, dataDir, "cli", false, nil)
	n := cliNotifier(store, auditLogger, authService, encKey)

	ev, err := api.PreviewEvent(sopService, authService, cliOrigin(), i18n.ReadDefaultLocale(store.DB), *eventType, *versionID)
	if err != nil {
		fmt.Fprintf(stderr, "%v\n", err)
		return 2
	}
	preview, err := n.Preview(ev)
	if err != nil {
		fmt.Fprintf(stderr, "%v\n", err)
		return 1
	}
	if *asJSON {
		enc := json.NewEncoder(stdout)
		enc.SetIndent("", "  ")
		enc.Encode(preview)
		return 0
	}
	printPlan(stdout, preview.Plan)
	return 0
}

func printPlan(w io.Writer, p notify.Plan) {
	tw := tabwriter.NewWriter(w, 0, 4, 2, ' ', 0)
	fmt.Fprintf(tw, "Event %s: %d deliveries, %d skipped\n\n", p.Event.Type, len(p.Deliveries), len(p.Skips))
	fmt.Fprintln(tw, "SENDS\tCHANNEL\tRECIPIENT\tLANGUAGE\tWHY")
	for _, d := range p.Deliveries {
		fmt.Fprintf(tw, "yes\t%s\t%s\t%s\t%s\n", d.Channel, recipientLabel(d.RecipientName, d.Recipient), d.Locale, d.Reason)
	}
	for _, s := range p.Skips {
		fmt.Fprintf(tw, "no\t%s\t%s\t\t%s\n", s.Channel, recipientLabel(s.RecipientName, s.Recipient), s.Reason)
	}
	tw.Flush()
}

func recipientLabel(name, id string) string {
	switch {
	case id == "":
		return "-"
	case name == "":
		return id
	default:
		return name + " (" + id + ")"
	}
}
