package group

import (
	"fmt"
	"slices"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
)

// Duties is a snapshot of which groups each SOP has and who is in them. Load
// it once with Service.Duties and ask it about many SOPs or people.
type Duties struct {
	// sopGroups maps an SOP to its groups, by name.
	sopGroups map[string][]Ref
	// members maps a group to the set of its members.
	members map[string]map[string]bool
	// anyGroup is true once the instance has at least one group.
	anyGroup bool
}

// Duties loads the current groups, memberships and SOP assignments.
func (s *Service) Duties() (*Duties, error) {
	d := &Duties{members: map[string]map[string]bool{}}

	if err := s.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM groups)`).Scan(&d.anyGroup); err != nil {
		return nil, fmt.Errorf("check groups: %w", err)
	}

	sopGroups, err := s.GroupsBySOP()
	if err != nil {
		return nil, fmt.Errorf("list SOP groups: %w", err)
	}
	d.sopGroups = sopGroups

	rows, err := s.db.Query(`SELECT group_id, user_id FROM group_members`)
	if err != nil {
		return nil, fmt.Errorf("list group members: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var groupID, userID string
		if err := rows.Scan(&groupID, &userID); err != nil {
			return nil, err
		}
		if d.members[groupID] == nil {
			d.members[groupID] = map[string]bool{}
		}
		d.members[groupID][userID] = true
	}
	return d, rows.Err()
}

// CanSign reports whether u can owe a reader signature at all: an active
// account whose role signs as reader. Auditors and deactivated users never do.
func CanSign(u auth.User) bool {
	return canSignRole(u.Role, u.IsActive)
}

func canSignRole(role string, active bool) bool {
	return active && auth.HasPermission(role, auth.ScopeSOPSignReader)
}

// Owes reports whether u owes a reader signature on sopID.
//
// An SOP with no groups is owed by everyone who can sign. An SOP with groups
// is owed by the members of any of them; if they are all empty, by no one.
func (d *Duties) Owes(sopID string, u auth.User) bool {
	if !CanSign(u) {
		return false
	}
	groups := d.sopGroups[sopID]
	if len(groups) == 0 {
		return true
	}
	for _, g := range groups {
		if d.members[g.ID][u.ID] {
			return true
		}
	}
	return false
}

// OwedCondition is Owes as an SQL condition, for queries that filter many SOPs
// at once (the SOP list's "Required for me"). sopIDColumn names the column
// holding the SOP id, such as "s.id". Keep it in step with Owes:
// TestOwedCondition_AgreesWithOwes checks that they agree.
func OwedCondition(sopIDColumn string, u auth.User) (string, []any) {
	if !CanSign(u) {
		return "0", nil
	}
	return `(NOT EXISTS (SELECT 1 FROM sop_groups sg WHERE sg.sop_id = ` + sopIDColumn + `)
		OR EXISTS (SELECT 1 FROM sop_groups sg JOIN group_members gm ON gm.group_id = sg.group_id
			WHERE sg.sop_id = ` + sopIDColumn + ` AND gm.user_id = ?))`, []any{u.ID}
}

// RequiredReaders returns the users in users who owe a reader signature on
// sopID, in the order given.
func (d *Duties) RequiredReaders(sopID string, users []auth.User) []auth.User {
	out := make([]auth.User, 0, len(users))
	for _, u := range users {
		if d.Owes(sopID, u) {
			out = append(out, u)
		}
	}
	return out
}

// GroupsOf lists sopID's groups by name; none means every reader owes a
// signature.
func (d *Duties) GroupsOf(sopID string) []Ref {
	return append([]Ref{}, d.sopGroups[sopID]...)
}

// HasGroups reports whether sopID has at least one group.
func (d *Duties) HasGroups(sopID string) bool {
	return len(d.sopGroups[sopID]) > 0
}

// AnyGroup reports whether the instance has at least one group, used or not.
func (d *Duties) AnyGroup() bool {
	return d.anyGroup
}

// RequiredReaders returns the users in users who owe a reader signature on
// sopID. Use Duties instead when asking about many SOPs.
func (s *Service) RequiredReaders(sopID string, users []auth.User) ([]auth.User, error) {
	d, err := s.Duties()
	if err != nil {
		return nil, err
	}
	return d.RequiredReaders(sopID, users), nil
}

// Signers says who could owe a signature, so a picker can show how many
// people an SOP's groups will reach before they are saved: AllReaders for an
// SOP with no groups, else the union of the chosen groups' entries.
type Signers struct {
	// AllReaders counts everyone who can sign as a reader.
	AllReaders int `json:"all_readers"`
	// Groups maps every group to the ids of its members who can sign
	// (sorted; empty for a group no one in it can sign for).
	Groups map[string][]string `json:"groups"`
}

// Signers applies CanSign to users and to each group's members.
func (s *Service) Signers(users []auth.User) (Signers, error) {
	groups, err := s.List()
	if err != nil {
		return Signers{}, err
	}
	d, err := s.Duties()
	if err != nil {
		return Signers{}, err
	}
	out := Signers{Groups: make(map[string][]string, len(groups))}
	for _, g := range groups {
		out.Groups[g.ID] = []string{}
	}
	for _, u := range users {
		if !CanSign(u) {
			continue
		}
		out.AllReaders++
		for groupID, members := range d.members {
			if members[u.ID] {
				out.Groups[groupID] = append(out.Groups[groupID], u.ID)
			}
		}
	}
	for _, ids := range out.Groups {
		slices.Sort(ids)
	}
	return out, nil
}
