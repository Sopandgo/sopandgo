package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/group"
	"github.com/sopandgo/sopandgo/backend/internal/secrets"
	"github.com/sopandgo/sopandgo/backend/internal/sop"
	"github.com/sopandgo/sopandgo/backend/internal/storage"
	_ "modernc.org/sqlite"
)

// seedDemoEnabled reports whether demo users and the sample SOPs should be
// inserted. Only the value "true" (case-insensitive, surrounding space
// ignored) turns seeding on. Empty, unset or any other value means no seed.
func seedDemoEnabled(value string) bool {
	return strings.EqualFold(strings.TrimSpace(value), "true")
}

// demoMarker is the file a demo instance's data directory carries. Only a
// directory with this marker is ever wiped.
const demoMarker = ".demo-instance"

// settings holds the environment values the seeder decides on.
type settings struct {
	// SeedDemoData is SEED_DEMO_DATA as set, possibly empty.
	SeedDemoData string
	// DemoMode is DEMO_MODE as set, possibly empty.
	DemoMode string
}

// run decides whether to seed and seeds dataDir from sopsRoot. The container
// entrypoint always runs the seeder; this is the only place the decision is made.
//
// With DEMO_MODE=true, every start resets the instance: an empty directory is
// seeded, a directory with the demo marker is wiped and reseeded, and a
// directory with data but no marker is refused, so a real lab is never wiped.
// SEED_DEMO_DATA is ignored then: docker-compose.yml and .env.example ship it
// as false, and the marker, not that flag, is what protects a lab's data.
func run(cfg settings, dataDir, sopsRoot string) error {
	if !seedDemoEnabled(cfg.DemoMode) {
		if !seedDemoEnabled(cfg.SeedDemoData) {
			log.Println("SEED_DEMO_DATA is not true, skipping demo data")
			return nil
		}
		return seed(dataDir, sopsRoot, false)
	}

	if err := resetDemoDataDir(dataDir); err != nil {
		return err
	}
	// The marker goes first, so a seed that fails half-way is wiped at the next start.
	if err := os.WriteFile(filepath.Join(dataDir, demoMarker), []byte("SOPandGO demo instance: wiped and reseeded at every start.\n"), 0o644); err != nil {
		return fmt.Errorf("cannot write the demo marker: %w", err)
	}
	return seed(dataDir, sopsRoot, true)
}

// resetDemoDataDir leaves dataDir empty for a fresh demo seed. It wipes the
// directory only when it carries the demo marker, and refuses any other
// directory that holds something.
func resetDemoDataDir(dataDir string) error {
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return fmt.Errorf("cannot create data directory: %w", err)
	}
	entries, err := os.ReadDir(dataDir)
	if err != nil {
		return fmt.Errorf("cannot read data directory: %w", err)
	}
	if len(entries) == 0 {
		log.Println("DEMO_MODE: empty data directory, seeding the demo")
		return nil
	}
	if _, err := os.Stat(filepath.Join(dataDir, demoMarker)); err != nil {
		return fmt.Errorf("DEMO_MODE refuses to start: %s holds data but no %s marker. "+
			"Demo mode wipes its data directory at every start, so it only runs on an empty directory "+
			"or one it created itself. Point DATA_DIR at an empty directory, or turn DEMO_MODE off", dataDir, demoMarker)
	}

	log.Println("DEMO_MODE: wiping the demo data directory and reseeding")
	// Remove the contents, not the directory: in Docker it is a mount point.
	for _, e := range entries {
		if err := os.RemoveAll(filepath.Join(dataDir, e.Name())); err != nil {
			return fmt.Errorf("cannot wipe the demo data directory: %w", err)
		}
	}
	return nil
}

// Demo user keys, as used in sop.json ("read_by", "favorited_by").
const (
	userManager    = "manager"
	userQA         = "qa"
	userResearcher = "researcher"
	demoTag        = "Demo"
)

// withDemoTag returns tags with the Demo tag first. Manifest entries that
// already spell Demo (any case) are dropped so the tag is attached once.
func withDemoTag(tags []string) []string {
	out := make([]string, 0, len(tags)+1)
	out = append(out, demoTag)
	for _, tag := range tags {
		if strings.EqualFold(tag, demoTag) {
			continue
		}
		out = append(out, tag)
	}
	return out
}

type demoUser struct {
	key   string
	name  string
	email string
	role  string
}

var demoUsers = []demoUser{
	{userManager, "Demo Lab Manager", "manager@demo.local", auth.RoleEditor},
	{userQA, "Demo QA Officer", "qa@demo.local", auth.RoleApprover},
	{userResearcher, "Demo Research Assistant", "researcher@demo.local", auth.RoleViewer},
}

// demoOnlyUsers are seeded only with DEMO_MODE, so public demo visitors can
// view the audit log and look around the admin area. The demo API refuses
// their writes. They never sign or favorite, so sop.json cannot name them.
var demoOnlyUsers = []demoUser{
	{"auditor", "Demo Auditor", "auditor@demo.local", auth.RoleAuditor},
	{"admin", "Demo Administrator", "admin@demo.local", auth.RoleAdmin},
}

// demoGroup decides who owes a signature on the SOPs whose sop.json names it.
type demoGroup struct {
	name, description string
	// members are demo user keys.
	members []string
}

// demoGroups are created before the SOPs. The safety SOPs name no group, so
// every reader owes them, as in a lab that never creates one.
var demoGroups = []demoGroup{
	{demoBenchGroup, "Everyone who works at the molecular biology bench.", []string{userResearcher, userManager}},
	{"Equipment owners", "The people who look after the autoclave and the pipettes.", []string{userManager, userQA}},
}

// demoBenchGroup also gets the deactivated former technician in demo mode.
const demoBenchGroup = "Molecular Biology bench"

func isDemoGroup(name string) bool {
	return slices.ContainsFunc(demoGroups, func(g demoGroup) bool { return g.name == name })
}

// demoManifest is the optional sop.json next to an SOP's version-N.md files.
// See backend/demo/README.md for the format.
type demoManifest struct {
	// Tags attached to the SOP. Created on first use.
	Tags []string `json:"tags"`
	// FinalState is where the last version stops: "published" (default),
	// "rc", or "draft". Earlier versions are always published.
	FinalState string `json:"final_state"`
	// ChangeSummaries holds one summary per version, in file order.
	ChangeSummaries []string `json:"change_summaries"`
	// ReadBy maps a demo user key to the version numbers that user signed.
	ReadBy map[string][]int `json:"read_by"`
	// FavoritedBy lists demo user keys that favorite the SOP.
	FavoritedBy []string `json:"favorited_by"`
	// Groups names the demo groups whose members owe a signature. None means
	// every reader does.
	Groups []string `json:"groups"`
}

func main() {
	dataDir := os.Getenv("DATA_DIR")
	if dataDir == "" {
		dataDir = "./data"
	}

	cfg := settings{SeedDemoData: os.Getenv("SEED_DEMO_DATA"), DemoMode: os.Getenv("DEMO_MODE")}
	if err := run(cfg, dataDir, filepath.Join("demo", "sops")); err != nil {
		log.Fatal(err)
	}
}

// seed inserts demo users and every SOP under sopsRoot into dataDir. It does
// nothing when dataDir already holds app.db. demoMode adds demoOnlyUsers.
func seed(dataDir, sopsRoot string, demoMode bool) error {
	log.Println("seeding demo data")

	if err := os.MkdirAll(dataDir, 0755); err != nil {
		return fmt.Errorf("cannot create data directory: %w", err)
	}

	// If the database file already exists, we skip seeding entirely.
	if _, err := os.Stat(filepath.Join(dataDir, "app.db")); err == nil {
		log.Println("database already exists, skipping seeding")
		return nil
	}

	store, err := storage.Open(dataDir)
	if err != nil {
		return fmt.Errorf("cannot open storage: %w", err)
	}
	defer store.DB.Close()

	auditLogger, err := audit.New(store.DB)
	if err != nil {
		return fmt.Errorf("cannot init audit logger: %w", err)
	}

	sopService := sop.NewService(store.DB, auditLogger, dataDir, "1", false, nil)
	authService := auth.NewService(store.DB, auditLogger, dataDir, nil)
	groupService := group.NewService(store.DB, auditLogger)

	avatarsDir := filepath.Join(filepath.Dir(sopsRoot), "avatars")
	users := demoUsers
	if demoMode {
		// The API looks up the bootstrap admin by name at start-up, but only
		// creates it while no admin exists. Create it before the demo admin.
		if err := authService.EnsureAdminUser(); err != nil {
			return fmt.Errorf("failed to create the bootstrap admin: %w", err)
		}
		users = append(slices.Clone(demoUsers), demoOnlyUsers...)
	}
	userIDs, err := ensureDemoUsers(authService, avatarsDir, users)
	if err != nil {
		return fmt.Errorf("failed to create demo users: %w", err)
	}

	groupIDs, err := ensureDemoGroups(groupService, userIDs)
	if err != nil {
		return fmt.Errorf("failed to create demo groups: %w", err)
	}

	sopFolders, err := os.ReadDir(sopsRoot)
	if err != nil {
		return fmt.Errorf("failed to read sops root directory %s: %w", sopsRoot, err)
	}

	// A broken SOP folder does not stop the others from seeding.
	var failures []error
	tagIDs := map[string]string{}
	for _, f := range sopFolders {
		if !f.IsDir() {
			continue
		}

		sopDir := filepath.Join(sopsRoot, f.Name())
		if err := seedOneSOP(sopService, groupService, sopDir, userIDs, groupIDs, tagIDs); err != nil {
			log.Printf("ERR: failed seeding %s: %v", f.Name(), err)
			failures = append(failures, fmt.Errorf("%s: %w", f.Name(), err))
		}
	}

	if demoMode {
		key, _ := secrets.KeyFromEnv()
		if err := seedDemoConfig(store.DB, auditLogger, authService, sopService, groupService, userIDs, groupIDs, key, demoOrigin()); err != nil {
			failures = append(failures, fmt.Errorf("demo settings: %w", err))
		}
	}

	log.Println("demo data seeding process finished")
	return errors.Join(failures...)
}

// ensureDemoUsers creates the demo users and returns their IDs by user key.
// When avatarsDir contains <key>.jpg (manager.jpg, qa.jpg, researcher.jpg),
// that file is set as the user's profile picture. The bootstrap admin is never
// given a picture here.
func ensureDemoUsers(authService *auth.Service, avatarsDir string, users []demoUser) (map[string]string, error) {
	ids := map[string]string{}

	for _, d := range users {
		// Just create the user. No need to check "if exists".
		id, err := authService.RegisterUser(
			d.name,
			d.email,
			d.role,
			nil,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to register demo user %s: %w", d.name, err)
		}

		if err := authService.UpdateUserPassword(id, "12345", nil); err != nil {
			return nil, fmt.Errorf("failed to set bootstrap password: %w", err)
		}

		avatarPath := filepath.Join(avatarsDir, d.key+".jpg")
		if raw, err := os.ReadFile(avatarPath); err == nil {
			if err := authService.SetAvatar(id, raw, nil); err != nil {
				return nil, fmt.Errorf("failed to set avatar for %s: %w", d.key, err)
			}
			log.Printf("created demo user: %s (%s) with avatar", d.name, d.role)
		} else if !errors.Is(err, os.ErrNotExist) {
			return nil, fmt.Errorf("failed to read avatar %s: %w", avatarPath, err)
		} else {
			log.Printf("created demo user: %s (%s)", d.name, d.role)
		}
		ids[d.key] = id
	}

	return ids, nil
}

// ensureDemoGroups creates demoGroups with their members and returns their
// IDs by name. Groups are an admin's to manage; no demo user is one outside
// DEMO_MODE, so the audit log shows them as created by the system.
func ensureDemoGroups(groups *group.Service, userIDs map[string]string) (map[string]string, error) {
	ids := map[string]string{}
	for _, d := range demoGroups {
		g, err := groups.Create(d.name, d.description, nil)
		if err != nil {
			return nil, fmt.Errorf("create group %q: %w", d.name, err)
		}
		for _, key := range d.members {
			if err := groups.AddMember(g.ID, userIDs[key], nil); err != nil {
				return nil, fmt.Errorf("add %s to %q: %w", key, d.name, err)
			}
		}
		ids[d.name] = g.ID
	}
	return ids, nil
}

func isDemoUserKey(key string) bool {
	return slices.ContainsFunc(demoUsers, func(d demoUser) bool {
		return d.key == key
	})
}

// loadManifest reads sop.json from sopDir. A missing file yields the defaults:
// every version published, no tags, no reader signatures, no favorites.
func loadManifest(sopDir string, versionCount int) (demoManifest, error) {
	b, err := os.ReadFile(filepath.Join(sopDir, "sop.json"))
	if errors.Is(err, os.ErrNotExist) {
		return parseManifest(nil, versionCount)
	}
	if err != nil {
		return demoManifest{}, err
	}
	return parseManifest(b, versionCount)
}

// parseManifest decodes and validates a sop.json body. A nil body yields defaults.
func parseManifest(b []byte, versionCount int) (demoManifest, error) {
	var m demoManifest
	if b != nil {
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&m); err != nil {
			return demoManifest{}, fmt.Errorf("invalid sop.json: %w", err)
		}
	}

	if versionCount < 1 {
		return demoManifest{}, fmt.Errorf("no version-N.md files found")
	}

	switch m.FinalState {
	case "":
		m.FinalState = sop.StatePublished
	case sop.StatePublished, sop.StateRC, sop.StateDraft:
	default:
		return demoManifest{}, fmt.Errorf("final_state %q must be published, rc, or draft", m.FinalState)
	}

	if len(m.ChangeSummaries) > versionCount {
		return demoManifest{}, fmt.Errorf("%d change_summaries for %d versions", len(m.ChangeSummaries), versionCount)
	}

	lastPublished := versionCount
	if m.FinalState != sop.StatePublished {
		lastPublished = versionCount - 1
	}
	for key, versions := range m.ReadBy {
		if !isDemoUserKey(key) {
			return demoManifest{}, fmt.Errorf("read_by: unknown demo user %q", key)
		}
		for _, v := range versions {
			if v < 1 || v > lastPublished {
				return demoManifest{}, fmt.Errorf("read_by %s: version %d is never published", key, v)
			}
		}
	}

	for _, key := range m.FavoritedBy {
		if !isDemoUserKey(key) {
			return demoManifest{}, fmt.Errorf("favorited_by: unknown demo user %q", key)
		}
	}

	for _, name := range m.Groups {
		if !isDemoGroup(name) {
			return demoManifest{}, fmt.Errorf("groups: unknown demo group %q", name)
		}
	}

	return m, nil
}

func seedOneSOP(
	sopService *sop.Service,
	groupService *group.Service,
	sopDir string,
	userIDs map[string]string,
	groupIDs map[string]string,
	tagIDs map[string]string,
) error {
	log.Printf("processing SOP from %s", sopDir)

	editorID := userIDs[userManager]
	approverID := userIDs[userQA]

	entries, err := os.ReadDir(sopDir)
	if err != nil {
		return err
	}

	var mdFiles []string
	for _, e := range entries {
		if !e.IsDir() && strings.HasSuffix(strings.ToLower(e.Name()), ".md") {
			mdFiles = append(mdFiles, e.Name())
		}
	}
	sort.Strings(mdFiles) // Ensures v1 is created before v2

	manifest, err := loadManifest(sopDir, len(mdFiles))
	if err != nil {
		return err
	}

	// 1. find version-1.md to get the title ---
	version1Path := filepath.Join(sopDir, mdFiles[0])
	title, err := extractTitleFromMarkdown(version1Path)
	if err != nil {
		return fmt.Errorf("failed to extract SOP title from %s: %w", version1Path, err)
	}

	// 2. create the SOP (We can attribute the container creation to the Editor)
	sopID, err := sopService.RegisterSOP(title, &editorID)
	if err != nil {
		return err
	}

	// The QA officer sets the groups before the first publish, as an approver
	// would, so the publish history reaches the right people.
	if len(manifest.Groups) > 0 {
		ids := make([]string, 0, len(manifest.Groups))
		for _, name := range manifest.Groups {
			ids = append(ids, groupIDs[name])
		}
		if err := groupService.SetSOPGroups(sopID, ids, &approverID); err != nil {
			return fmt.Errorf("failed to set groups: %w", err)
		}
	}

	// 3. attach tags, creating each one the first time it is used.
	// Every demo SOP gets the Demo tag so evaluators can filter the library.
	for _, tag := range withDemoTag(manifest.Tags) {
		tagID, ok := tagIDs[tag]
		if !ok {
			tagID, err = sopService.CreateTag(tag, &editorID)
			if err != nil {
				return fmt.Errorf("failed to create tag %q: %w", tag, err)
			}
			tagIDs[tag] = tagID
		}
		if err := sopService.AttachTagToSOP(sopID, tagID, &editorID); err != nil {
			return err
		}
	}

	// 4. add assets (images/diagrams) ---
	assetsDir := filepath.Join(sopDir, "assets")
	if entries, err := os.ReadDir(assetsDir); err == nil {
		for _, e := range entries {
			if e.IsDir() {
				continue
			}
			content, err := os.ReadFile(filepath.Join(assetsDir, e.Name()))
			if err != nil {
				return err
			}
			if _, err := sopService.AddAsset(sopID, e.Name(), content, &editorID); err != nil {
				return err
			}
		}
	}

	// 5. add versions; the last one stops at manifest.FinalState
	for i, f := range mdFiles {
		versionNumber := i + 1
		isLast := versionNumber == len(mdFiles)

		content, err := os.ReadFile(filepath.Join(sopDir, f))
		if err != nil {
			return err
		}

		summary := "Updated procedure"
		if i < len(manifest.ChangeSummaries) {
			summary = manifest.ChangeSummaries[i]
		}

		// STEP A: Editor creates the Draft
		vID, _, err := sopService.RegisterSOPVersion(sopID, string(content), summary, editorID)
		if err != nil {
			return err
		}
		if isLast && manifest.FinalState == sop.StateDraft {
			log.Printf("  -> seeded draft version: %s", f)
			break
		}

		// STEP B: Editor promotes Draft -> RC
		if err := sopService.PromoteSOPVersion(vID, editorID); err != nil {
			return fmt.Errorf("failed to promote to RC: %w", err)
		}
		if isLast && manifest.FinalState == sop.StateRC {
			log.Printf("  -> seeded release candidate: %s", f)
			break
		}

		// STEP C: Approver publishes RC -> Published. This also records the
		// approver acknowledgment.
		if _, err := sopService.ApproveSOPVersion(vID, approverID); err != nil {
			return fmt.Errorf("failed to publish: %w", err)
		}
		log.Printf("  -> seeded and published version: %s", f)

		// STEP D: Readers sign while this version is the published one.
		for _, d := range demoUsers {
			if !slices.Contains(manifest.ReadBy[d.key], versionNumber) {
				continue
			}
			if _, err := sopService.AddAcknowledgment(vID, userIDs[d.key], sop.AckTypeRead); err != nil {
				return fmt.Errorf("failed to record reader acknowledgment: %w", err)
			}
		}
	}

	// 6. favorites
	for _, key := range manifest.FavoritedBy {
		if err := sopService.FavoriteSOP(sopID, userIDs[key]); err != nil {
			return fmt.Errorf("failed to favorite: %w", err)
		}
	}

	return nil
}

func extractTitleFromMarkdown(path string) (string, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return "", err
	}

	lines := strings.Split(string(b), "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if strings.HasPrefix(trimmed, "# ") {
			return strings.TrimSpace(strings.TrimPrefix(trimmed, "# ")), nil
		}
		// If we hit text before an H1, the file is malformed for this seeder
		break
	}
	return "", fmt.Errorf("no H1 title (# Title) found at start of %s", path)
}
