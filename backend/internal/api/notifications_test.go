package api_test

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/mail"
	"github.com/sopandgo/sopandgo/backend/internal/notify"
	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

// lab is a small instance: an admin, an editor (author), two approvers and
// two readers, one of them German, with email switched on.
type lab struct {
	t                                  *testing.T
	env                                *testenv.Env
	admin, editor, approver, approver2 *adminClient
	sent                               *mailLog
}

type sentMail struct{ To, Subject, Body string }

// mailLog records every email the instance sends.
type mailLog struct {
	mu   sync.Mutex
	list []sentMail
}

func (l *mailLog) all() []sentMail {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]sentMail(nil), l.list...)
}

func (l *mailLog) to(addr string) []sentMail {
	var out []sentMail
	for _, m := range l.all() {
		if m.To == addr {
			out = append(out, m)
		}
	}
	return out
}

func (l *mailLog) reset() {
	l.mu.Lock()
	l.list = nil
	l.mu.Unlock()
}

func client(t *testing.T, env *testenv.Env, id, email, role string, ip int) *adminClient {
	t.Helper()
	env.SeedTestUser(t, id, email, role)
	token, _ := auth.GenerateAccessToken(id, role)
	return &adminClient{t: t, env: env, token: token, ip: ip}
}

func newLab(t *testing.T, opts ...testenv.Option) *lab {
	t.Helper()
	env := testenv.New(t, opts...)
	l := &lab{t: t, env: env, sent: &mailLog{}}
	l.admin = client(t, env, "lab-admin", "admin@lab.local", auth.RoleAdmin, 0)
	l.editor = client(t, env, "lab-editor", "editor@lab.local", auth.RoleEditor, 40)
	l.approver = client(t, env, "lab-approver", "approver@lab.local", auth.RoleApprover, 80)
	l.approver2 = client(t, env, "lab-approver2", "approver2@lab.local", auth.RoleApprover, 120)
	env.SeedTestUser(t, "lab-reader", "reader@lab.local", auth.RoleViewer)
	env.SeedTestUser(t, "lab-leser", "leser@lab.local", auth.RoleViewer)
	if err := env.AuthService.SetUserLocale("lab-leser", "de"); err != nil {
		t.Fatal(err)
	}
	if err := env.SMTPSettings.SetMailMode(mail.MailModeSMTP); err != nil {
		t.Fatal(err)
	}
	env.MockMailSender.SendFunc = func(to []string, subject, body string) error {
		l.sent.mu.Lock()
		defer l.sent.mu.Unlock()
		for _, addr := range to {
			l.sent.list = append(l.sent.list, sentMail{addr, subject, body})
		}
		return nil
	}
	return l
}

func (l *lab) deliver() {
	l.t.Helper()
	if _, err := l.env.Notify.DeliverDue(l.env.Ctx); err != nil {
		l.t.Fatalf("DeliverDue: %v", err)
	}
}

// draft creates an SOP with one draft by the editor and returns its IDs.
func (l *lab) draft(title string) (sopID, versionID string) {
	l.t.Helper()
	editorID := "lab-editor"
	sopID, err := l.env.SOPService.RegisterSOP(title, &editorID)
	if err != nil {
		l.t.Fatal(err)
	}
	rec := l.editor.do(http.MethodPost, "/api/sops/"+sopID, map[string]string{"content": "# " + title + "\n", "change_summary": "Add the rinse step"})
	if rec.Code != http.StatusCreated {
		l.t.Fatalf("draft: %d %s", rec.Code, rec.Body.String())
	}
	var created struct {
		ID string `json:"id"`
	}
	json.Unmarshal(rec.Body.Bytes(), &created)
	return sopID, created.ID
}

func (l *lab) promote(sopID, versionID string) {
	l.t.Helper()
	if rec := l.editor.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/promote", sopID, versionID), nil); rec.Code != http.StatusOK {
		l.t.Fatalf("promote: %d %s", rec.Code, rec.Body.String())
	}
}

func (l *lab) approve(sopID, versionID string) {
	l.t.Helper()
	if rec := l.approver.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/approve", sopID, versionID), nil); rec.Code != http.StatusOK {
		l.t.Fatalf("approve: %d %s", rec.Code, rec.Body.String())
	}
}

func (l *lab) reject(sopID, versionID, reason string) {
	l.t.Helper()
	if rec := l.approver.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/reject", sopID, versionID), map[string]string{"reason": reason}); rec.Code != http.StatusOK {
		l.t.Fatalf("reject: %d %s", rec.Code, rec.Body.String())
	}
}

func notifyEvent(eventType, detail string) notify.Event {
	return notify.Event{Type: eventType, Detail: detail}
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %d %s: %v", rec.Code, rec.Body.String(), err)
	}
	return v
}

func TestNotifications_ReleaseCandidateIsEmailedToApprovers(t *testing.T) {
	l := newLab(t)
	sopID, v := l.draft("Water Protocol")
	l.promote(sopID, v)
	if n := len(l.sent.all()); n != 0 {
		t.Fatalf("promoting must not wait for email, %d sent", n)
	}
	l.deliver()

	for _, addr := range []string{"approver@lab.local", "approver2@lab.local", "admin@lab.local"} {
		got := l.sent.to(addr)
		if len(got) != 1 || !strings.Contains(got[0].Subject, "Ready for review: Water Protocol") {
			t.Errorf("%s: want one review request, got %+v", addr, got)
			continue
		}
		if !strings.Contains(got[0].Body, "/sops/"+sopID+"/v/"+v+"?view=changes") {
			t.Errorf("%s: review link should open the Changes tab: %s", addr, got[0].Body)
		}
	}
	for _, addr := range []string{"editor@lab.local", "reader@lab.local"} {
		if got := l.sent.to(addr); len(got) != 0 {
			t.Errorf("%s should get no review request, got %+v", addr, got)
		}
	}
}

func TestNotifications_RejectionIsEmailedToTheAuthorWithTheReason(t *testing.T) {
	l := newLab(t)
	sopID, v := l.draft("Water Protocol")
	l.promote(sopID, v)
	l.deliver()
	l.sent.reset()

	l.reject(sopID, v, "The rinse step needs a temperature.")
	l.deliver()

	got := l.sent.to("editor@lab.local")
	if len(got) != 1 || !strings.Contains(got[0].Subject, "Rejected: Water Protocol") ||
		!strings.Contains(got[0].Body, "The rinse step needs a temperature.") {
		t.Fatalf("author: want one rejection with the reason, got %+v", got)
	}
	if n := len(l.sent.all()); n != 1 {
		t.Errorf("only the author is told about a rejection, %d mails sent: %+v", n, l.sent.all())
	}
}

func TestNotifications_PublishIsEmailedToReadersInTheirLanguageButNotTheActor(t *testing.T) {
	l := newLab(t)
	sopID, v := l.draft("Water Protocol")
	l.promote(sopID, v)
	l.deliver()
	l.sent.reset()

	l.approve(sopID, v)
	if n := len(l.sent.all()); n != 0 {
		t.Fatalf("approving must not wait for email, %d sent", n)
	}
	l.deliver()

	if got := l.sent.to("reader@lab.local"); len(got) != 1 || !strings.HasPrefix(got[0].Subject, "Published: Water Protocol") {
		t.Errorf("reader: %+v", got)
	}
	if got := l.sent.to("leser@lab.local"); len(got) != 1 || !strings.HasPrefix(got[0].Subject, "Veröffentlicht: Water Protocol") ||
		!strings.Contains(got[0].Body, "Add the rinse step") {
		t.Errorf("German reader should get German chrome around the stored title and summary: %+v", got)
	}
	if got := l.sent.to("approver@lab.local"); len(got) != 0 {
		t.Errorf("the approver who published should not be emailed: %+v", got)
	}
}

func TestNotifications_ReadersCannotOptOutButApproversCan(t *testing.T) {
	l := newLab(t)
	reader := client(t, l.env, "lab-reader2", "reader2@lab.local", auth.RoleViewer, 160)

	prefs := decode[struct {
		Preferences []struct {
			Event           string `json:"event"`
			Mandatory       bool   `json:"mandatory"`
			MandatoryReason string `json:"mandatory_reason"`
			Enabled         bool   `json:"enabled"`
		} `json:"preferences"`
	}](t, reader.do(http.MethodGet, "/api/auth/me/notification-preferences", nil))
	if len(prefs.Preferences) != 1 || prefs.Preferences[0].Event != "sop_published" || !prefs.Preferences[0].Mandatory ||
		prefs.Preferences[0].MandatoryReason != "version_in_force" {
		t.Fatalf("a reader only receives the mandatory publish notice: %+v", prefs)
	}
	if rec := reader.do(http.MethodPut, "/api/auth/me/notification-preferences", map[string]any{"event": "sop_published", "enabled": false}); rec.Code != http.StatusBadRequest {
		t.Fatalf("opting out of a mandatory email: want 400, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := reader.do(http.MethodPut, "/api/auth/me/notification-preferences", map[string]any{"event": "sop_rc", "enabled": false}); rec.Code != http.StatusBadRequest {
		t.Fatalf("a preference for an email the user never gets: want 400, got %d", rec.Code)
	}

	if rec := l.approver2.do(http.MethodPut, "/api/auth/me/notification-preferences", map[string]any{"event": "sop_rc", "enabled": false}); rec.Code != http.StatusNoContent {
		t.Fatalf("approver opt-out: %d %s", rec.Code, rec.Body.String())
	}
	optOuts := decode[map[string][]string](t, l.admin.do(http.MethodGet, "/api/admin/notifications/opt-outs", nil))
	if len(optOuts["lab-approver2"]) != 1 || optOuts["lab-approver2"][0] != "sop_rc" {
		t.Errorf("admins see the opt-out: %+v", optOuts)
	}

	sopID, v := l.draft("Opt-out SOP")
	l.promote(sopID, v)
	l.deliver()
	if got := l.sent.to("approver2@lab.local"); len(got) != 0 {
		t.Errorf("opted-out approver was emailed: %+v", got)
	}
	if got := l.sent.to("approver@lab.local"); len(got) != 1 {
		t.Errorf("other approver should still be emailed: %+v", got)
	}
}

type previewResponse struct {
	Deliveries []struct {
		Channel, RecipientKind, Recipient, Locale, Reason string
	} `json:"deliveries"`
	Skips []struct {
		Channel, Recipient, Reason string
	} `json:"skips"`
	Renders []struct {
		Channel string          `json:"channel"`
		Locale  string          `json:"locale"`
		Email   *mailRender     `json:"email"`
		Payload json.RawMessage `json:"payload"`
	} `json:"renders"`
}

type mailRender struct{ Subject, Body string }

func (p previewResponse) reasonFor(channel, recipient string) string {
	for _, d := range p.Deliveries {
		if d.Channel == channel && d.Recipient == recipient {
			return "sends:" + d.Reason
		}
	}
	for _, s := range p.Skips {
		if s.Channel == channel && s.Recipient == recipient {
			return "skips:" + s.Reason
		}
	}
	return "absent"
}

func TestNotifications_PreviewExplainsEveryDeliveryAndSkipWithoutSending(t *testing.T) {
	l := newLab(t)
	if err := l.env.AuthService.SetUserActiveStatus("lab-reader", false, nil); err != nil {
		t.Fatal(err)
	}
	if rec := l.approver2.do(http.MethodPut, "/api/auth/me/notification-preferences", map[string]any{"event": "sop_rc", "enabled": false}); rec.Code != http.StatusNoContent {
		t.Fatal(rec.Body.String())
	}
	_, v := l.draft("Preview SOP")

	rec := l.admin.do(http.MethodPost, "/api/admin/notifications/preview", map[string]string{"event": "sop_rc", "version_id": v})
	if rec.Code != http.StatusOK {
		t.Fatalf("preview: %d %s", rec.Code, rec.Body.String())
	}
	p := decode[previewResponse](t, rec)
	for recipient, want := range map[string]string{
		"lab-approver":  "sends:approver",
		"lab-admin":     "sends:approver",
		"lab-approver2": "skips:opted_out",
	} {
		if got := p.reasonFor("email", recipient); got != want {
			t.Errorf("email to %s: want %s, got %s", recipient, want, got)
		}
	}
	for _, ch := range []string{"slack", "gotify", "webhook"} {
		if got := p.reasonFor(ch, ""); got != "skips:not_configured" {
			t.Errorf("%s: want skips:not_configured, got %s", ch, got)
		}
	}
	if len(p.Renders) != 1 || p.Renders[0].Email == nil || !strings.Contains(p.Renders[0].Email.Subject, "Ready for review: Preview SOP") {
		t.Errorf("want one rendered English email, got %+v", p.Renders)
	}
	if n := len(l.sent.all()); n != 0 {
		t.Fatalf("a preview sent %d emails", n)
	}

	pub := decode[previewResponse](t, l.admin.do(http.MethodPost, "/api/admin/notifications/preview", map[string]string{"event": "sop_published", "version_id": v}))
	if got := pub.reasonFor("email", "lab-reader"); got != "skips:inactive" {
		t.Errorf("deactivated reader: want skips:inactive, got %s", got)
	}
	var languages []string
	for _, r := range pub.Renders {
		languages = append(languages, r.Locale)
	}
	sort.Strings(languages)
	if strings.Join(languages, ",") != "de,en" {
		t.Errorf("the publish preview renders each recipient language once, got %v", languages)
	}

	if rec := l.admin.do(http.MethodPost, "/api/admin/notifications/preview", map[string]string{"event": "sop_rc"}); rec.Code != http.StatusBadRequest {
		t.Errorf("lifecycle preview without a version: want 400, got %d", rec.Code)
	}
	if rec := l.admin.do(http.MethodPost, "/api/admin/notifications/preview", map[string]string{"event": "sop_rc", "version_id": "nope"}); rec.Code != http.StatusNotFound {
		t.Errorf("unknown version: want 404, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := l.editor.do(http.MethodPost, "/api/admin/notifications/preview", map[string]string{"event": "backup_s3_failed"}); rec.Code != http.StatusForbidden {
		t.Errorf("non-admin preview: want 403, got %d", rec.Code)
	}
}

func TestNotifications_SendPreviewToMeOnly(t *testing.T) {
	l := newLab(t)
	rec := l.admin.do(http.MethodPost, "/api/admin/notifications/preview/send", map[string]string{"event": "backup_s3_failed", "channel": "email"})
	if rec.Code != http.StatusOK {
		t.Fatalf("send to me: %d %s", rec.Code, rec.Body.String())
	}
	all := l.sent.all()
	if len(all) != 1 || all[0].To != "admin@lab.local" || !strings.Contains(all[0].Subject, "S3 backup failed") {
		t.Fatalf("want exactly one alert to the admin, got %+v", all)
	}
}

func TestNotifications_RoutingTableAndOpsAddress(t *testing.T) {
	l := newLab(t)
	m := decode[struct {
		Channels map[string]struct {
			Available bool   `json:"available"`
			Reason    string `json:"reason"`
		} `json:"channels"`
		Events []struct {
			Type           string          `json:"type"`
			Group          string          `json:"group"`
			Severity       string          `json:"severity"`
			Audience       string          `json:"audience"`
			EmailMandatory bool            `json:"email_mandatory"`
			AudienceCount  int             `json:"audience_count"`
			Routes         map[string]bool `json:"routes"`
		} `json:"events"`
	}](t, l.admin.do(http.MethodGet, "/api/admin/notifications", nil))
	if !m.Channels["email"].Available || m.Channels["slack"].Reason != "not_configured" {
		t.Errorf("channels: %+v", m.Channels)
	}
	rows := map[string]int{}
	for i, e := range m.Events {
		rows[e.Type] = i
	}
	pub := m.Events[rows["sop_published"]]
	// Readers: everyone with reader rights, admin and approvers included.
	if pub.Audience != "readers" || !pub.EmailMandatory || pub.AudienceCount != 6 || !pub.Routes["email"] {
		t.Errorf("sop_published row: %+v", pub)
	}
	if bg := m.Events[rows["break_glass_used"]]; bg.Severity != "critical" || bg.Audience != "admins" || bg.AudienceCount != 1 {
		t.Errorf("break_glass_used row: %+v", bg)
	}

	if rec := l.admin.do(http.MethodPut, "/api/admin/notifications", map[string]any{"ops_email": "not an address"}); rec.Code != http.StatusBadRequest {
		t.Errorf("bad ops address: want 400, got %d", rec.Code)
	}
	if rec := l.admin.do(http.MethodPut, "/api/admin/notifications", map[string]any{
		"routes":    map[string]map[string]bool{"sop_rc": {"email": false}},
		"ops_email": "ops@lab.local",
	}); rec.Code != http.StatusNoContent {
		t.Fatalf("save routes: %d %s", rec.Code, rec.Body.String())
	}

	sopID, v := l.draft("Routed SOP")
	l.promote(sopID, v)
	l.deliver()
	if n := len(l.sent.all()); n != 0 {
		t.Errorf("email is off for sop_rc, yet %d sent", n)
	}
	rec := l.admin.do(http.MethodPost, "/api/admin/notifications/preview", map[string]string{"event": "sop_rc", "version_id": v})
	if got := decode[previewResponse](t, rec).reasonFor("email", ""); got != "skips:route_off" {
		t.Errorf("preview: want skips:route_off, got %s", got)
	}

	l.env.Notify.Emit(l.env.Ctx, notifyEvent("backup_s3_failed", "bucket refused the upload"))
	l.deliver()
	if got := l.sent.to("ops@lab.local"); len(got) != 1 || !strings.Contains(got[0].Body, "bucket refused the upload") {
		t.Errorf("ops address: %+v", got)
	}
	if got := l.sent.to("admin@lab.local"); len(got) != 1 {
		t.Errorf("admin: %+v", got)
	}
	if log := l.admin.auditLog(); !strings.Contains(log, "notification_routes_updated") {
		t.Error("route changes are audited")
	} else if strings.Contains(log, "ops@lab.local") {
		t.Error("the ops address reached the audit log, which can never be edited")
	}
}

// webhookSink records every request a fake webhook receives.
type webhookSink struct {
	mu       sync.Mutex
	status   int
	requests []*http.Request
	bodies   [][]byte
	srv      *httptest.Server
}

func newSink(t *testing.T) *webhookSink {
	s := &webhookSink{status: http.StatusOK}
	s.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		s.mu.Lock()
		s.requests = append(s.requests, r)
		s.bodies = append(s.bodies, b)
		status := s.status
		s.mu.Unlock()
		w.WriteHeader(status)
	}))
	t.Cleanup(s.srv.Close)
	return s
}

func (s *webhookSink) setStatus(code int) { s.mu.Lock(); s.status = code; s.mu.Unlock() }

func (s *webhookSink) count() int { s.mu.Lock(); defer s.mu.Unlock(); return len(s.requests) }

func (s *webhookSink) last() (*http.Request, []byte) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.requests[len(s.requests)-1], s.bodies[len(s.bodies)-1]
}

// saveWebhook saves the webhook and returns the signing secret the first
// save creates ("" on later saves).
func (l *lab) saveWebhook(url string, allowPrivate bool) string {
	l.t.Helper()
	rec := l.admin.do(http.MethodPut, "/api/admin/settings/integrations/webhook", map[string]any{
		"enabled": true, "url": url, "allow_private_network": allowPrivate,
	})
	switch rec.Code {
	case http.StatusNoContent:
		return ""
	case http.StatusOK:
		return decode[struct {
			SigningSecret string `json:"signing_secret"`
		}](l.t, rec).SigningSecret
	}
	l.t.Fatalf("save webhook: %d %s", rec.Code, rec.Body.String())
	return ""
}

type deliveryList struct {
	Deliveries []struct {
		ID        string `json:"id"`
		Channel   string `json:"channel"`
		Status    string `json:"status"`
		Attempts  int    `json:"attempts"`
		LastError string `json:"last_error"`
		SOPTitle  string `json:"sop_title"`
	} `json:"deliveries"`
	Total int `json:"total"`
}

func TestNotifications_FailedDeliveriesRetryAndShowInActivity(t *testing.T) {
	l := newLab(t)
	sink := newSink(t)
	sink.setStatus(http.StatusInternalServerError)
	l.saveWebhook(sink.srv.URL, true)

	sopID, v := l.draft("Retry SOP")
	l.promote(sopID, v)
	l.deliver()

	list := decode[deliveryList](t, l.admin.do(http.MethodGet, "/api/admin/notifications/deliveries?channel=webhook", nil))
	if list.Total != 1 || list.Deliveries[0].Status != "retrying" || list.Deliveries[0].Attempts != 1 ||
		!strings.Contains(list.Deliveries[0].LastError, "status 500") || list.Deliveries[0].SOPTitle != "Retry SOP" {
		t.Fatalf("activity: %+v", list)
	}
	l.deliver()
	if sink.count() != 1 {
		t.Fatalf("a retry waits for its backoff, but the webhook was called %d times", sink.count())
	}

	integrations := decode[struct {
		Webhook struct {
			Status struct {
				Pending   int    `json:"pending"`
				LastError string `json:"last_error"`
			} `json:"status"`
		} `json:"webhook"`
	}](t, l.admin.do(http.MethodGet, "/api/admin/settings/integrations", nil))
	if integrations.Webhook.Status.Pending != 1 || !strings.Contains(integrations.Webhook.Status.LastError, "status 500") {
		t.Errorf("channel status: %+v", integrations.Webhook.Status)
	}

	emails := decode[deliveryList](t, l.admin.do(http.MethodGet, "/api/admin/notifications/deliveries?channel=email&status=sent", nil))
	if emails.Total != 3 {
		t.Errorf("the webhook failing must not hold back email: %d sent", emails.Total)
	}
}

func TestNotifications_CancelledDeliveryCanBeResent(t *testing.T) {
	l := newLab(t)
	sink := newSink(t)
	l.saveWebhook(sink.srv.URL, true)

	sopID, v := l.draft("Resend SOP")
	l.promote(sopID, v)
	// The channel is switched off before the worker gets to it.
	if rec := l.admin.do(http.MethodPut, "/api/admin/settings/integrations/webhook", map[string]any{"enabled": false, "url": sink.srv.URL}); rec.Code != http.StatusNoContent {
		t.Fatal(rec.Body.String())
	}
	l.deliver()
	list := decode[deliveryList](t, l.admin.do(http.MethodGet, "/api/admin/notifications/deliveries?channel=webhook", nil))
	if list.Total != 1 || list.Deliveries[0].Status != "cancelled" || list.Deliveries[0].LastError != "channel_off" {
		t.Fatalf("activity: %+v", list)
	}
	id := list.Deliveries[0].ID

	l.saveWebhook(sink.srv.URL, true)
	if rec := l.admin.do(http.MethodPost, "/api/admin/notifications/deliveries/"+id+"/resend", nil); rec.Code != http.StatusNoContent {
		t.Fatalf("resend: %d %s", rec.Code, rec.Body.String())
	}
	l.deliver()
	if sink.count() != 1 {
		t.Fatalf("resent delivery: webhook called %d times", sink.count())
	}
	if rec := l.admin.do(http.MethodPost, "/api/admin/notifications/deliveries/"+id+"/resend", nil); rec.Code != http.StatusConflict {
		t.Errorf("resending a sent delivery: want 409, got %d", rec.Code)
	}
	if rec := l.admin.do(http.MethodPost, "/api/admin/notifications/deliveries/nope/resend", nil); rec.Code != http.StatusNotFound {
		t.Errorf("unknown delivery: want 404, got %d", rec.Code)
	}
	if !strings.Contains(l.admin.auditLog(), "notification_resent") {
		t.Error("resend is audited")
	}
}

func TestNotifications_OptingOutAfterQueueingStillStopsTheEmail(t *testing.T) {
	l := newLab(t)
	sopID, v := l.draft("Late opt-out SOP")
	l.promote(sopID, v)
	if rec := l.approver2.do(http.MethodPut, "/api/auth/me/notification-preferences", map[string]any{"event": "sop_rc", "enabled": false}); rec.Code != http.StatusNoContent {
		t.Fatal(rec.Body.String())
	}
	l.deliver()
	if got := l.sent.to("approver2@lab.local"); len(got) != 0 {
		t.Errorf("approver opted out before the email went out, yet got %+v", got)
	}
	list := decode[deliveryList](t, l.admin.do(http.MethodGet, "/api/admin/notifications/deliveries?channel=email&status=cancelled", nil))
	if list.Total != 1 || list.Deliveries[0].LastError != "opted_out" {
		t.Errorf("the delivery is cancelled as opted out: %+v", list)
	}
}

func TestNotifications_RestoreCancelsWhatWasQueued(t *testing.T) {
	l := newLab(t)
	sopID, v := l.draft("Restore SOP")
	l.promote(sopID, v)
	if n, err := l.env.Notify.CancelPending("backup_restored"); err != nil || n != 3 {
		t.Fatalf("CancelPending: %d %v", n, err)
	}
	l.deliver()
	if n := len(l.sent.all()); n != 0 {
		t.Fatalf("%d notices from before the restore were sent", n)
	}
}

func verifySignature(t *testing.T, secret, header, id, ts string, body []byte) bool {
	t.Helper()
	key, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(secret, "whsec_"))
	if err != nil {
		t.Fatalf("secret %q is not whsec_ + base64", secret)
	}
	mac := hmac.New(sha256.New, key)
	mac.Write([]byte(id + "." + ts + "." + string(body)))
	want := "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
	for _, sig := range strings.Fields(header) {
		if hmac.Equal([]byte(sig), []byte(want)) {
			return true
		}
	}
	return false
}

func TestNotifications_WebhookIsSignedAndCarriesAStableID(t *testing.T) {
	l := newLab(t)
	sink := newSink(t)
	// A new webhook is signed from its first save.
	first := l.saveWebhook(sink.srv.URL, true)
	if !strings.HasPrefix(first, "whsec_") {
		t.Fatalf("the first save should create a signing secret, got %q", first)
	}

	rotate := func() string {
		rec := l.admin.do(http.MethodPost, "/api/admin/settings/integrations/webhook/signing-secret", nil)
		if rec.Code != http.StatusOK {
			t.Fatalf("rotate: %d %s", rec.Code, rec.Body.String())
		}
		return decode[struct {
			Secret string `json:"secret"`
		}](t, rec).Secret
	}

	sink.setStatus(http.StatusServiceUnavailable)
	sopID, v := l.draft("Signed SOP")
	l.promote(sopID, v)
	l.deliver()
	firstReq, firstBody := sink.last()

	var env struct {
		ID            string `json:"id"`
		SchemaVersion int    `json:"schema_version"`
		Event         string `json:"event"`
		Severity      string `json:"severity"`
		SOPTitle      string `json:"sop_title"`
		Instance      struct {
			Origin string `json:"origin"`
		} `json:"instance"`
	}
	if err := json.Unmarshal(firstBody, &env); err != nil {
		t.Fatal(err)
	}
	if env.ID == "" || env.SchemaVersion != 1 || env.Event != "sop_rc" || env.Severity != "info" ||
		env.SOPTitle != "Signed SOP" || env.Instance.Origin != "http://testenv.local" {
		t.Errorf("envelope: %+v", env)
	}
	if firstReq.Header.Get("webhook-id") != env.ID {
		t.Errorf("webhook-id %q should equal the envelope id %q", firstReq.Header.Get("webhook-id"), env.ID)
	}
	if !verifySignature(t, first, firstReq.Header.Get("webhook-signature"), env.ID, firstReq.Header.Get("webhook-timestamp"), firstBody) {
		t.Fatalf("signature does not verify: %q", firstReq.Header.Get("webhook-signature"))
	}

	// The retry keeps the ID, so receivers can drop a duplicate.
	sink.setStatus(http.StatusOK)
	if _, err := l.env.Store.DB.Exec(`UPDATE notification_outbox SET next_attempt_at = '' WHERE channel = 'webhook'`); err != nil {
		t.Fatal(err)
	}
	l.deliver()
	if sink.count() != 2 {
		t.Fatalf("the retry was not sent: %d calls", sink.count())
	}
	retryReq, _ := sink.last()
	if retryReq.Header.Get("webhook-id") != env.ID {
		t.Errorf("retry changed the id: %q vs %q", retryReq.Header.Get("webhook-id"), env.ID)
	}

	// During rotation both secrets sign.
	second := rotate()
	if rec := l.admin.do(http.MethodPost, "/api/admin/settings/integrations/webhook/test", nil); rec.Code != http.StatusOK {
		t.Fatalf("test ping: %d %s", rec.Code, rec.Body.String())
	}
	req, body := sink.last()
	sig, id, ts := req.Header.Get("webhook-signature"), req.Header.Get("webhook-id"), req.Header.Get("webhook-timestamp")
	if len(strings.Fields(sig)) != 2 || !verifySignature(t, first, sig, id, ts, body) || !verifySignature(t, second, sig, id, ts, body) {
		t.Errorf("during rotation both secrets must verify: %q", sig)
	}
	if strings.Contains(l.admin.auditLog(), first) || strings.Contains(l.admin.auditLog(), second) {
		t.Error("a signing secret reached the audit log")
	}
	pub := l.admin.do(http.MethodGet, "/api/admin/settings/integrations", nil)
	if strings.Contains(pub.Body.String(), second) || !strings.Contains(pub.Body.String(), `"signing_secret_configured":true`) {
		t.Errorf("settings must say a secret is set without showing it: %s", pub.Body.String())
	}
}

func TestNotifications_PrivateNetworkTargetsNeedTheSwitch(t *testing.T) {
	l := newLab(t)
	sink := newSink(t) // listens on 127.0.0.1

	l.saveWebhook(sink.srv.URL, false)
	rec := l.admin.do(http.MethodPost, "/api/admin/settings/integrations/webhook/test", nil)
	if rec.Code != http.StatusBadGateway || !strings.Contains(rec.Body.String(), "private network") {
		t.Fatalf("webhook to loopback without the switch: want 502 naming the private network, got %d %s", rec.Code, rec.Body.String())
	}
	if sink.count() != 0 {
		t.Fatal("the request reached the private address")
	}

	l.saveWebhook(sink.srv.URL, true)
	if rec := l.admin.do(http.MethodPost, "/api/admin/settings/integrations/webhook/test", nil); rec.Code != http.StatusOK {
		t.Fatalf("with the switch on: %d %s", rec.Code, rec.Body.String())
	}

	pub := decode[struct {
		Gotify struct {
			AllowPrivateNetwork bool `json:"allow_private_network"`
		} `json:"gotify"`
		Webhook struct {
			AllowPrivateNetwork bool `json:"allow_private_network"`
		} `json:"webhook"`
	}](t, l.admin.do(http.MethodGet, "/api/admin/settings/integrations", nil))
	if !pub.Gotify.AllowPrivateNetwork || !pub.Webhook.AllowPrivateNetwork {
		t.Errorf("Gotify allows private networks by default; the webhook now has it on: %+v", pub)
	}
}

func TestNotifications_GotifyPriorityFollowsSeverityAndOpensTheSOP(t *testing.T) {
	l := newLab(t)
	sink := newSink(t)
	if rec := l.admin.do(http.MethodPut, "/api/admin/settings/integrations/gotify", map[string]any{
		"enabled": true, "url": sink.srv.URL, "token": "gotify-token",
	}); rec.Code != http.StatusNoContent {
		t.Fatal(rec.Body.String())
	}

	l.env.Notify.Emit(l.env.Ctx, notifyEvent("backup_s3_failed", "*bold* [link](x)"))
	l.deliver()
	_, body := sink.last()
	var msg struct {
		Priority int    `json:"priority"`
		Message  string `json:"message"`
		Extras   map[string]map[string]any
	}
	json.Unmarshal(body, &msg)
	if msg.Priority != 9 {
		t.Errorf("critical alert priority: %d", msg.Priority)
	}
	if !strings.Contains(msg.Message, `\*bold\* \[link\]\(x\)`) {
		t.Errorf("user text must be Markdown-escaped: %q", msg.Message)
	}

	sopID, v := l.draft("Gotify SOP")
	l.promote(sopID, v)
	l.deliver()
	_, body = sink.last()
	msg = struct {
		Priority int    `json:"priority"`
		Message  string `json:"message"`
		Extras   map[string]map[string]any
	}{}
	json.Unmarshal(body, &msg)
	click, _ := msg.Extras["client::notification"]["click"].(map[string]any)
	if msg.Priority != 5 || click == nil || !strings.Contains(fmt.Sprint(click["url"]), "/sops/"+sopID) {
		t.Errorf("lifecycle message: priority %d, click %v", msg.Priority, click)
	}
}

// A demo shows the plan a lab with the same settings would get, so the
// routing table and the preview have something to show, but it queues and
// sends nothing.
func TestNotifications_DemoModePlansButSendsNothing(t *testing.T) {
	l := newLab(t, testenv.WithDemoMode())
	ev := notifyEvent("backup_s3_failed", "x")
	p, err := l.env.Notify.Preview(ev)
	if err != nil {
		t.Fatal(err)
	}
	admins := 0
	for _, d := range p.Deliveries {
		if d.Channel == "email" && d.Reason == "admin" {
			admins++
		}
	}
	if admins == 0 {
		t.Fatalf("the demo preview plans no admin email: %+v", p)
	}

	l.env.Notify.Emit(l.env.Ctx, ev)
	l.deliver()
	var queued int
	if err := l.env.Store.DB.QueryRow(`SELECT COUNT(*) FROM notification_outbox`).Scan(&queued); err != nil {
		t.Fatal(err)
	}
	if queued != 0 || len(l.sent.list) != 0 {
		t.Fatalf("a demo queued %d deliveries and sent %d emails, want none", queued, len(l.sent.list))
	}
}
