package api_test

import (
	"fmt"
	"net/http"
	"slices"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/group"
)

// groupLab is the notifications lab plus a reader and an auditor who can
// call the API, and one published SOP.
type groupLab struct {
	*lab
	reader, auditor *adminClient
	sopID           string
	versionID       string
}

func newGroupLab(t *testing.T) *groupLab {
	t.Helper()
	l := newLab(t)
	g := &groupLab{lab: l}
	g.reader = client(t, l.env, "lab-reader", "reader@lab.local", auth.RoleViewer, 160)
	g.auditor = client(t, l.env, "lab-auditor", "auditor@lab.local", auth.RoleAuditor, 180)
	g.sopID, g.versionID = l.draft("Autoclave Operation")
	l.promote(g.sopID, g.versionID)
	l.approve(g.sopID, g.versionID)
	return g
}

func (g *groupLab) createGroup(name string) group.Group {
	g.t.Helper()
	rec := g.admin.do(http.MethodPost, "/api/groups", map[string]string{"name": name, "description": "Who runs the " + name})
	if rec.Code != http.StatusCreated {
		g.t.Fatalf("create group: %d %s", rec.Code, rec.Body.String())
	}
	return decode[group.Group](g.t, rec)
}

func (g *groupLab) addMember(groupID, userID string) {
	g.t.Helper()
	if rec := g.admin.do(http.MethodPut, fmt.Sprintf("/api/groups/%s/members/%s", groupID, userID), nil); rec.Code != http.StatusNoContent {
		g.t.Fatalf("add member: %d %s", rec.Code, rec.Body.String())
	}
}

func (g *groupLab) setSOPGroups(c *adminClient, sopID string, ids ...string) int {
	g.t.Helper()
	if ids == nil {
		ids = []string{}
	}
	rec := c.do(http.MethodPut, "/api/sops/"+sopID+"/groups", map[string][]string{"group_ids": ids})
	return rec.Code
}

func TestGroupsAPI_OnlyAdminsManageGroupsAndApproversAssignThem(t *testing.T) {
	g := newGroupLab(t)

	for name, c := range map[string]*adminClient{"approver": g.approver, "editor": g.editor, "reader": g.reader, "auditor": g.auditor} {
		if rec := c.do(http.MethodPost, "/api/groups", map[string]string{"name": "Bench"}); rec.Code != http.StatusForbidden {
			t.Errorf("%s create group: %d, want 403", name, rec.Code)
		}
	}
	bench := g.createGroup("Bench")

	for name, c := range map[string]*adminClient{"approver": g.approver, "editor": g.editor} {
		if rec := c.do(http.MethodPut, fmt.Sprintf("/api/groups/%s/members/lab-reader", bench.ID), nil); rec.Code != http.StatusForbidden {
			t.Errorf("%s add member: %d, want 403", name, rec.Code)
		}
		if rec := c.do(http.MethodGet, fmt.Sprintf("/api/groups/%s/members", bench.ID), nil); rec.Code != http.StatusForbidden {
			t.Errorf("%s list members: %d, want 403", name, rec.Code)
		}
	}

	// Group names are not secret: anyone signed in lists them.
	if rec := g.reader.do(http.MethodGet, "/api/groups", nil); rec.Code != http.StatusOK {
		t.Errorf("reader list groups: %d, want 200", rec.Code)
	}

	if code := g.setSOPGroups(g.editor, g.sopID, bench.ID); code != http.StatusForbidden {
		t.Errorf("editor set SOP groups: %d, want 403", code)
	}
	if code := g.setSOPGroups(g.approver, g.sopID, bench.ID); code != http.StatusOK {
		t.Errorf("approver set SOP groups: %d, want 200", code)
	}

	// The SOP shows its groups to a reader.
	rec := g.reader.do(http.MethodGet, "/api/sops/"+g.sopID, nil)
	sop := decode[struct {
		Groups []group.Ref `json:"groups"`
	}](t, rec)
	if !slices.Equal(sop.Groups, []group.Ref{{ID: bench.ID, Name: "Bench"}}) {
		t.Errorf("SOP groups = %v", sop.Groups)
	}
}

func TestGroupsAPI_DeleteInUseAnswersConflictNamingTheSOPs(t *testing.T) {
	g := newGroupLab(t)
	bench := g.createGroup("Bench")
	if code := g.setSOPGroups(g.admin, g.sopID, bench.ID); code != http.StatusOK {
		t.Fatalf("set SOP groups: %d", code)
	}

	rec := g.admin.do(http.MethodDelete, "/api/groups/"+bench.ID, nil)
	if rec.Code != http.StatusConflict {
		t.Fatalf("delete in use: %d %s, want 409", rec.Code, rec.Body.String())
	}
	body := decode[struct {
		Error string         `json:"error"`
		SOPs  []group.SOPRef `json:"sops"`
	}](t, rec)
	if body.Error != "group_in_use" || len(body.SOPs) != 1 || body.SOPs[0].Title != "Autoclave Operation" {
		t.Fatalf("delete in use body = %+v", body)
	}

	if code := g.setSOPGroups(g.admin, g.sopID); code != http.StatusOK {
		t.Fatalf("clear SOP groups: %d", code)
	}
	if rec := g.admin.do(http.MethodDelete, "/api/groups/"+bench.ID, nil); rec.Code != http.StatusNoContent {
		t.Fatalf("delete unused: %d %s, want 204", rec.Code, rec.Body.String())
	}
}

type statusRow struct {
	SOPID           string `json:"sop_id"`
	Required        bool   `json:"required"`
	HasSignedLatest bool   `json:"has_signed_latest"`
}

func (g *groupLab) myStatus(c *adminClient) map[string]statusRow {
	g.t.Helper()
	rec := c.do(http.MethodGet, "/api/auth/me/signature-status", nil)
	if rec.Code != http.StatusOK {
		g.t.Fatalf("signature status: %d %s", rec.Code, rec.Body.String())
	}
	out := map[string]statusRow{}
	for _, row := range decode[[]statusRow](g.t, rec) {
		out[row.SOPID] = row
	}
	return out
}

func TestGroupsAPI_SignatureStatusMarksWhatIsRequired(t *testing.T) {
	g := newGroupLab(t)
	otherSOP, v := g.draft("Chemical Spill Response")
	g.promote(otherSOP, v)
	g.approve(otherSOP, v)

	// No groups yet: the reader owes both, as before groups existed.
	for id, row := range g.myStatus(g.reader) {
		if !row.Required {
			t.Errorf("no groups: %s required = false, want true", id)
		}
	}

	owners := g.createGroup("Equipment owners")
	g.addMember(owners.ID, "lab-approver")
	if code := g.setSOPGroups(g.admin, g.sopID, owners.ID); code != http.StatusOK {
		t.Fatalf("set SOP groups: %d", code)
	}

	status := g.myStatus(g.reader)
	if len(status) != 2 {
		t.Fatalf("the reader still sees every published SOP, got %d", len(status))
	}
	if status[g.sopID].Required {
		t.Error("reader outside the group: autoclave required = true, want false")
	}
	if !status[otherSOP].Required {
		t.Error("SOP without groups: spill required = false, want true")
	}
	if !g.myStatus(g.approver)[g.sopID].Required {
		t.Error("group member: autoclave required = false, want true")
	}

	// Joining takes effect at once.
	g.addMember(owners.ID, "lab-reader")
	if !g.myStatus(g.reader)[g.sopID].Required {
		t.Error("after joining: autoclave required = false, want true")
	}
}

type coverageRow struct {
	SOPID             string      `json:"sop_id"`
	Groups            []group.Ref `json:"groups"`
	NoOneRequired     bool        `json:"no_one_required"`
	Signed            []member    `json:"signed"`
	Unsigned          []member    `json:"unsigned"`
	SignedNotRequired []member    `json:"signed_not_required"`
}

type member struct {
	UserID string `json:"user_id"`
}

func ids(ms []member) []string {
	out := []string{}
	for _, m := range ms {
		out = append(out, m.UserID)
	}
	slices.Sort(out)
	return out
}

func (g *groupLab) coverage() coverageRow {
	g.t.Helper()
	rec := g.approver.do(http.MethodGet, "/api/sops/"+g.sopID+"/training", nil)
	if rec.Code != http.StatusOK {
		g.t.Fatalf("coverage: %d %s", rec.Code, rec.Body.String())
	}
	rows := decode[[]coverageRow](g.t, rec)
	if len(rows) != 1 {
		g.t.Fatalf("coverage rows = %d", len(rows))
	}
	return rows[0]
}

func TestGroupsAPI_CoverageCountsRequiredReadersAndListsVoluntarySignatures(t *testing.T) {
	g := newGroupLab(t)

	// The reader signs before any group exists.
	if rec := g.reader.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/add-reader", g.sopID, g.versionID), nil); rec.Code != http.StatusCreated && rec.Code != http.StatusOK {
		t.Fatalf("reader signs: %d %s", rec.Code, rec.Body.String())
	}

	visitors := g.createGroup("Visiting researchers")
	if code := g.setSOPGroups(g.admin, g.sopID, visitors.ID); code != http.StatusOK {
		t.Fatalf("set SOP groups: %d", code)
	}
	cov := g.coverage()
	if !cov.NoOneRequired || len(cov.Signed)+len(cov.Unsigned) != 0 {
		t.Errorf("empty group: no_one_required=%v signed=%v unsigned=%v", cov.NoOneRequired, cov.Signed, cov.Unsigned)
	}
	if got := ids(cov.SignedNotRequired); !slices.Equal(got, []string{"lab-reader"}) {
		t.Errorf("empty group: signed_not_required = %v, want [lab-reader]", got)
	}
	if !slices.Equal(cov.Groups, []group.Ref{{ID: visitors.ID, Name: "Visiting researchers"}}) {
		t.Errorf("coverage groups = %v", cov.Groups)
	}

	g.addMember(visitors.ID, "lab-reader")
	g.addMember(visitors.ID, "lab-leser")
	g.addMember(visitors.ID, "lab-auditor")
	cov = g.coverage()
	if cov.NoOneRequired {
		t.Error("no_one_required with members, want false")
	}
	if got := ids(cov.Signed); !slices.Equal(got, []string{"lab-reader"}) {
		t.Errorf("signed = %v, want [lab-reader]", got)
	}
	if got := ids(cov.Unsigned); !slices.Equal(got, []string{"lab-leser"}) {
		t.Errorf("unsigned = %v, want [lab-leser] (the auditor can't sign)", got)
	}
	if len(cov.SignedNotRequired) != 0 {
		t.Errorf("signed_not_required = %v, want none", cov.SignedNotRequired)
	}

	// Leaving the group keeps the signature; it is no longer required.
	if rec := g.admin.do(http.MethodDelete, fmt.Sprintf("/api/groups/%s/members/lab-reader", visitors.ID), nil); rec.Code != http.StatusNoContent {
		t.Fatalf("remove member: %d", rec.Code)
	}
	cov = g.coverage()
	if got := ids(cov.SignedNotRequired); !slices.Equal(got, []string{"lab-reader"}) {
		t.Errorf("after leaving: signed_not_required = %v, want [lab-reader]", got)
	}
}

func TestGroupsAPI_PublishEmailGoesOnlyToRequiredReaders(t *testing.T) {
	l := newLab(t)
	g := &groupLab{lab: l}
	bench := g.createGroup("Bench")
	g.addMember(bench.ID, "lab-leser")

	// Groups are set on the SOP before its first publish.
	sopID, v := l.draft("Water Protocol")
	if code := g.setSOPGroups(l.approver, sopID, bench.ID); code != http.StatusOK {
		t.Fatalf("set SOP groups on a draft: %d", code)
	}
	l.promote(sopID, v)
	l.deliver()
	l.sent.reset()

	l.approve(sopID, v)
	l.deliver()

	if got := l.sent.to("leser@lab.local"); len(got) != 1 {
		t.Errorf("group member: %d publish emails, want 1", len(got))
	}
	for _, addr := range []string{"reader@lab.local", "admin@lab.local", "editor@lab.local", "approver2@lab.local"} {
		if got := l.sent.to(addr); len(got) != 0 {
			t.Errorf("%s is not in the SOP's groups but was emailed: %+v", addr, got)
		}
	}
}

func TestGroupsAPI_MatrixSaysThePublishAudienceVariesOnceGroupsExist(t *testing.T) {
	l := newLab(t)
	g := &groupLab{lab: l}
	published := func() (count int, varies bool) {
		t.Helper()
		m := decode[struct {
			Events []struct {
				Type           string `json:"type"`
				AudienceCount  int    `json:"audience_count"`
				AudienceVaries bool   `json:"audience_varies"`
			} `json:"events"`
		}](t, l.admin.do(http.MethodGet, "/api/admin/notifications", nil))
		for _, e := range m.Events {
			if e.Type == "sop_published" {
				return e.AudienceCount, e.AudienceVaries
			}
		}
		t.Fatal("no sop_published row")
		return 0, false
	}

	if count, varies := published(); count != 6 || varies {
		t.Errorf("no groups: count=%d varies=%v, want 6 and false", count, varies)
	}
	g.createGroup("Bench")
	if count, varies := published(); count != 6 || !varies {
		t.Errorf("with a group: count=%d varies=%v, want up to 6 and true", count, varies)
	}
}

func TestGroupsAPI_EveryoneSeesTheirOwnGroups(t *testing.T) {
	g := newGroupLab(t)
	bench := g.createGroup("Bench")
	g.createGroup("Equipment owners")
	g.addMember(bench.ID, "lab-reader")

	rec := g.reader.do(http.MethodGet, "/api/auth/me/groups", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("my groups: %d %s", rec.Code, rec.Body.String())
	}
	if got := decode[[]group.Ref](t, rec); !slices.Equal(got, []group.Ref{{ID: bench.ID, Name: "Bench"}}) {
		t.Errorf("my groups = %v", got)
	}
	if got := decode[[]group.Ref](t, g.auditor.do(http.MethodGet, "/api/auth/me/groups", nil)); len(got) != 0 {
		t.Errorf("auditor groups = %v, want none", got)
	}
}

func (g *groupLab) listTitles(c *adminClient, query string) []string {
	g.t.Helper()
	rec := c.do(http.MethodGet, "/api/sops"+query, nil)
	if rec.Code != http.StatusOK {
		g.t.Fatalf("list SOPs%s: %d %s", query, rec.Code, rec.Body.String())
	}
	body := decode[struct {
		SOPs []struct {
			Title string `json:"title"`
		} `json:"sops"`
		Total int `json:"total"`
	}](g.t, rec)
	titles := make([]string, 0, len(body.SOPs))
	for _, s := range body.SOPs {
		titles = append(titles, s.Title)
	}
	if body.Total != len(titles) {
		g.t.Fatalf("list SOPs%s: total %d, rows %d", query, body.Total, len(titles))
	}
	slices.Sort(titles)
	return titles
}

func (g *groupLab) listIDs(c *adminClient, query string) []string {
	g.t.Helper()
	rec := c.do(http.MethodGet, "/api/sops"+query, nil)
	if rec.Code != http.StatusOK {
		g.t.Fatalf("list SOPs%s: %d %s", query, rec.Code, rec.Body.String())
	}
	body := decode[struct {
		SOPs []struct {
			ID string `json:"id"`
		} `json:"sops"`
	}](g.t, rec)
	ids := []string{}
	for _, s := range body.SOPs {
		ids = append(ids, s.ID)
	}
	slices.Sort(ids)
	return ids
}

// pendingIDs is what the dashboard counts: required rows whose current
// published version the user has not signed.
func (g *groupLab) pendingIDs(c *adminClient) []string {
	g.t.Helper()
	ids := []string{}
	for id, row := range g.myStatus(c) {
		if row.Required && !row.HasSignedLatest {
			ids = append(ids, id)
		}
	}
	slices.Sort(ids)
	return ids
}

func TestGroupsAPI_RequiredForMeListsWhatTheUserStillHasToSign(t *testing.T) {
	g := newGroupLab(t)
	member := client(t, g.env, "lab-member", "member@lab.local", auth.RoleViewer, 200)
	spill, v := g.draft("Chemical Spill Response")
	g.promote(spill, v)
	g.approve(spill, v)
	g.draft("Glycerol Stock Preparation") // never published: no one owes it yet

	owners := g.createGroup("Equipment owners")
	g.addMember(owners.ID, "lab-member")
	g.addMember(owners.ID, "lab-auditor")
	if code := g.setSOPGroups(g.admin, g.sopID, owners.ID); code != http.StatusOK {
		t.Fatalf("set SOP groups: %d", code)
	}

	const required = "?required_for_me=true"
	if got, want := g.listTitles(g.reader, required), []string{"Chemical Spill Response"}; !slices.Equal(got, want) {
		t.Errorf("reader outside the group: %v, want %v", got, want)
	}
	if got, want := g.listTitles(member, required), []string{"Autoclave Operation", "Chemical Spill Response"}; !slices.Equal(got, want) {
		t.Errorf("group member: %v, want %v", got, want)
	}
	if got := g.listTitles(g.auditor, required); len(got) != 0 {
		t.Errorf("auditor, though a member, owes nothing: %v", got)
	}

	// Signing the current version takes an SOP off the list, as it does off the dashboard.
	if rec := g.reader.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/add-reader", spill, v), nil); rec.Code != http.StatusOK && rec.Code != http.StatusCreated {
		t.Fatalf("reader signs: %d %s", rec.Code, rec.Body.String())
	}
	if got := g.listTitles(g.reader, required); len(got) != 0 {
		t.Errorf("reader who signed everything: %v, want nothing left", got)
	}

	// For everyone, the filter is exactly what the dashboard counts as pending.
	for name, c := range map[string]*adminClient{
		"reader": g.reader, "member": member, "auditor": g.auditor,
		"approver": g.approver, "editor": g.editor, "admin": g.admin,
	} {
		if got, want := g.listIDs(c, required), g.pendingIDs(c); !slices.Equal(got, want) {
			t.Errorf("%s: required for me = %v, dashboard pending = %v", name, got, want)
		}
	}

	// The filter narrows the list; without it everyone still sees every SOP.
	if got := g.listTitles(g.reader, ""); len(got) != 3 {
		t.Errorf("reader without the filter: %v, want all three SOPs", got)
	}
}

// Writing or approving a version is not reading it as published: the author
// and the approver still owe a reader signature, and the dashboard, "Required
// for me" and coverage all say so until they give it.
func TestGroupsAPI_AuthorAndApproverStillOweAReaderSignature(t *testing.T) {
	g := newGroupLab(t)
	const required = "?required_for_me=true"

	for name, c := range map[string]*adminClient{"author": g.editor, "approver": g.approver} {
		if row := g.myStatus(c)[g.sopID]; row.HasSignedLatest {
			t.Errorf("%s before a reader signature: has_signed_latest = true, want false", name)
		}
		if got := g.listIDs(c, required); !slices.Equal(got, []string{g.sopID}) {
			t.Errorf("%s before a reader signature: required for me = %v, want [%s]", name, got, g.sopID)
		}
	}
	if got := ids(g.coverage().Unsigned); !slices.Contains(got, "lab-editor") || !slices.Contains(got, "lab-approver") {
		t.Errorf("coverage unsigned = %v, want the author and the approver in it", got)
	}

	if rec := g.approver.do(http.MethodPost, fmt.Sprintf("/api/sops/%s/versions/%s/add-reader", g.sopID, g.versionID), nil); rec.Code != http.StatusOK && rec.Code != http.StatusCreated {
		t.Fatalf("approver signs as reader: %d %s", rec.Code, rec.Body.String())
	}
	if !g.myStatus(g.approver)[g.sopID].HasSignedLatest {
		t.Error("approver after a reader signature: has_signed_latest = false, want true")
	}
	if got := g.listIDs(g.approver, required); len(got) != 0 {
		t.Errorf("approver after a reader signature: required for me = %v, want nothing", got)
	}
	if got := ids(g.coverage().Signed); !slices.Equal(got, []string{"lab-approver"}) {
		t.Errorf("coverage signed = %v, want [lab-approver]", got)
	}
}

func TestGroupsAPI_SignersTellApproversWhoWouldOwe(t *testing.T) {
	g := newGroupLab(t)
	owners := g.createGroup("Equipment owners")
	g.addMember(owners.ID, "lab-approver")
	g.addMember(owners.ID, "lab-auditor") // a member, but auditors never owe
	empty := g.createGroup("Nobody yet")

	if rec := g.editor.do(http.MethodGet, "/api/groups/signers", nil); rec.Code != http.StatusForbidden {
		t.Errorf("editor: %d, want 403", rec.Code)
	}

	rec := g.approver.do(http.MethodGet, "/api/groups/signers", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("approver: %d %s", rec.Code, rec.Body.String())
	}
	body := decode[struct {
		AllReaders int                 `json:"all_readers"`
		Groups     map[string][]string `json:"groups"`
	}](t, rec)

	users, err := g.env.AuthService.ListUsers()
	if err != nil {
		t.Fatalf("list users: %v", err)
	}
	wantAll := 0
	for _, u := range users {
		if group.CanSign(u) {
			wantAll++
		}
	}
	if body.AllReaders != wantAll {
		t.Errorf("all_readers = %d, want %d", body.AllReaders, wantAll)
	}
	if got := body.Groups[owners.ID]; !slices.Equal(got, []string{"lab-approver"}) {
		t.Errorf("owners signers = %v, want [lab-approver]", got)
	}
	if got, ok := body.Groups[empty.ID]; !ok || len(got) != 0 {
		t.Errorf("empty group = %v (listed %v), want listed with no one", got, ok)
	}
}
