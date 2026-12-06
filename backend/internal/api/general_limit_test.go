package api_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

// One page view arrives as a burst from one address: the SvelteKit server's
// loads, then two calls per image. A page with several figures must not have
// its last images refused, but a flood from one address still stops.
func TestAPI_GeneralLimiterAllowsAPageViewBurst(t *testing.T) {
	env := testenv.New(t)
	get := func() int {
		req := httptest.NewRequest(http.MethodGet, "/api/health", nil)
		req.RemoteAddr = "198.18.0.1:1234"
		rec := httptest.NewRecorder()
		env.API.ServeHTTP(rec, req)
		return rec.Code
	}
	for i := range 40 {
		if code := get(); code != http.StatusOK {
			t.Fatalf("request %d of a page view: status %d, want 200", i+1, code)
		}
	}
	for range 200 {
		if get() == http.StatusTooManyRequests {
			return
		}
	}
	t.Fatal("240 requests at once from one address were never limited")
}
