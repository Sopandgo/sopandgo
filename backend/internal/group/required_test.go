package group_test

import (
	"slices"
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

// lab seeds a viewer, an approver, an auditor and a deactivated viewer, and
// one SOP. It returns the SOP's id.
func lab(t *testing.T, env *testenv.Env) string {
	t.Helper()
	env.SeedTestUser(t, "admin", "admin@lab.test", "admin")
	env.SeedTestUser(t, "viewer", "viewer@lab.test", "viewer")
	env.SeedTestUser(t, "approver", "approver@lab.test", "approver")
	env.SeedTestUser(t, "auditor", "auditor@lab.test", "auditor")
	env.SeedTestUser(t, "former", "former@lab.test", "viewer")
	admin := "admin"
	if err := env.AuthService.SetUserActiveStatus("former", false, &admin); err != nil {
		t.Fatalf("deactivate: %v", err)
	}
	sopID, err := env.SOPService.RegisterSOP("Chemical Spill Response", &admin)
	if err != nil {
		t.Fatalf("register SOP: %v", err)
	}
	return sopID
}

func requiredIDs(t *testing.T, env *testenv.Env, sopID string) []string {
	t.Helper()
	users, err := env.AuthService.ListUsers()
	if err != nil {
		t.Fatalf("list users: %v", err)
	}
	got, err := env.Groups.RequiredReaders(sopID, users)
	if err != nil {
		t.Fatalf("RequiredReaders: %v", err)
	}
	ids := make([]string, 0, len(got))
	for _, u := range got {
		ids = append(ids, u.ID)
	}
	slices.Sort(ids)
	return ids
}

func TestRequiredReaders_SOPWithoutGroupsIsOwedByEveryActiveReader(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)

	got := requiredIDs(t, env, sopID)

	want := []string{"admin", "approver", "viewer"}
	if !slices.Equal(got, want) {
		t.Fatalf("required readers = %v, want %v", got, want)
	}
}

func TestRequiredReaders_SOPWithGroupsIsOwedOnlyByMembersWhoCanSign(t *testing.T) {
	env := testenv.New(t)
	sopID := lab(t, env)
	admin := "admin"

	bench, err := env.Groups.Create("Molecular Biology bench", "", &admin)
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	owners, err := env.Groups.Create("Equipment owners", "", &admin)
	if err != nil {
		t.Fatalf("create group: %v", err)
	}
	for _, m := range []struct{ group, user string }{
		{bench.ID, "viewer"},
		{bench.ID, "auditor"},
		{bench.ID, "former"},
		{owners.ID, "viewer"},
		{owners.ID, "approver"},
	} {
		if err := env.Groups.AddMember(m.group, m.user, &admin); err != nil {
			t.Fatalf("add %s: %v", m.user, err)
		}
	}

	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}
	if got, want := requiredIDs(t, env, sopID), []string{"viewer"}; !slices.Equal(got, want) {
		t.Fatalf("one group: required readers = %v, want %v", got, want)
	}

	if err := env.Groups.SetSOPGroups(sopID, []string{bench.ID, owners.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}
	if got, want := requiredIDs(t, env, sopID), []string{"approver", "viewer"}; !slices.Equal(got, want) {
		t.Fatalf("two groups: required readers = %v, want %v", got, want)
	}
}
