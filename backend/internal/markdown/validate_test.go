package markdown

import (
	"encoding/json"
	"errors"
	"os"
	"strings"
	"testing"
)

func TestValidate_acceptsPlainGFM(t *testing.T) {
	md := `# Title

Paragraph with **bold** and a [link](https://example.com).

| a | b |
|---|---|
| 1 | 2 |

![fig](assets/diagram.png)
`
	if err := Validate(md); err != nil {
		t.Fatalf("expected valid markdown: %v", err)
	}
}

func TestValidate_rejectsRawHTML(t *testing.T) {
	cases := []string{
		"# Hi\n\n<div>oops</div>\n",
		"# Hi\n\n<script>alert(1)</script>\n",
		"text <em>x</em> more",
	}
	for _, c := range cases {
		err := Validate(c)
		if err == nil {
			t.Fatalf("expected error for %q", c)
		}
		var pe *PolicyError
		if !errors.As(err, &pe) || pe.Code != "raw_html" {
			t.Fatalf("expected raw_html PolicyError, got %v", err)
		}
	}
}

func TestValidate_rejectsBadSchemes(t *testing.T) {
	cases := []struct {
		src  string
		code string
	}{
		{"[x](javascript:alert(1))", "disallowed_scheme"},
		{"[x](data:text/html,base64)", "disallowed_scheme"},
		{"![x](data:image/png;base64,AAA)", "disallowed_scheme"},
		{"[x](file:///etc/passwd)", "disallowed_scheme"},
		{"[x](//evil.example)", "disallowed_url"},
		{"[x](relative.md)", "disallowed_url"},
	}
	for _, tc := range cases {
		err := Validate(tc.src)
		if err == nil {
			t.Fatalf("expected error for %q", tc.src)
		}
		var pe *PolicyError
		if !errors.As(err, &pe) {
			t.Fatalf("expected PolicyError for %q, got %v", tc.src, err)
		}
		if pe.Code != tc.code {
			t.Fatalf("for %q: want code %s, got %s (%s)", tc.src, tc.code, pe.Code, pe.Detail)
		}
	}
}

func TestValidate_allowsMailtoAndFragment(t *testing.T) {
	if err := Validate("[e](mailto:a@b.co)"); err != nil {
		t.Fatal(err)
	}
	if err := Validate("[s](#section-1)"); err != nil {
		t.Fatal(err)
	}
}

func TestValidate_contentTooLarge(t *testing.T) {
	err := validateWithMaxLen(strings.Repeat("a", 101), 100)
	var pe *PolicyError
	if !errors.As(err, &pe) || pe.Code != "content_too_large" {
		t.Fatalf("expected content_too_large, got %v", err)
	}
}

// policyCase is one entry of testdata/policy_cases.json. The browser draft checks
// (frontend/src/lib/markdown/checks.test.ts) read the same file, so a rule changed
// here without the browser mirror (or the other way round) fails a test suite.
type policyCase struct {
	Name     string  `json:"name"`
	Markdown string  `json:"markdown"`
	Code     *string `json:"code"`
}

func TestValidate_sharedPolicyCases(t *testing.T) {
	raw, err := os.ReadFile("testdata/policy_cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []policyCase
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("no policy cases")
	}
	for _, tc := range cases {
		t.Run(tc.Name, func(t *testing.T) {
			err := Validate(tc.Markdown)
			if tc.Code == nil {
				if err != nil {
					t.Fatalf("want valid, got %v", err)
				}
				return
			}
			var pe *PolicyError
			if !errors.As(err, &pe) {
				t.Fatalf("want %s, got %v", *tc.Code, err)
			}
			if pe.Code != *tc.Code {
				t.Fatalf("want %s, got %s (%s)", *tc.Code, pe.Code, pe.Detail)
			}
		})
	}
}
