package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/mail"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

// closedAddr returns a loopback address nothing listens on, so a request to it
// fails with a network error (which in Go carries the full request URL).
func closedAddr(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	addr := ln.Addr().String()
	ln.Close()
	return addr
}

type adminClient struct {
	t     *testing.T
	env   *testenv.Env
	token string
	ip    int
}

func newAdminClient(t *testing.T, env *testenv.Env) *adminClient {
	t.Helper()
	adminID := "notify-delivery-admin"
	env.SeedTestUser(t, adminID, "notify-admin@api.local", auth.RoleAdmin)
	token, _ := auth.GenerateAccessToken(adminID, auth.RoleAdmin)
	return &adminClient{t: t, env: env, token: token}
}

func (c *adminClient) do(method, path string, body any) *httptest.ResponseRecorder {
	c.t.Helper()
	var reqBody io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		reqBody = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, reqBody)
	c.ip++
	req.RemoteAddr = fmt.Sprintf("203.0.113.%d:1234", c.ip%200+1)
	req.Header.Set("Authorization", "Bearer "+c.token)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	c.env.API.ServeHTTP(rec, req)
	return rec
}

func (c *adminClient) auditLog() string {
	c.t.Helper()
	rec := c.do(http.MethodGet, "/api/admin/audit-logs?limit=500", nil)
	if rec.Code != http.StatusOK {
		c.t.Fatalf("audit logs: %d %s", rec.Code, rec.Body.String())
	}
	return rec.Body.String()
}

func TestNotify_FailedDeliveryNeverExposesChannelSecrets(t *testing.T) {
	const gotifyToken = "gotify-app-token-do-not-leak"
	const slackSecret = "slackPathSecretDoNotLeak"

	env := testenv.New(t)
	admin := newAdminClient(t, env)
	addr := closedAddr(t)

	if rec := admin.do(http.MethodPut, "/api/admin/settings/integrations/gotify", map[string]any{
		"enabled": true,
		"url":     "http://" + addr,
		"token":   gotifyToken,
	}); rec.Code != http.StatusNoContent {
		t.Fatalf("save gotify: %d %s", rec.Code, rec.Body.String())
	}
	if rec := admin.do(http.MethodPut, "/api/admin/settings/integrations/slack", map[string]any{
		"enabled":     true,
		"webhook_url": "https://" + addr + "/services/T0/B0/" + slackSecret,
	}); rec.Code != http.StatusNoContent {
		t.Fatalf("save slack: %d %s", rec.Code, rec.Body.String())
	}

	for _, channel := range []string{notify.ChannelGotify, notify.ChannelSlack} {
		rec := admin.do(http.MethodPost, "/api/admin/settings/integrations/"+channel+"/test", nil)
		if rec.Code != http.StatusBadGateway {
			t.Fatalf("%s test ping: want 502, got %d %s", channel, rec.Code, rec.Body.String())
		}
		for _, secret := range []string{gotifyToken, slackSecret} {
			if strings.Contains(rec.Body.String(), secret) {
				t.Errorf("%s test ping response exposes a secret: %s", channel, rec.Body.String())
			}
		}
		if !strings.Contains(rec.Body.String(), addr) {
			t.Errorf("%s test ping response should still name the host, got %s", channel, rec.Body.String())
		}
	}

	log := admin.auditLog()
	if !strings.Contains(log, "notification_failed") {
		t.Fatalf("expected notification_failed audit entries, got %s", log)
	}
	for _, secret := range []string{gotifyToken, slackSecret} {
		if strings.Contains(log, secret) {
			t.Errorf("audit log exposes secret %q", secret)
		}
	}
}

func TestNotify_GotifyTokenTravelsInAHeader(t *testing.T) {
	const gotifyToken = "gotify-header-token"

	var mu sync.Mutex
	var gotKey, gotQuery string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		gotKey = r.Header.Get("X-Gotify-Key")
		gotQuery = r.URL.RawQuery
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	env := testenv.New(t)
	admin := newAdminClient(t, env)
	if rec := admin.do(http.MethodPut, "/api/admin/settings/integrations/gotify", map[string]any{
		"enabled": true,
		"url":     srv.URL,
		"token":   gotifyToken,
	}); rec.Code != http.StatusNoContent {
		t.Fatalf("save gotify: %d %s", rec.Code, rec.Body.String())
	}
	if rec := admin.do(http.MethodPost, "/api/admin/settings/integrations/gotify/test", nil); rec.Code != http.StatusOK {
		t.Fatalf("gotify test ping: %d %s", rec.Code, rec.Body.String())
	}

	mu.Lock()
	defer mu.Unlock()
	if gotKey != gotifyToken {
		t.Errorf("X-Gotify-Key: want %q, got %q", gotifyToken, gotKey)
	}
	if strings.Contains(gotQuery, gotifyToken) {
		t.Errorf("token must not be in the query string, got %q", gotQuery)
	}
}

func TestNotify_PublishNoticeAuditIsKeyedByUserNotAddress(t *testing.T) {
	env := testenv.New(t)
	admin := newAdminClient(t, env)
	if err := env.SMTPSettings.SetMailMode(mail.MailModeSMTP); err != nil {
		t.Fatal(err)
	}

	editorID, approverID, readerID := "pn-editor", "pn-approver", "pn-reader"
	env.SeedTestUser(t, editorID, "editor@pn.local", auth.RoleEditor)
	env.SeedTestUser(t, approverID, "approver@pn.local", auth.RoleApprover)
	env.SeedTestUser(t, readerID, "reader@pn.local", auth.RoleViewer)

	sopID, err := env.SOPService.RegisterSOP("Audit Key SOP", &editorID)
	if err != nil {
		t.Fatal(err)
	}
	editor := &adminClient{t: t, env: env}
	editor.token, _ = auth.GenerateAccessToken(editorID, auth.RoleEditor)
	approver := &adminClient{t: t, env: env, ip: 100}
	approver.token, _ = auth.GenerateAccessToken(approverID, auth.RoleApprover)

	rec := editor.do(http.MethodPost, "/api/sops/"+sopID, map[string]string{"content": "# A\n", "change_summary": "first"})
	if rec.Code != http.StatusCreated {
		t.Fatalf("draft: %d %s", rec.Code, rec.Body.String())
	}
	var created struct {
		ID string `json:"id"`
	}
	json.Unmarshal(rec.Body.Bytes(), &created)
	if rec := editor.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/promote", sopID, created.ID), nil); rec.Code != http.StatusOK {
		t.Fatalf("promote: %d %s", rec.Code, rec.Body.String())
	}
	if rec := approver.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/approve", sopID, created.ID), nil); rec.Code != http.StatusOK {
		t.Fatalf("approve: %d %s", rec.Code, rec.Body.String())
	}

	if _, err := env.Notify.DeliverDue(env.Ctx); err != nil {
		t.Fatal(err)
	}
	rec = admin.do(http.MethodGet, "/api/admin/audit-logs?type=notification_sent&limit=100", nil)
	if strings.Contains(rec.Body.String(), "reader@pn.local") {
		t.Errorf("the audit log holds the reader's address: %s", rec.Body.String())
	}
	var out struct {
		Events []struct {
			Payload string `json:"payload"`
		} `json:"events"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	var found bool
	for _, ev := range out.Events {
		var p map[string]any
		json.Unmarshal([]byte(ev.Payload), &p)
		if p["channel"] == "email" && p["event"] == "sop_published" && p["recipient"] == readerID {
			found = true
		}
	}
	if !found {
		t.Fatalf("no publish notice audit entry keyed by the reader's user ID: %s", rec.Body.String())
	}
}

func TestNotify_RedirectToAnotherHostNeverCarriesTheGotifyToken(t *testing.T) {
	const gotifyToken = "gotify-redirect-token"

	var mu sync.Mutex
	var otherHostGotKey string
	var otherHostHit bool
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		otherHostHit = true
		otherHostGotKey = r.Header.Get("X-Gotify-Key")
		mu.Unlock()
		w.WriteHeader(http.StatusOK)
	}))
	defer other.Close()
	gotify := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, other.URL+"/message", http.StatusPermanentRedirect)
	}))
	defer gotify.Close()

	env := testenv.New(t)
	admin := newAdminClient(t, env)
	if rec := admin.do(http.MethodPut, "/api/admin/settings/integrations/gotify", map[string]any{
		"enabled": true, "url": gotify.URL, "token": gotifyToken,
	}); rec.Code != http.StatusNoContent {
		t.Fatalf("save gotify: %d %s", rec.Code, rec.Body.String())
	}
	rec := admin.do(http.MethodPost, "/api/admin/settings/integrations/gotify/test", nil)
	if rec.Code != http.StatusBadGateway {
		t.Errorf("a redirect to another host should fail the ping, got %d %s", rec.Code, rec.Body.String())
	}
	mu.Lock()
	defer mu.Unlock()
	if otherHostHit || otherHostGotKey != "" {
		t.Fatalf("request followed the redirect to another host (key %q)", otherHostGotKey)
	}
}

func TestNotify_EchoedSecretsAreRedactedInEveryEncoding(t *testing.T) {
	const pathSecret = "whPathSecret123"
	echo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Echo the URL the way receivers do: whole, with JSON's optional "\/"
		// escaping (PHP, Slack), and as a bare path.
		full := "http://" + r.Host + r.URL.RequestURI()
		w.WriteHeader(http.StatusBadRequest)
		fmt.Fprintf(w, `{"url":"%s","escaped":"%s","path":"%s"}`,
			full, strings.ReplaceAll(full, "/", `\/`), r.URL.Path)
	}))
	defer echo.Close()

	env := testenv.New(t)
	admin := newAdminClient(t, env)
	if rec := admin.do(http.MethodPut, "/api/admin/settings/integrations/webhook", map[string]any{
		"enabled": true, "url": echo.URL + "/hooks/" + pathSecret + "?k=" + pathSecret, "allow_private_network": true,
	}); rec.Code != http.StatusOK && rec.Code != http.StatusNoContent {
		t.Fatalf("save webhook: %d %s", rec.Code, rec.Body.String())
	}
	rec := admin.do(http.MethodPost, "/api/admin/settings/integrations/webhook/test", nil)
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("webhook ping: want 502, got %d %s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), pathSecret) {
		t.Errorf("ping response exposes the webhook URL secret: %s", rec.Body.String())
	}
	if strings.Contains(admin.auditLog(), pathSecret) {
		t.Errorf("audit log exposes the webhook URL secret")
	}
}

func TestNotify_ShortSecretIsRedactedOnlyAsAWholeWord(t *testing.T) {
	echo := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusUnauthorized)
		fmt.Fprint(w, "about the abstract: token ab rejected")
	}))
	defer echo.Close()

	env := testenv.New(t)
	admin := newAdminClient(t, env)
	if rec := admin.do(http.MethodPut, "/api/admin/settings/integrations/webhook", map[string]any{
		"enabled": true, "url": echo.URL, "bearer_token": "ab", "allow_private_network": true,
	}); rec.Code != http.StatusOK && rec.Code != http.StatusNoContent {
		t.Fatalf("save webhook: %d %s", rec.Code, rec.Body.String())
	}
	rec := admin.do(http.MethodPost, "/api/admin/settings/integrations/webhook/test", nil)
	if !strings.Contains(rec.Body.String(), "about the abstract: token [redacted] rejected") {
		t.Fatalf("want the bearer redacted and the rest of the error intact, got %s", rec.Body.String())
	}
}

func TestMail_EveryEmailAuditEntryIsKeyedByTheUser(t *testing.T) {
	env := testenv.New(t)
	admin := newAdminClient(t, env)
	if err := env.SMTPSettings.SetMailMode(mail.MailModeSMTP); err != nil {
		t.Fatal(err)
	}

	userIDs := map[string]bool{}
	for i, fail := range []bool{false, true} {
		env.MockMailSender.SetFail(fail)
		rec := admin.do(http.MethodPost, "/api/admin/users/register", map[string]any{
			"display_name": fmt.Sprintf("Invitee %d", i),
			"email":        fmt.Sprintf("invitee%d@keyed.local", i),
			"role":         auth.RoleViewer,
		})
		if rec.Code != http.StatusCreated {
			t.Fatalf("register: %d %s", rec.Code, rec.Body.String())
		}
		var out struct {
			ID string `json:"id"`
		}
		json.Unmarshal(rec.Body.Bytes(), &out)
		userIDs[out.ID] = true

		if rec := admin.do(http.MethodPost, "/api/admin/users/"+out.ID+"/reset-password", nil); rec.Code != http.StatusOK {
			t.Fatalf("reset: %d %s", rec.Code, rec.Body.String())
		}
	}
	env.MockMailSender.SetFail(false)

	var checked int
	for _, eventType := range []string{"email_sent", "email_failed"} {
		rec := admin.do(http.MethodGet, "/api/admin/audit-logs?limit=100&type="+eventType, nil)
		var out struct {
			Events []struct {
				EntityID   string `json:"entity_id"`
				EntityType string `json:"entity_type"`
				Payload    string `json:"payload"`
			} `json:"events"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		for _, ev := range out.Events {
			checked++
			if ev.EntityType != "user" || !userIDs[ev.EntityID] {
				t.Errorf("%s keyed by %s %q, want user in %v (payload %s)", eventType, ev.EntityType, ev.EntityID, userIDs, ev.Payload)
			}
		}
	}
	if checked != 4 {
		t.Fatalf("want 4 email audit entries (invite and reset, sent and failed), got %d", checked)
	}
}
