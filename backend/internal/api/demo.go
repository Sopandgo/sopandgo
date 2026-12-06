package api

import (
	"encoding/json"
	"log"
	"net/http"
	"path"
	"strings"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"golang.org/x/time/rate"
)

// DemoSessionLifetime is how long a demo visitor's refresh token lasts. Refresh
// tokens do not rotate, so a leaked one is useless after this, even between
// nightly resets.
const DemoSessionLifetime = 4 * time.Hour

// demoAccounts maps the role a visitor asks for to the fixed seeded account.
// No other account can be reached without a password. The admin account can
// only read: the demo guard refuses its writes like everyone else's.
var demoAccounts = map[string]string{
	auth.RoleViewer:  "researcher@demo.local",
	auth.RoleAuditor: "auditor@demo.local",
	auth.RoleAdmin:   "admin@demo.local",
}

// ErrDemoReadOnly refuses a request on a read-only public demo.
var ErrDemoReadOnly = errkind.New(errkind.DemoReadOnly, "disabled in the demo")

// demoWriteAllowlist holds the only non-read requests a demo accepts: opening
// a demo session, refreshing its access token, signing out, and rendering a
// notification preview. The preview is a POST only because it takes a body;
// it stores and sends nothing. Sending a preview stays refused.
var demoWriteAllowlist = map[string]bool{
	"POST /api/demo/session":                true,
	"POST /api/auth/refresh":                true,
	"POST /api/auth/logout":                 true,
	"POST /api/admin/notifications/preview": true,
}

// demoAdminReads are the only admin routes a demo answers, so a visitor can
// look around the admin area as the demo admin. They still need their usual
// scope: the audit log reads audit:read, the rest admin tools. Each one
// returns secrets masked or not at all. Left out on purpose:
//   - /api/admin/backups/export: the whole database, password hashes included.
//   - /api/admin/audit-anchoring/bundle: a download that audits itself.
//
// A new admin read stays closed until it is added here.
var demoAdminReads = map[string]bool{
	"/api/admin/audit-logs":               true,
	"/api/admin/audit-logs/options":       true,
	"/api/admin/users":                    true,
	"/api/admin/sessions":                 true,
	"/api/admin/integrity":                true,
	"/api/admin/audit-anchoring":          true,
	"/api/admin/settings/email":           true,
	"/api/admin/settings/smtp":            true,
	"/api/admin/settings/security":        true,
	"/api/admin/settings/integrations":    true,
	"/api/admin/settings/error-reporting": true,
	"/api/admin/settings/backup-s3":       true,
	"/api/admin/notifications":            true,
	"/api/admin/notifications/deliveries": true,
	"/api/admin/notifications/opt-outs":   true,
	"/api/admin/backups/status":           true,
}

// demoMaxWriteBody caps the body of the few writes a demo lets through. They
// all take a small JSON object, and anyone can reach them without a password.
const demoMaxWriteBody = 64 << 10

// demoIntegrityPath re-hashes every file and appends an audit event on each
// call, so a demo limits how often one visitor can run it.
const demoIntegrityPath = "/api/admin/integrity"

// demoAllows reports whether a demo instance lets the request through. Reads
// pass, except in the admin area. Writes pass only on the allowlist.
func demoAllows(method, urlPath string) bool {
	// Decide on the cleaned path, so "/api/x/../admin/..." is judged as admin.
	p := path.Clean("/" + urlPath)
	if p == "/api/admin" || strings.HasPrefix(p, "/api/admin/") {
		return (method == http.MethodGet && demoAdminReads[p]) || demoWriteAllowlist[method+" "+p]
	}
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	return demoWriteAllowlist[method+" "+p]
}

// withDemoGuard wraps the whole mux on a demo instance. It is modelled on the
// maintenance guard, but runs before routing, so no route can opt out of it.
func withDemoGuard(next http.Handler) http.Handler {
	// About two integrity checks a minute per visitor address.
	integrityLimiter := NewIPRateLimiter(rate.Every(30*time.Second), 2)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !demoAllows(r.Method, r.URL.Path) {
			writeKindJSON(w, ErrDemoReadOnly, "demo_read_only", "Disabled in the demo. Install SOPandGO to try editing.")
			return
		}
		if path.Clean("/"+r.URL.Path) == demoIntegrityPath && !integrityLimiter.getLimiter(getRealIP(r)).Allow() {
			http.Error(w, "Too many requests", http.StatusTooManyRequests)
			return
		}
		if r.Body != nil {
			switch r.Method {
			case http.MethodGet, http.MethodHead, http.MethodOptions:
			default:
				r.Body = http.MaxBytesReader(w, r.Body, demoMaxWriteBody)
			}
		}
		next.ServeHTTP(w, r)
	})
}

// registerDemoRoutes adds the routes that exist only on a demo instance.
func (s *Server) registerDemoRoutes() {
	// About ten sessions a minute per visitor address, so one client cannot
	// flood the session table. SvelteKit forwards the visitor's address.
	sessionLimiter := NewIPRateLimiter(rate.Every(6*time.Second), 10)
	s.handle("POST /api/demo/session", sessionLimiter.Middleware(s.handleDemoSession))
}

// handleDemoSession signs a visitor in as the fixed demo account for the
// requested role, without a password, for DemoSessionLifetime.
func (s *Server) handleDemoSession(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_request", "invalid request body")
		return
	}
	email, ok := demoAccounts[req.Role]
	if !ok {
		writeJSONError(w, http.StatusBadRequest, "invalid_role", "role must be viewer, auditor or admin")
		return
	}

	user, _, err := s.authService.GetUserByEmail(email)
	if err != nil || !user.IsActive {
		log.Printf("ERROR: demo account %s is missing or inactive: %v", email, err)
		http.Error(w, "demo account unavailable", http.StatusServiceUnavailable)
		return
	}

	accessToken, err := auth.GenerateAccessToken(user.ID, user.Role)
	if err != nil {
		http.Error(w, "Failed to generate access token", http.StatusInternalServerError)
		return
	}
	refreshToken, err := s.authService.CreateSessionWithLifetime(user.ID, DemoSessionLifetime)
	if err != nil {
		http.Error(w, "Failed to create session", http.StatusInternalServerError)
		return
	}

	s.writeAudit(audit.EventLogin, audit.EntityUser, user.ID, &user.ID, map[string]string{
		"ip_address": getRealIP(r),
		"user_agent": r.UserAgent(),
		"method":     "demo",
	})

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"access_token":       accessToken,
		"refresh_token":      refreshToken,
		"refresh_expires_in": int(DemoSessionLifetime / time.Second),
	})
}
