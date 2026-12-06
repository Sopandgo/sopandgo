package notify

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/storage"
)

// recordingAuditor keeps the event types it was asked to log.
type recordingAuditor struct {
	mu     sync.Mutex
	events []string
}

func (a *recordingAuditor) Log(_ audit.DBTX, eventType, _, _ string, _ *string, _ any) error {
	a.mu.Lock()
	a.events = append(a.events, eventType)
	a.mu.Unlock()
	return nil
}

func (a *recordingAuditor) count(eventType string) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	n := 0
	for _, e := range a.events {
		if e == eventType {
			n++
		}
	}
	return n
}

func TestOutbox_DeliveryDiesAfterEveryRetryFailsAndCanBeResent(t *testing.T) {
	saved := retryDelays
	retryDelays = []time.Duration{0, 0}
	t.Cleanup(func() { retryDelays = saved })

	store, err := storage.OpenInMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()

	var mu sync.Mutex
	calls, status := 0, http.StatusBadGateway
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		calls++
		w.WriteHeader(status)
		mu.Unlock()
	}))
	defer srv.Close()

	ss := NewSettingsStore(store.DB, testKey())
	allow := true
	if _, err := ss.SaveWebhook(SaveWebhookInput{Enabled: true, URL: srv.URL, AllowPrivateNetwork: &allow}); err != nil {
		t.Fatal(err)
	}
	auditor := &recordingAuditor{}
	svc := NewService(ss, auditor)
	ctx := context.Background()

	svc.Emit(ctx, Event{Type: EventBackupS3Failed, Detail: "bucket gone"})
	for i := 0; i < 5; i++ {
		if _, err := svc.DeliverDue(ctx); err != nil {
			t.Fatal(err)
		}
	}
	list, total, err := svc.Activity(ActivityFilter{Channel: ChannelWebhook})
	if err != nil {
		t.Fatal(err)
	}
	if total != 1 || list[0].Status != StatusDead || list[0].Attempts != 3 {
		t.Fatalf("want one dead delivery after 3 tries, got %+v", list)
	}
	if calls != 3 {
		t.Errorf("a dead delivery is not tried again: %d calls", calls)
	}
	if auditor.count(audit.EventNotificationFailed) != 1 {
		t.Errorf("only the final failure is audited, got %v", auditor.events)
	}

	mu.Lock()
	status = http.StatusOK
	mu.Unlock()
	if err := svc.Resend(list[0].ID); err != nil {
		t.Fatal(err)
	}
	if n, err := svc.DeliverDue(ctx); err != nil || n != 1 {
		t.Fatalf("resent delivery: %d %v", n, err)
	}
	if auditor.count(audit.EventNotificationSent) != 1 {
		t.Errorf("the successful resend is audited, got %v", auditor.events)
	}
}

func TestOutbox_TwoProcessesDrainingOneDatabaseSendOnce(t *testing.T) {
	store, err := storage.OpenInMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()

	var mu sync.Mutex
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		calls++
		mu.Unlock()
		time.Sleep(20 * time.Millisecond)
	}))
	defer srv.Close()

	allow := true
	if _, err := NewSettingsStore(store.DB, testKey()).SaveWebhook(SaveWebhookInput{Enabled: true, URL: srv.URL, AllowPrivateNetwork: &allow}); err != nil {
		t.Fatal(err)
	}
	// The server's worker and recover-admin each build their own service.
	server := NewService(NewSettingsStore(store.DB, testKey()), &recordingAuditor{})
	cli := NewService(NewSettingsStore(store.DB, testKey()), &recordingAuditor{})
	ctx := context.Background()
	cli.Emit(ctx, Event{Type: EventBreakGlassUsed, Params: map[string]string{"email": "a@lab.example"}})

	var wg sync.WaitGroup
	for _, svc := range []*Service{server, cli} {
		wg.Add(1)
		go func(svc *Service) {
			defer wg.Done()
			if _, err := svc.DeliverDue(ctx); err != nil {
				t.Error(err)
			}
		}(svc)
	}
	wg.Wait()
	if calls != 1 {
		t.Fatalf("the alert was sent %d times", calls)
	}
}

func TestOutbox_QueuedDeliveriesSurviveARestart(t *testing.T) {
	dir := t.TempDir()
	var mu sync.Mutex
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		mu.Lock()
		calls++
		mu.Unlock()
	}))
	defer srv.Close()

	// Queue an alert, then stop before the worker runs.
	store, err := storage.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	allow := true
	ss := NewSettingsStore(store.DB, testKey())
	if _, err := ss.SaveWebhook(SaveWebhookInput{Enabled: true, URL: srv.URL, AllowPrivateNetwork: &allow}); err != nil {
		t.Fatal(err)
	}
	NewService(ss, &recordingAuditor{}).Emit(context.Background(), Event{Type: EventBackupS3Failed, Detail: "bucket gone"})
	store.DB.Close()
	if calls != 0 {
		t.Fatalf("nothing should be sent before the worker runs, got %d", calls)
	}

	// The next start delivers it.
	store, err = storage.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()
	n, err := NewService(NewSettingsStore(store.DB, testKey()), &recordingAuditor{}).DeliverDue(context.Background())
	if err != nil || n != 1 || calls != 1 {
		t.Fatalf("after a restart: delivered %d, calls %d, err %v", n, calls, err)
	}
}

// RecordHistory writes finished rows that the worker never picks up, and a
// dead one shows as the channel's last error.
func TestOutbox_RecordHistoryIsFinishedAndNeverSent(t *testing.T) {
	store, err := storage.OpenInMemory()
	if err != nil {
		t.Fatal(err)
	}
	defer store.DB.Close()

	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { calls++ }))
	defer srv.Close()
	ss := NewSettingsStore(store.DB, testKey())
	allow := true
	if _, err := ss.SaveWebhook(SaveWebhookInput{Enabled: true, URL: srv.URL, AllowPrivateNetwork: &allow}); err != nil {
		t.Fatal(err)
	}
	svc := NewService(ss, &recordingAuditor{})

	at := time.Now().Add(-time.Hour)
	plan := Plan{
		Event:      Event{Type: EventSOPPublished, SOPID: "s-1", SOPTitle: "Gel", VersionID: "v-1", Version: 2},
		Deliveries: []Delivery{{Channel: ChannelWebhook, RecipientKind: KindChannel, Recipient: ChannelWebhook, Locale: "en"}},
	}
	if err := svc.RecordHistory(plan, StatusSent, at, "ignored"); err != nil {
		t.Fatal(err)
	}
	if err := svc.RecordHistory(plan, StatusDead, at.Add(time.Minute), "webhook: POST https://hooks.example.invalid: status 502: "); err != nil {
		t.Fatal(err)
	}
	if err := svc.RecordHistory(plan, StatusPending, at, ""); err == nil {
		t.Fatal("a pending history row would be sent by the worker")
	}

	if n, err := svc.DeliverDue(context.Background()); err != nil || n != 0 || calls != 0 {
		t.Fatalf("DeliverDue = %d, %v with %d calls; history must never be sent", n, err, calls)
	}
	list, total, err := svc.Activity(ActivityFilter{})
	if err != nil || total != 2 {
		t.Fatalf("Activity = %d rows, %v", total, err)
	}
	for _, d := range list {
		if d.SOPTitle != "Gel" || d.Version != 2 {
			t.Errorf("history row %+v lost its event", d)
		}
	}
	pub, err := ss.GetPublic()
	if err != nil {
		t.Fatal(err)
	}
	if pub.Webhook.Status.LastError == "" || pub.Webhook.Status.LastSuccessAt == "" || pub.Webhook.Status.Pending != 0 {
		t.Errorf("webhook status = %+v, want a success, a last error and nothing pending", pub.Webhook.Status)
	}
}
