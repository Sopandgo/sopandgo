package markdown

import (
	"bytes"
	"encoding/json"
	"html"
	"os"
	"reflect"
	"regexp"
	"strings"
	"testing"
)

// The fixture is shared with frontend/src/lib/markdown/outline.test.ts, which checks that the
// editor's starter outline is exactly `markdown` and that marked (preview) renders `blocks`.
// Here goldmark (validation, PDF) must render the same blocks.
type outlineBlock struct {
	Tag  string `json:"tag"`
	Text string `json:"text"`
}

var (
	htmlTagWithNamePattern = regexp.MustCompile(`<(/?)([a-z0-9]+)[^>]*>`)
	whitespacePattern      = regexp.MustCompile(`\s+`)
	outlineVoidTags        = map[string]bool{"br": true, "hr": true, "img": true, "input": true}
)

// topLevelBlocks mirrors topLevelBlocks in outline.test.ts: top-level elements and their text.
func topLevelBlocks(rendered string) []outlineBlock {
	var blocks []outlineBlock
	depth, openTag, openFrom := 0, "", 0
	for _, m := range htmlTagWithNamePattern.FindAllStringSubmatchIndex(rendered, -1) {
		closing := m[3] > m[2]
		tag := rendered[m[4]:m[5]]
		if outlineVoidTags[tag] {
			continue
		}
		if closing {
			depth--
			if depth == 0 && openTag != "" {
				inner := htmlTagPattern.ReplaceAllString(rendered[openFrom:m[0]], " ")
				text := strings.TrimSpace(whitespacePattern.ReplaceAllString(html.UnescapeString(inner), " "))
				blocks = append(blocks, outlineBlock{Tag: openTag, Text: text})
				openTag = ""
			}
			continue
		}
		if depth == 0 {
			openTag, openFrom = tag, m[1]
		}
		depth++
	}
	return blocks
}

func TestOutline_passesPolicyAndGoldmarkMatchesPreview(t *testing.T) {
	raw, err := os.ReadFile("testdata/outline.json")
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	var fixture struct {
		Markdown   string         `json:"markdown"`
		Blocks     []outlineBlock `json:"blocks"`
		Checkboxes int            `json:"checkboxes"`
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatalf("parse fixture: %v", err)
	}
	if len(fixture.Blocks) == 0 {
		t.Fatal("fixture has no blocks")
	}
	if err := Validate(fixture.Markdown); err != nil {
		t.Fatalf("outline must pass the markdown policy: %v", err)
	}
	var buf bytes.Buffer
	if err := AuthoringMarkdown().Convert([]byte(fixture.Markdown), &buf); err != nil {
		t.Fatalf("convert: %v", err)
	}
	if got := topLevelBlocks(buf.String()); !reflect.DeepEqual(got, fixture.Blocks) {
		t.Fatalf("goldmark blocks\n got: %q\nwant: %q", got, fixture.Blocks)
	}
	if got := strings.Count(buf.String(), `type="checkbox"`); got != fixture.Checkboxes {
		t.Fatalf("goldmark checkboxes: got %d, want %d", got, fixture.Checkboxes)
	}
}
