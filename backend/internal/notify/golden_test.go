package notify

import (
	"encoding/json"
	"flag"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Run `go test ./internal/notify -run TestGolden -update` after a deliberate
// change to what a channel receives, then review the diff in testdata/.
var update = flag.Bool("update", false, "rewrite the golden files in testdata/")

// goldenEvent is one published version with text that every channel has to
// escape, so the files also pin down escaping.
func goldenEvent() Event {
	return Event{
		Type:          EventSOPPublished,
		OccurredAt:    time.Date(2026, 12, 5, 14, 3, 11, 0, time.UTC),
		SOPID:         "sop-1",
		SOPTitle:      "Water <Protocol> & *rinse*",
		VersionID:     "ver-3",
		Version:       3,
		ChangeSummary: "Add the rinse step [60 °C]",
		URL:           "https://lab.example.org/sops/sop-1/v/latest",
		ActorID:       "user-7",
		ActorName:     "Ada Approver",
	}
}

func goldenMessage(locale string) Message {
	ev := goldenEvent()
	return Message{
		ID:       "delivery-1",
		Event:    ev,
		Text:     RenderText(ev, locale),
		Locale:   locale,
		Instance: Instance{Origin: "https://lab.example.org", Name: "Example Lab"},
	}
}

func checkGolden(t *testing.T, name string, v any) {
	t.Helper()
	got, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	path := filepath.Join("testdata", name)
	if *update {
		if err := os.MkdirAll("testdata", 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, got, 0o644); err != nil {
			t.Fatal(err)
		}
		return
	}
	want, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("%v (run with -update to create it)", err)
	}
	// A Windows checkout may turn the files' line endings into CRLF.
	if strings.ReplaceAll(string(want), "\r\n", "\n") != string(got) {
		t.Errorf("%s changed. Review and rerun with -update if intended.\n--- want\n%s\n--- got\n%s", name, want, got)
	}
}

// The webhook body is a contract with systems outside SOPandGO
// (docs/dev/api-reference.md → Outgoing webhook).
func TestGolden_WebhookEnvelope(t *testing.T) {
	checkGolden(t, "webhook.sop_published.en.json", WebhookPayload(goldenMessage("en")))
}

func TestGolden_SlackAndGotifyPerLanguage(t *testing.T) {
	for _, locale := range []string{"en", "de", "ja"} {
		m := goldenMessage(locale)
		checkGolden(t, "slack.sop_published."+locale+".json", SlackPayload(m))
		checkGolden(t, "gotify.sop_published."+locale+".json", GotifyPayload(m))
	}
}

func TestGolden_EmailPerLanguage(t *testing.T) {
	for _, locale := range []string{"en", "de", "ja"} {
		checkGolden(t, "email.sop_published."+locale+".json", RenderEmail(goldenEvent(), locale, "Rosa Reader"))
	}
}
