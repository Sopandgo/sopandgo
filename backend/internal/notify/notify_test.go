package notify

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/storage"
)

func testKey() []byte {
	return []byte("01234567890123456789012345678901")
}

func TestSettingsStore_SaveAndResolve(t *testing.T) {
	store, err := storage.OpenInMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()

	ss := NewSettingsStore(store.DB, testKey())
	if err := ss.SaveSlack(SaveSlackInput{
		Enabled:    true,
		WebhookURL: "https://hooks.slack.com/services/T/B/xxx",
	}); err != nil {
		t.Fatal(err)
	}
	if err := ss.SaveGotify(SaveGotifyInput{
		Enabled: true,
		URL:     "http://gotify.local",
		Token:   "tok-1",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := ss.SaveWebhook(SaveWebhookInput{
		Enabled:     true,
		URL:         "https://example.com/hook",
		BearerToken: "secret",
	}); err != nil {
		t.Fatal(err)
	}

	pub, err := ss.GetPublic()
	if err != nil {
		t.Fatal(err)
	}
	if !pub.EncryptionKeySet || !pub.Slack.Enabled || !pub.Slack.SecretConfigured {
		t.Fatalf("slack public: %#v", pub.Slack)
	}
	if pub.Gotify.URL != "http://gotify.local" || !pub.Gotify.Configured {
		t.Fatalf("gotify public: %#v", pub.Gotify)
	}
	if pub.Webhook.URL != "https://example.com/hook" || !pub.Webhook.SecretConfigured {
		t.Fatalf("webhook public: %#v", pub.Webhook)
	}

	snd, enabled, err := ss.sender(ChannelSlack)
	slack, _ := snd.(*SlackWebhook)
	if err != nil || !enabled || slack == nil || !strings.Contains(slack.WebhookURL, "hooks.slack.com") {
		t.Fatalf("slack sender: %v %#v", err, snd)
	}
}

func TestChannels_HTTP(t *testing.T) {
	var slackBody, gotifyBody, hookBody string
	var gotAuth string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		buf := make([]byte, 4096)
		n, _ := r.Body.Read(buf)
		body := string(buf[:n])
		switch {
		case strings.Contains(r.URL.Path, "slack"):
			slackBody = body
		case strings.Contains(r.URL.Path, "message"):
			gotifyBody = body
		default:
			hookBody = body
			gotAuth = r.Header.Get("Authorization")
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	ev := Event{
		Type:       EventSOPPublished,
		URL:        "http://lab/sops/1",
		SOPID:      "sop-1",
		Version:    2,
		OccurredAt: time.Now().UTC(),
	}
	m := Message{ID: "d-1", Event: ev, Text: Text{Title: "Published", Message: "Water Protocol v2"}, Locale: "en"}
	ctx := context.Background()

	if err := (&SlackWebhook{WebhookURL: srv.URL + "/slack", Client: srv.Client()}).Send(ctx, m); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(slackBody, "Published") {
		t.Fatalf("slack body: %s", slackBody)
	}

	if err := (&Gotify{BaseURL: srv.URL, Token: "t", Client: srv.Client()}).Send(ctx, m); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(gotifyBody, "Water Protocol") {
		t.Fatalf("gotify body: %s", gotifyBody)
	}

	if err := (&GenericWebhook{URL: srv.URL + "/hook", Bearer: "abc", Client: srv.Client()}).Send(ctx, m); err != nil {
		t.Fatal(err)
	}
	if gotAuth != "Bearer abc" {
		t.Fatalf("auth: %q", gotAuth)
	}
	var env WebhookEnvelope
	if err := json.Unmarshal([]byte(hookBody), &env); err != nil {
		t.Fatal(err)
	}
	if env.Event != EventSOPPublished || env.SOPID != "sop-1" || env.Version != 2 {
		t.Fatalf("envelope: %#v", env)
	}
}

func TestSlack_UserTextCannotMentionOrFormat(t *testing.T) {
	var got struct {
		Text string `json:"text"`
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		json.NewDecoder(r.Body).Decode(&got)
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	m := Message{
		Event: Event{Type: EventSOPRejected},
		Text:  Text{Title: "Rejected: <!channel> Water & Waste", Message: "Reason: see <https://evil.example|here>"},
	}
	if err := (&SlackWebhook{WebhookURL: srv.URL, Client: srv.Client()}).Send(context.Background(), m); err != nil {
		t.Fatal(err)
	}
	want := "Rejected: &lt;!channel&gt; Water &amp; Waste\nReason: see &lt;https://evil.example|here&gt;"
	if got.Text != want {
		t.Fatalf("slack text:\nwant %q\ngot  %q", want, got.Text)
	}
}

func TestSettingsStore_MalformedURLsAreInvalid(t *testing.T) {
	store, err := storage.OpenInMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()
	ss := NewSettingsStore(store.DB, testKey())

	for name, save := range map[string]func() error{
		"slack over http": func() error {
			return ss.SaveSlack(SaveSlackInput{Enabled: true, WebhookURL: "http://hooks.slack.com/x"})
		},
		"gotify without scheme": func() error {
			return ss.SaveGotify(SaveGotifyInput{Enabled: true, URL: "gotify.local", Token: "tok"})
		},
		"webhook without host": func() error {
			_, err := ss.SaveWebhook(SaveWebhookInput{Enabled: true, URL: "https://"})
			return err
		},
	} {
		err := save()
		if !errors.Is(err, ErrInvalidURL) || !errors.Is(err, errkind.Invalid) {
			t.Errorf("%s: want an invalid URL, got %v", name, err)
		}
	}
}
