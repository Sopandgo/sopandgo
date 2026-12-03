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

// The fixture is shared with frontend/src/lib/markdown/tables.test.ts, which checks that the
// editor's table model writes each `markdown` and that marked renders `cells`. Here goldmark
// must render the same cells, so the preview and the server (validation, PDF) agree on the
// shape of every table the editor writes.
type tableShapeCase struct {
	Name     string     `json:"name"`
	Markdown string     `json:"markdown"`
	Cells    [][]string `json:"cells"`
}

var (
	tableRowPattern  = regexp.MustCompile(`(?s)<tr>(.*?)</tr>`)
	tableCellPattern = regexp.MustCompile(`(?s)<t[hd][^>]*>(.*?)</t[hd]>`)
	htmlTagPattern   = regexp.MustCompile(`<[^>]+>`)
)

func renderedTableCells(t *testing.T, md string) [][]string {
	t.Helper()
	var buf bytes.Buffer
	if err := AuthoringMarkdown().Convert([]byte(md), &buf); err != nil {
		t.Fatalf("convert: %v", err)
	}
	if n := strings.Count(buf.String(), "<table>"); n != 1 {
		t.Fatalf("expected one table, got %d in %q", n, buf.String())
	}
	var rows [][]string
	for _, row := range tableRowPattern.FindAllStringSubmatch(buf.String(), -1) {
		cells := []string{}
		for _, cell := range tableCellPattern.FindAllStringSubmatch(row[1], -1) {
			text := html.UnescapeString(htmlTagPattern.ReplaceAllString(cell[1], ""))
			cells = append(cells, strings.TrimSpace(text))
		}
		rows = append(rows, cells)
	}
	return rows
}

func TestTableShapes_goldmarkMatchesEditorTableModel(t *testing.T) {
	raw, err := os.ReadFile("testdata/table_shapes.json")
	if err != nil {
		t.Fatalf("read fixture: %v", err)
	}
	var fixture struct {
		Cases []tableShapeCase `json:"cases"`
	}
	if err := json.Unmarshal(raw, &fixture); err != nil {
		t.Fatalf("parse fixture: %v", err)
	}
	if len(fixture.Cases) == 0 {
		t.Fatal("fixture has no cases")
	}
	for _, c := range fixture.Cases {
		t.Run(c.Name, func(t *testing.T) {
			if err := Validate(c.Markdown); err != nil {
				t.Fatalf("table must pass the markdown policy: %v", err)
			}
			if got := renderedTableCells(t, c.Markdown); !reflect.DeepEqual(got, c.Cells) {
				t.Fatalf("goldmark cells\n got: %q\nwant: %q", got, c.Cells)
			}
		})
	}
}
