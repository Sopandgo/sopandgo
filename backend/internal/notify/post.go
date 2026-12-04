package notify

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
)

// redacted replaces a secret wherever it would otherwise appear in an error.
const redacted = "[redacted]"

// postJSON POSTs body to endpoint and returns an error whose text is safe to
// log, audit and show to an admin: the endpoint is reduced to scheme and host,
// and every non-empty value in secrets is replaced by [redacted], also in the
// snippet of the response body.
func postJSON(ctx context.Context, client *http.Client, label, endpoint string, body []byte, headers map[string]string, secrets ...string) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("%s: invalid endpoint %s", label, safeEndpoint(endpoint))
	}
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	if client == nil {
		client = httpClient()
	}
	resp, err := client.Do(req)
	if err != nil {
		// *url.Error's text carries the full URL, credentials included.
		var uerr *url.Error
		if errors.As(err, &uerr) {
			err = uerr.Err
		}
		return fmt.Errorf("%s: POST %s: %s", label, safeEndpoint(endpoint), scrub(err.Error(), endpoint, secrets))
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("%s: POST %s: status %d: %s", label, safeEndpoint(endpoint), resp.StatusCode,
			scrub(strings.TrimSpace(string(b)), endpoint, secrets))
	}
	return nil
}

// safeEndpoint keeps only scheme and host: a path or query may be the secret
// (Slack's webhook path, a token parameter).
func safeEndpoint(endpoint string) string {
	u, err := url.Parse(endpoint)
	if err != nil || u.Host == "" {
		return redacted
	}
	return u.Scheme + "://" + u.Host
}

// scrub replaces the endpoint with its scheme and host, then every secret in
// the forms a server may echo it back in: as is, JSON-escaped ("\/"), and
// URL-encoded. A secret that is a URL also hides its path and query on their
// own, since an echo often drops the scheme and host.
func scrub(text, endpoint string, secrets []string) string {
	if endpoint != "" {
		text = strings.ReplaceAll(text, endpoint, safeEndpoint(endpoint))
	}
	var forms []string
	for _, s := range secrets {
		if s == "" {
			continue
		}
		parts := []string{s}
		if u, err := url.Parse(s); err == nil && u.Host != "" {
			if u.RawQuery != "" || len(u.Path) > 1 {
				parts = append(parts, u.RequestURI())
			}
			if len(u.Path) > 1 {
				parts = append(parts, u.Path)
			}
			if u.RawQuery != "" {
				parts = append(parts, u.RawQuery)
			}
		}
		for _, p := range parts {
			forms = append(forms, p, strings.ReplaceAll(p, "/", `\/`), url.QueryEscape(p), url.PathEscape(p))
		}
	}
	// Longest first, so a whole URL goes before the path inside it.
	sort.Slice(forms, func(i, j int) bool { return len(forms[i]) > len(forms[j]) })
	for _, f := range forms {
		if len(f) < minSubstringSecret {
			text = replaceWholeWord(text, f)
		} else {
			text = strings.ReplaceAll(text, f, redacted)
		}
	}
	return text
}

// minSubstringSecret is the length from which a secret is redacted wherever
// it appears. A shorter one ("ab") would also match inside ordinary words
// ("about") and garble the error, so it is redacted only as a whole word.
const minSubstringSecret = 8

// replaceWholeWord redacts each occurrence of word that is not part of a
// longer run of letters and digits.
func replaceWholeWord(text, word string) string {
	var b strings.Builder
	for {
		i := strings.Index(text, word)
		if i < 0 {
			b.WriteString(text)
			return b.String()
		}
		end := i + len(word)
		whole := (i == 0 || !isWordByte(text[i-1])) && (end == len(text) || !isWordByte(text[end]))
		b.WriteString(text[:i])
		if whole {
			b.WriteString(redacted)
		} else {
			b.WriteString(word)
		}
		text = text[end:]
	}
}

func isWordByte(c byte) bool {
	return c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c >= 0x80
}
