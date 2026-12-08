package group

import (
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/errkind"
	"github.com/sopandgo/sopandgo/backend/internal/storage"
	"golang.org/x/text/cases"
)

// MaxNameLength and MaxDescriptionLength are in characters.
const (
	MaxNameLength        = 80
	MaxDescriptionLength = 500
)

// Group is a set of people who owe signatures on the SOPs it is assigned to.
type Group struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	CreatedAt   string `json:"created_at"`
	UpdatedAt   string `json:"updated_at"`
	MemberCount int    `json:"member_count"`
	SOPCount    int    `json:"sop_count"`
	// SOPsInUse counts the group's SOPs that are not archived: the ones whose
	// signatures it decides today.
	SOPsInUse int `json:"sops_in_use"`
}

// Ref names a group.
type Ref struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

// SOPRef names an SOP that uses a group.
type SOPRef struct {
	ID       string `json:"id"`
	Title    string `json:"title"`
	Archived bool   `json:"archived"`
}

// Member is one person in a group. CanSign is false for auditors and
// deactivated accounts: they stay members but owe nothing.
type Member struct {
	UserID      string `json:"user_id"`
	DisplayName string `json:"display_name"`
	Email       string `json:"email"`
	Role        string `json:"role"`
	IsActive    bool   `json:"is_active"`
	CanSign     bool   `json:"can_sign"`
}

var (
	// ErrNameTaken: another group has this name, ignoring case.
	ErrNameTaken = errkind.New(errkind.Conflict, "a group with this name already exists")
	// ErrNotFound: the group does not exist.
	ErrNotFound = errkind.New(errkind.NotFound, "group not found")
	// ErrUserNotFound: the user does not exist.
	ErrUserNotFound = errkind.New(errkind.NotFound, "user not found")
	// ErrSOPNotFound: the SOP does not exist.
	ErrSOPNotFound = errkind.New(errkind.NotFound, "SOP not found")
)

// InUseError refuses to delete a group that an SOP in use still has. SOPs
// lists them. It is a conflict.
type InUseError struct {
	SOPs []SOPRef
}

func (e *InUseError) Error() string {
	return fmt.Sprintf("the group is assigned to %d SOP(s) in use", len(e.SOPs))
}

// Is makes errors.Is(err, errkind.Conflict) true.
func (e *InUseError) Is(target error) bool { return target == errkind.Conflict }

func now() string { return time.Now().UTC().Format(time.RFC3339Nano) }

// nameKey folds a name for the uniqueness check.
// nameKey folds case the Unicode way (ß and SS, final sigma), which SQLite's
// NOCASE does not.
func nameKey(name string) string { return cases.Fold().String(name) }

func cleanFields(name, description string) (string, string, error) {
	name = strings.TrimSpace(name)
	description = strings.TrimSpace(description)
	if name == "" {
		return "", "", errkind.New(errkind.Invalid, "group name is required")
	}
	if utf8.RuneCountInString(name) > MaxNameLength {
		return "", "", errkind.New(errkind.Invalid, "group name is longer than %d characters", MaxNameLength)
	}
	if utf8.RuneCountInString(description) > MaxDescriptionLength {
		return "", "", errkind.New(errkind.Invalid, "group description is longer than %d characters", MaxDescriptionLength)
	}
	return name, description, nil
}

// Create adds a group. Names are unique regardless of case.
func (s *Service) Create(name, description string, actorUserID *string) (Group, error) {
	name, description, err := cleanFields(name, description)
	if err != nil {
		return Group{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Group{}, err
	}
	defer tx.Rollback()

	g := Group{ID: uuid.NewString(), Name: name, Description: description, CreatedAt: now()}
	g.UpdatedAt = g.CreatedAt
	_, err = tx.Exec(`INSERT INTO groups (id, name, name_key, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`,
		g.ID, g.Name, nameKey(g.Name), g.Description, g.CreatedAt, g.UpdatedAt)
	if storage.IsUniqueViolation(err) {
		return Group{}, ErrNameTaken
	}
	if err != nil {
		return Group{}, fmt.Errorf("create group: %w", err)
	}
	if err := s.auditLogger.Log(tx, audit.EventGroupCreated, audit.EntityGroup, g.ID, actorUserID, map[string]string{
		"name":        g.Name,
		"description": g.Description,
	}); err != nil {
		return Group{}, fmt.Errorf("audit log failed: %w", err)
	}
	return g, tx.Commit()
}

// Update renames a group or changes its description.
func (s *Service) Update(id, name, description string, actorUserID *string) (Group, error) {
	name, description, err := cleanFields(name, description)
	if err != nil {
		return Group{}, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return Group{}, err
	}
	defer tx.Rollback()

	old, err := getGroup(tx, id)
	if err != nil {
		return Group{}, err
	}
	if old.Name == name && old.Description == description {
		return old, nil
	}
	updated := now()
	_, err = tx.Exec(`UPDATE groups SET name = ?, name_key = ?, description = ?, updated_at = ? WHERE id = ?`,
		name, nameKey(name), description, updated, id)
	if storage.IsUniqueViolation(err) {
		return Group{}, ErrNameTaken
	}
	if err != nil {
		return Group{}, fmt.Errorf("update group: %w", err)
	}
	if err := s.auditLogger.Log(tx, audit.EventGroupUpdated, audit.EntityGroup, id, actorUserID, map[string]string{
		"old_name":        old.Name,
		"new_name":        name,
		"old_description": old.Description,
		"new_description": description,
	}); err != nil {
		return Group{}, fmt.Errorf("audit log failed: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return Group{}, err
	}
	return s.Get(id)
}

// Delete removes a group. It is refused with an *InUseError while an SOP that
// is not archived has the group. Archived SOPs lose it; the audit event names
// them, and an approver who unarchives one sees its groups.
func (s *Service) Delete(id string, actorUserID *string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	g, err := getGroup(tx, id)
	if err != nil {
		return err
	}
	sops, err := sopsOfGroup(tx, id)
	if err != nil {
		return err
	}
	var inUse []SOPRef
	archived := []SOPRef{}
	for _, sop := range sops {
		if sop.Archived {
			archived = append(archived, sop)
		} else {
			inUse = append(inUse, sop)
		}
	}
	if len(inUse) > 0 {
		return &InUseError{SOPs: inUse}
	}
	// group_members and sop_groups rows go with the group (ON DELETE CASCADE).
	if _, err := tx.Exec(`DELETE FROM groups WHERE id = ?`, id); err != nil {
		return fmt.Errorf("delete group: %w", err)
	}
	if err := s.auditLogger.Log(tx, audit.EventGroupDeleted, audit.EntityGroup, id, actorUserID, map[string]any{
		"name":          g.Name,
		"archived_sops": archived,
	}); err != nil {
		return fmt.Errorf("audit log failed: %w", err)
	}
	return tx.Commit()
}

// Get returns one group with its counts.
func (s *Service) Get(id string) (Group, error) {
	return getGroup(s.db, id)
}

// List returns every group by name, with member and SOP counts.
func (s *Service) List() ([]Group, error) {
	rows, err := s.db.Query(groupSelect + ` ORDER BY g.name_key`)
	if err != nil {
		return nil, fmt.Errorf("list groups: %w", err)
	}
	defer rows.Close()
	out := []Group{}
	for rows.Next() {
		g, err := scanGroup(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, g)
	}
	return out, rows.Err()
}

// Members lists a group's members by name.
func (s *Service) Members(groupID string) ([]Member, error) {
	if _, err := getGroup(s.db, groupID); err != nil {
		return nil, err
	}
	rows, err := s.db.Query(`
		SELECT u.id, u.display_name, u.email, u.role_id, u.is_active
		FROM group_members m JOIN users u ON u.id = m.user_id
		WHERE m.group_id = ?
		ORDER BY u.display_name COLLATE NOCASE, u.email`, groupID)
	if err != nil {
		return nil, fmt.Errorf("list members: %w", err)
	}
	defer rows.Close()
	out := []Member{}
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.UserID, &m.DisplayName, &m.Email, &m.Role, &m.IsActive); err != nil {
			return nil, err
		}
		m.CanSign = canSignRole(m.Role, m.IsActive)
		out = append(out, m)
	}
	return out, rows.Err()
}

// AddMember puts a user in a group. Adding someone already in it does nothing.
func (s *Service) AddMember(groupID, userID string, actorUserID *string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	g, err := getGroup(tx, groupID)
	if err != nil {
		return err
	}
	name, err := userName(tx, userID)
	if err != nil {
		return err
	}
	res, err := tx.Exec(`INSERT OR IGNORE INTO group_members (group_id, user_id, created_at) VALUES (?, ?, ?)`, groupID, userID, now())
	if err != nil {
		return fmt.Errorf("add member: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	if err := s.auditLogger.Log(tx, audit.EventGroupMemberAdded, audit.EntityGroup, groupID, actorUserID, map[string]string{
		"group_name":   g.Name,
		"user_id":      userID,
		"display_name": name,
	}); err != nil {
		return fmt.Errorf("audit log failed: %w", err)
	}
	return tx.Commit()
}

// RemoveMember takes a user out of a group. Signatures they gave stay.
// Removing someone who is not in it does nothing.
func (s *Service) RemoveMember(groupID, userID string, actorUserID *string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	g, err := getGroup(tx, groupID)
	if err != nil {
		return err
	}
	name, err := userName(tx, userID)
	if err != nil {
		return err
	}
	res, err := tx.Exec(`DELETE FROM group_members WHERE group_id = ? AND user_id = ?`, groupID, userID)
	if err != nil {
		return fmt.Errorf("remove member: %w", err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	if err := s.auditLogger.Log(tx, audit.EventGroupMemberRemoved, audit.EntityGroup, groupID, actorUserID, map[string]string{
		"group_name":   g.Name,
		"user_id":      userID,
		"display_name": name,
	}); err != nil {
		return fmt.Errorf("audit log failed: %w", err)
	}
	return tx.Commit()
}

// GroupsOfUser lists the groups a user is in, by name.
func (s *Service) GroupsOfUser(userID string) ([]Ref, error) {
	return queryRefs(s.db, `
		SELECT g.id, g.name FROM group_members m JOIN groups g ON g.id = m.group_id
		WHERE m.user_id = ? ORDER BY g.name_key`, userID)
}

// GroupsByUser maps every user who is in a group to their groups, by name.
func (s *Service) GroupsByUser() (map[string][]Ref, error) {
	return refsByKey(s.db, `
		SELECT m.user_id, g.id, g.name FROM group_members m JOIN groups g ON g.id = m.group_id
		ORDER BY g.name_key`)
}

// GroupsOfSOP lists an SOP's groups, by name. None means every reader owes a
// signature.
func (s *Service) GroupsOfSOP(sopID string) ([]Ref, error) {
	return queryRefs(s.db, `
		SELECT g.id, g.name FROM sop_groups sg JOIN groups g ON g.id = sg.group_id
		WHERE sg.sop_id = ? ORDER BY g.name_key`, sopID)
}

// GroupsBySOP maps every SOP that has groups to them, by name.
func (s *Service) GroupsBySOP() (map[string][]Ref, error) {
	return refsByKey(s.db, `
		SELECT sg.sop_id, g.id, g.name FROM sop_groups sg JOIN groups g ON g.id = sg.group_id
		ORDER BY g.name_key`)
}

// SetSOPGroups replaces an SOP's groups. An empty list puts the SOP back on
// "every reader owes a signature". The change applies at once and is not
// versioned; the audit event keeps the names before and after.
func (s *Service) SetSOPGroups(sopID string, groupIDs []string, actorUserID *string) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var exists bool
	if err := tx.QueryRow(`SELECT EXISTS (SELECT 1 FROM sops WHERE id = ?)`, sopID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrSOPNotFound
	}

	after := []Ref{}
	seen := map[string]bool{}
	for _, id := range groupIDs {
		if seen[id] {
			continue
		}
		seen[id] = true
		g, err := getGroup(tx, id)
		if errors.Is(err, ErrNotFound) {
			return errkind.New(errkind.Invalid, "group %q does not exist", id)
		}
		if err != nil {
			return err
		}
		after = append(after, Ref{ID: g.ID, Name: g.Name})
	}
	slices.SortFunc(after, func(a, b Ref) int { return strings.Compare(nameKey(a.Name), nameKey(b.Name)) })

	before, err := queryRefs(tx, `
		SELECT g.id, g.name FROM sop_groups sg JOIN groups g ON g.id = sg.group_id
		WHERE sg.sop_id = ? ORDER BY g.name_key`, sopID)
	if err != nil {
		return err
	}
	if slices.Equal(before, after) {
		return nil
	}

	if _, err := tx.Exec(`DELETE FROM sop_groups WHERE sop_id = ?`, sopID); err != nil {
		return fmt.Errorf("clear SOP groups: %w", err)
	}
	at := now()
	for _, g := range after {
		if _, err := tx.Exec(`INSERT INTO sop_groups (sop_id, group_id, created_at) VALUES (?, ?, ?)`, sopID, g.ID, at); err != nil {
			return fmt.Errorf("assign group: %w", err)
		}
	}
	if err := s.auditLogger.Log(tx, audit.EventSOPGroupsChanged, audit.EntitySOP, sopID, actorUserID, map[string]any{
		"before": before,
		"after":  after,
	}); err != nil {
		return fmt.Errorf("audit log failed: %w", err)
	}
	return tx.Commit()
}

// SOPsOfGroup lists the SOPs that have a group, by title.
func (s *Service) SOPsOfGroup(groupID string) ([]SOPRef, error) {
	if _, err := getGroup(s.db, groupID); err != nil {
		return nil, err
	}
	return sopsOfGroup(s.db, groupID)
}

const groupSelect = `
	SELECT g.id, g.name, g.description, g.created_at, g.updated_at,
		(SELECT COUNT(*) FROM group_members m WHERE m.group_id = g.id),
		(SELECT COUNT(*) FROM sop_groups sg WHERE sg.group_id = g.id),
		(SELECT COUNT(*) FROM sop_groups sg JOIN sops s ON s.id = sg.sop_id
			WHERE sg.group_id = g.id AND s.archived_at IS NULL)
	FROM groups g`

type scanner interface{ Scan(dest ...any) error }

func scanGroup(row scanner) (Group, error) {
	var g Group
	err := row.Scan(&g.ID, &g.Name, &g.Description, &g.CreatedAt, &g.UpdatedAt, &g.MemberCount, &g.SOPCount, &g.SOPsInUse)
	return g, err
}

func getGroup(db audit.DBTX, id string) (Group, error) {
	g, err := scanGroup(db.QueryRow(groupSelect+` WHERE g.id = ?`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return Group{}, ErrNotFound
	}
	if err != nil {
		return Group{}, fmt.Errorf("get group: %w", err)
	}
	return g, nil
}

func userName(db audit.DBTX, userID string) (string, error) {
	var name string
	err := db.QueryRow(`SELECT display_name FROM users WHERE id = ?`, userID).Scan(&name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrUserNotFound
	}
	return name, err
}

func sopsOfGroup(db audit.DBTX, groupID string) ([]SOPRef, error) {
	rows, err := db.Query(`
		SELECT s.id, s.title, s.archived_at IS NOT NULL
		FROM sop_groups sg JOIN sops s ON s.id = sg.sop_id
		WHERE sg.group_id = ? ORDER BY s.title COLLATE NOCASE`, groupID)
	if err != nil {
		return nil, fmt.Errorf("list SOPs of group: %w", err)
	}
	defer rows.Close()
	out := []SOPRef{}
	for rows.Next() {
		var r SOPRef
		if err := rows.Scan(&r.ID, &r.Title, &r.Archived); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func queryRefs(db audit.DBTX, query string, args ...any) ([]Ref, error) {
	rows, err := db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Ref{}
	for rows.Next() {
		var r Ref
		if err := rows.Scan(&r.ID, &r.Name); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func refsByKey(db audit.DBTX, query string) (map[string][]Ref, error) {
	rows, err := db.Query(query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string][]Ref{}
	for rows.Next() {
		var key string
		var r Ref
		if err := rows.Scan(&key, &r.ID, &r.Name); err != nil {
			return nil, err
		}
		out[key] = append(out[key], r)
	}
	return out, rows.Err()
}
