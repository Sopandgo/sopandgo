package api_test

import (
	"fmt"
	"mime"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

// Uploads are not restricted by type, so the download response decides what a
// browser may do with them. Anything that can carry script must never run on
// the app's origin.
func TestAPI_AssetDownloadHeaders(t *testing.T) {
	env := testenv.New(t)

	authorID := "author-1"
	env.SeedTestUser(t, authorID, "author@api.local", auth.RoleEditor)
	token, _ := auth.GenerateAccessToken(authorID, auth.RoleEditor)

	sopID, err := env.SOPService.RegisterSOP("Asset Headers SOP", &authorID)
	if err != nil {
		t.Fatalf("Failed to setup SOP: %v", err)
	}

	const script = `<html><script>alert(document.cookie)</script></html>`

	cases := []struct {
		fileName    string
		contentType string
		disposition string
		sandboxed   bool
	}{
		// Shown in the browser.
		{"diagram.png", "image/png", "inline", true},
		{"PHOTO.JPG", "image/jpeg", "inline", true},
		{"photo.jpeg", "image/jpeg", "inline", true},
		{"anim.gif", "image/gif", "inline", true},
		{"shot.webp", "image/webp", "inline", true},
		{"shot.avif", "image/avif", "inline", true},
		{"shot.bmp", "image/bmp", "inline", true},
		// A sandbox would stop the browser's PDF viewer.
		{"protocol.pdf", "application/pdf", "inline", false},
		// <img> still shows an SVG sent as a download; opening it does not run it.
		{"drawing.svg", "image/svg+xml", "attachment", true},
		// Everything else is a download of unknown type.
		{"page.html", "application/octet-stream", "attachment", true},
		{"PAGE.HTM", "application/octet-stream", "attachment", true},
		{"page.xhtml", "application/octet-stream", "attachment", true},
		{"data.xml", "application/octet-stream", "attachment", true},
		{"code.js", "application/octet-stream", "attachment", true},
		{"notes.txt", "application/octet-stream", "attachment", true},
		{"no-extension", "application/octet-stream", "attachment", true},
		{"Prüfprotokoll (v2).docx", "application/octet-stream", "attachment", true},
	}

	for i, tc := range cases {
		t.Run(tc.fileName, func(t *testing.T) {
			assetID, err := env.SOPService.AddAsset(sopID, tc.fileName, []byte(script), &authorID)
			if err != nil {
				t.Fatalf("Failed to add asset: %v", err)
			}

			req, _ := http.NewRequest(http.MethodGet, fmt.Sprintf("/api/sops/%s/assets/%s/download", sopID, assetID), nil)
			req.Header.Set("Authorization", "Bearer "+token)
			// One address per case, so the general rate limit stays out of the way.
			req.RemoteAddr = fmt.Sprintf("203.0.113.%d:1234", i+1)
			rec := httptest.NewRecorder()
			env.API.ServeHTTP(rec, req)

			if rec.Code != http.StatusOK {
				t.Fatalf("Expected 200 OK, got %d", rec.Code)
			}
			if got := rec.Body.String(); got != script {
				t.Errorf("Body changed: %q", got)
			}
			if got := rec.Header().Get("Content-Type"); got != tc.contentType {
				t.Errorf("Content-Type = %q, want %q", got, tc.contentType)
			}
			disposition, params, err := mime.ParseMediaType(rec.Header().Get("Content-Disposition"))
			if err != nil {
				t.Fatalf("Content-Disposition %q: %v", rec.Header().Get("Content-Disposition"), err)
			}
			if disposition != tc.disposition {
				t.Errorf("disposition = %q, want %q", disposition, tc.disposition)
			}
			if params["filename"] != tc.fileName {
				t.Errorf("filename = %q, want %q", params["filename"], tc.fileName)
			}
			if got := rec.Header().Get("X-Content-Type-Options"); got != "nosniff" {
				t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
			}
			wantCSP := ""
			if tc.sandboxed {
				wantCSP = "sandbox"
			}
			if got := rec.Header().Get("Content-Security-Policy"); got != wantCSP {
				t.Errorf("Content-Security-Policy = %q, want %q", got, wantCSP)
			}
		})
	}
}
