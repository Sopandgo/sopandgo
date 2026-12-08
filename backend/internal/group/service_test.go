package group_test

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/group"
	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

func mustCreate(t *testing.T, env *testenv.Env, name string) group.Group {
	t.Helper()
	admin := "admin"
	g, err := env.Groups.Create(name, "", &admin)
	if err != nil {
		t.Fatalf("create %q: %v", name, err)
	}
	return g
}

func TestRequiredReaders_SOPWhoseGroupsAreEmptyIsOwedByNoOne(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"
	empty := mustCreate(t, env, "Visiting researchers")

	if err := env.Groups.SetSOPGroups(sopID, []string{empty.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}
	if got := requiredIDs(t, env, sopID); len(got) != 0 {
		t.Fatalf("empty group: required readers = %v, want none", got)
	}

	// Clearing the groups puts the SOP back on every reader.
	if err := env.Groups.SetSOPGroups(sopID, nil, &admin); err != nil {
		t.Fatalf("clear SOP groups: %v", err)
	}
	if got, want := requiredIDs(t, env, sopID), []string{"admin", "approver", "viewer"}; !slices.Equal(got, want) {
		t.Fatalf("no groups again: required readers = %v, want %v", got, want)
	}
}

func TestRequiredReaders_MembershipChangesApplyAtOnce(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"
	bench := mustCreate(t, env, "Bench")
	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}

	if err := env.Groups.AddMember(bench.ID, "viewer", &admin); err != nil {
		t.Fatalf("add member: %v", err)
	}
	if got := requiredIDs(t, env, sopID); !slices.Equal(got, []string{"viewer"}) {
		t.Fatalf("after joining: required readers = %v, want [viewer]", got)
	}

	if err := env.Groups.RemoveMember(bench.ID, "viewer", &admin); err != nil {
		t.Fatalf("remove member: %v", err)
	}
	if got := requiredIDs(t, env, sopID); len(got) != 0 {
		t.Fatalf("after leaving: required readers = %v, want none", got)
	}
}

func TestCreate_NamesAreUniqueRegardlessOfCase(t *testing.T) {
	env := testenv.New(t)
	lab(t, env)
	admin := "admin"
	mustCreate(t, env, "Ärzte")

	for _, name := range []string{"ärzte", "  ÄRZTE  "} {
		_, err := env.Groups.Create(name, "", &admin)
		if !errors.Is(err, group.ErrNameTaken) || !errors.Is(err, errkind.Conflict) {
			t.Errorf("create %q: err = %v, want a name-taken conflict", name, err)
		}
	}

	// Full case folding: SQLite's NOCASE and strings.ToLower both miss these.
	mustCreate(t, env, "Straße")
	if _, err := env.Groups.Create("STRASSE", "", &admin); !errors.Is(err, group.ErrNameTaken) {
		t.Errorf("create %q: err = %v, want ErrNameTaken", "STRASSE", err)
	}

	other := mustCreate(t, env, "Cell culture")
	if _, err := env.Groups.Update(other.ID, "ÄRZTE", "", &admin); !errors.Is(err, group.ErrNameTaken) {
		t.Errorf("rename onto a taken name: err = %v, want ErrNameTaken", err)
	}
	// Changing only the case of a group's own name is a rename, not a clash.
	if g, err := env.Groups.Update(other.ID, "Cell Culture", "BSL-2 room", &admin); err != nil || g.Name != "Cell Culture" || g.Description != "BSL-2 room" {
		t.Errorf("recase own name: got %+v, %v", g, err)
	}
}

func TestCreate_RejectsBlankAndOverlongNames(t *testing.T) {
	env := testenv.New(t)
	lab(t, env)
	admin := "admin"
	for _, name := range []string{"", "   ", strings.Repeat("ä", group.MaxNameLength+1)} {
		if _, err := env.Groups.Create(name, "", &admin); !errors.Is(err, errkind.Invalid) {
			t.Errorf("create %q: err = %v, want invalid", name, err)
		}
	}
	if _, err := env.Groups.Create(strings.Repeat("ä", group.MaxNameLength), "", &admin); err != nil {
		t.Errorf("a name of exactly %d characters: %v", group.MaxNameLength, err)
	}
}

func TestDelete_IsRefusedWhileAnSOPInUseHasTheGroup(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"
	bench := mustCreate(t, env, "Bench")
	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}

	err := env.Groups.Delete(bench.ID, &admin)
	var inUse *group.InUseError
	if !errors.As(err, &inUse) || !errors.Is(err, errkind.Conflict) {
		t.Fatalf("delete: err = %v, want an InUseError conflict", err)
	}
	if len(inUse.SOPs) != 1 || inUse.SOPs[0].ID != sopID || inUse.SOPs[0].Title != "Chemical Spill Response" {
		t.Fatalf("blocking SOPs = %+v, want the spill SOP", inUse.SOPs)
	}
	if _, err := env.Groups.Get(bench.ID); err != nil {
		t.Fatalf("the group should still exist: %v", err)
	}
}

func TestDelete_ArchivedSOPsLoseTheGroupAndTheAuditEventNamesThem(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"
	bench := mustCreate(t, env, "Bench")
	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}
	if err := env.SOPService.ArchiveSOP(sopID, admin, "Replaced"); err != nil {
		t.Fatalf("archive: %v", err)
	}

	// The SOP still has the group, but no one signs an archived SOP.
	if g, err := env.Groups.Get(bench.ID); err != nil || g.SOPCount != 1 || g.SOPsInUse != 0 {
		t.Fatalf("archived: group = %+v, %v; want sop_count 1, sops_in_use 0", g, err)
	}

	if err := env.Groups.Delete(bench.ID, &admin); err != nil {
		t.Fatalf("delete: %v", err)
	}
	if _, err := env.Groups.Get(bench.ID); !errors.Is(err, group.ErrNotFound) {
		t.Fatalf("get after delete: err = %v, want ErrNotFound", err)
	}
	if refs, err := env.Groups.GroupsOfSOP(sopID); err != nil || len(refs) != 0 {
		t.Fatalf("archived SOP's groups = %v, %v; want none", refs, err)
	}

	var payload struct {
		Name         string         `json:"name"`
		ArchivedSOPs []group.SOPRef `json:"archived_sops"`
	}
	lastPayload(t, env, audit.EventGroupDeleted, &payload)
	if payload.Name != "Bench" || len(payload.ArchivedSOPs) != 1 || payload.ArchivedSOPs[0].ID != sopID {
		t.Fatalf("group_deleted payload = %+v", payload)
	}
}

func TestAudit_MembershipAndSOPGroupChangesAreLogged(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"
	bench := mustCreate(t, env, "Bench")
	owners := mustCreate(t, env, "Equipment owners")

	if err := env.Groups.AddMember(bench.ID, "viewer", &admin); err != nil {
		t.Fatal(err)
	}
	// Adding someone twice changes nothing and logs nothing.
	if err := env.Groups.AddMember(bench.ID, "viewer", &admin); err != nil {
		t.Fatal(err)
	}
	if err := env.Groups.RemoveMember(bench.ID, "viewer", &admin); err != nil {
		t.Fatal(err)
	}
	if got := countEvents(t, env, audit.EventGroupMemberAdded); got != 1 {
		t.Errorf("group_member_added events = %d, want 1", got)
	}
	var member struct {
		GroupName string `json:"group_name"`
		UserID    string `json:"user_id"`
	}
	lastPayload(t, env, audit.EventGroupMemberRemoved, &member)
	if member.GroupName != "Bench" || member.UserID != "viewer" {
		t.Errorf("group_member_removed payload = %+v", member)
	}

	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID}, &admin); err != nil {
		t.Fatal(err)
	}
	if err := env.Groups.SetSOPGroups(sopID, []string{owners.ID, bench.ID}, &admin); err != nil {
		t.Fatal(err)
	}
	// The same set again is not a change.
	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID, owners.ID}, &admin); err != nil {
		t.Fatal(err)
	}
	if got := countEvents(t, env, audit.EventSOPGroupsChanged); got != 2 {
		t.Errorf("sop_groups_changed events = %d, want 2", got)
	}

	// A later rename does not rewrite what the entry says.
	if _, err := env.Groups.Update(bench.ID, "Molecular Biology bench", "", &admin); err != nil {
		t.Fatal(err)
	}
	var change struct {
		Before []group.Ref `json:"before"`
		After  []group.Ref `json:"after"`
	}
	lastPayload(t, env, audit.EventSOPGroupsChanged, &change)
	if want := []group.Ref{{ID: bench.ID, Name: "Bench"}}; !slices.Equal(change.Before, want) {
		t.Errorf("before = %v, want %v", change.Before, want)
	}
	if want := []group.Ref{{ID: bench.ID, Name: "Bench"}, {ID: owners.ID, Name: "Equipment owners"}}; !slices.Equal(change.After, want) {
		t.Errorf("after = %v, want %v", change.After, want)
	}
	var renamed struct {
		OldName string `json:"old_name"`
		NewName string `json:"new_name"`
	}
	lastPayload(t, env, audit.EventGroupUpdated, &renamed)
	if renamed.OldName != "Bench" || renamed.NewName != "Molecular Biology bench" {
		t.Errorf("group_updated payload = %+v", renamed)
	}
}

func TestSetSOPGroups_RejectsUnknownGroupsAndSOPs(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"
	bench := mustCreate(t, env, "Bench")

	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID, "nope"}, &admin); !errors.Is(err, errkind.Invalid) {
		t.Errorf("unknown group: err = %v, want invalid", err)
	}
	if refs, _ := env.Groups.GroupsOfSOP(sopID); len(refs) != 0 {
		t.Errorf("a refused change must not assign anything, got %v", refs)
	}
	if err := env.Groups.SetSOPGroups("missing", []string{bench.ID}, &admin); !errors.Is(err, errkind.NotFound) {
		t.Errorf("unknown SOP: err = %v, want not found", err)
	}
	if err := env.Groups.AddMember(bench.ID, "ghost", &admin); !errors.Is(err, errkind.NotFound) {
		t.Errorf("unknown user: err = %v, want not found", err)
	}
}

func events(t *testing.T, env *testenv.Env, eventType string) []audit.AuditEventWithVerification {
	t.Helper()
	list, _, err := env.AuditLogger.List(1000, 0, audit.ListFilters{EventType: eventType})
	if err != nil {
		t.Fatalf("list audit events: %v", err)
	}
	return list
}

func countEvents(t *testing.T, env *testenv.Env, eventType string) int {
	t.Helper()
	return len(events(t, env, eventType))
}

// lastPayload decodes the payload of the newest eventType event into out.
func lastPayload(t *testing.T, env *testenv.Env, eventType string, out any) {
	t.Helper()
	list := events(t, env, eventType)
	if len(list) == 0 {
		t.Fatalf("no %s event", eventType)
	}
	if err := json.Unmarshal([]byte(list[0].Payload), out); err != nil {
		t.Fatalf("decode %s payload: %v", eventType, err)
	}
}
