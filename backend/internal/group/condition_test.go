package group_test

import (
	"testing"

	"github.com/sopandgo/sopandgo/backend/internal/group"
	"github.com/sopandgo/sopandgo/backend/internal/testenv"
)

// The SOP list filters in SQL; it must agree with Duties.Owes for every
// person and SOP, or "Required for me" and the dashboard would disagree.
func TestOwedCondition_AgreesWithOwes(t *testing.T) {
	env := testenv.New(t)
	noGroups := lab(t, env)
	admin := "admin"

	withGroup, err := env.SOPService.RegisterSOP("Autoclave Operation", &admin)
	if err != nil {
		t.Fatalf("register SOP: %v", err)
	}
	emptyGroup, err := env.SOPService.RegisterSOP("Pipette Check", &admin)
	if err != nil {
		t.Fatalf("register SOP: %v", err)
	}
	owners := mustCreate(t, env, "Equipment owners")
	nobody := mustCreate(t, env, "Nobody yet")
	for _, user := range []string{"viewer", "auditor", "former"} {
		if err := env.Groups.AddMember(owners.ID, user, &admin); err != nil {
			t.Fatalf("add member: %v", err)
		}
	}
	if err := env.Groups.SetSOPGroups(withGroup, []string{owners.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}
	if err := env.Groups.SetSOPGroups(emptyGroup, []string{nobody.ID}, &admin); err != nil {
		t.Fatalf("set SOP groups: %v", err)
	}

	duties, err := env.Groups.Duties()
	if err != nil {
		t.Fatalf("Duties: %v", err)
	}
	users, err := env.AuthService.ListUsers()
	if err != nil {
		t.Fatalf("list users: %v", err)
	}
	for _, u := range users {
		cond, args := group.OwedCondition("s.id", u)
		for _, sopID := range []string{noGroups, withGroup, emptyGroup} {
			var inSQL bool
			query := `SELECT EXISTS (SELECT 1 FROM sops s WHERE s.id = ? AND ` + cond + `)`
			if err := env.Store.DB.QueryRow(query, append([]any{sopID}, args...)...).Scan(&inSQL); err != nil {
				t.Fatalf("query: %v", err)
			}
			if want := duties.Owes(sopID, u); inSQL != want {
				t.Errorf("%s on %s: SQL says %v, Owes says %v", u.ID, sopID, inSQL, want)
			}
		}
	}
}
