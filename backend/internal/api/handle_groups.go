package api

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"github.com/sopandgo/sopandgo/backend/internal/group"
)

type groupRequest struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// writeGroupError answers a group service error by its kind, as JSON.
func writeGroupError(w http.ResponseWriter, err error, fallback string) {
	var inUse *group.InUseError
	switch {
	case errors.As(err, &inUse):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"error":  "group_in_use",
			"detail": err.Error(),
			"sops":   inUse.SOPs,
		})
	case errors.Is(err, group.ErrNameTaken):
		writeKindJSON(w, err, "group_name_taken", err.Error())
	case errors.Is(err, group.ErrNotFound):
		writeKindJSON(w, err, "group_not_found", err.Error())
	case errors.Is(err, group.ErrUserNotFound):
		writeKindJSON(w, err, "user_not_found", err.Error())
	case errors.Is(err, group.ErrSOPNotFound):
		writeKindJSON(w, err, "sop_not_found", err.Error())
	default:
		if status, ok := kindStatus(err); ok {
			writeJSONError(w, status, "invalid_group", err.Error())
			return
		}
		log.Printf("group: %s: %v", fallback, err)
		writeJSONError(w, http.StatusInternalServerError, "internal", fallback)
	}
}

// GET /api/groups: every group, with member and SOP counts. Group names are
// not secret; member lists are admin-only.
func (s *Server) handleListGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := s.groupService.List()
	if err != nil {
		writeGroupError(w, err, "failed to list groups")
		return
	}
	writeJSON(w, http.StatusOK, groups)
}

// GET /api/groups/signers: who can sign, overall and per group, so the SOP
// page's group picker can say how many people will owe the SOP.
func (s *Server) handleGroupSigners(w http.ResponseWriter, r *http.Request) {
	users, err := s.authService.ListUsers()
	if err != nil {
		writeGroupError(w, err, "failed to list signers")
		return
	}
	signers, err := s.groupService.Signers(users)
	if err != nil {
		writeGroupError(w, err, "failed to list signers")
		return
	}
	writeJSON(w, http.StatusOK, signers)
}

// GET /api/auth/me/groups: the groups the signed-in user is in.
func (s *Server) handleGetMyGroups(w http.ResponseWriter, r *http.Request) {
	groups, err := s.groupService.GroupsOfUser(GetUserID(r.Context()))
	if err != nil {
		writeGroupError(w, err, "failed to list your groups")
		return
	}
	writeJSON(w, http.StatusOK, groups)
}

// POST /api/groups
func (s *Server) handleCreateGroup(w http.ResponseWriter, r *http.Request) {
	var req groupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_body", "invalid request body")
		return
	}
	actorID := GetUserID(r.Context())
	g, err := s.groupService.Create(req.Name, req.Description, &actorID)
	if err != nil {
		writeGroupError(w, err, "failed to create group")
		return
	}
	writeJSON(w, http.StatusCreated, g)
}

// PATCH /api/groups/{groupID}: rename or change the description.
func (s *Server) handleUpdateGroup(w http.ResponseWriter, r *http.Request) {
	var req groupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_body", "invalid request body")
		return
	}
	actorID := GetUserID(r.Context())
	g, err := s.groupService.Update(r.PathValue("groupID"), req.Name, req.Description, &actorID)
	if err != nil {
		writeGroupError(w, err, "failed to update group")
		return
	}
	writeJSON(w, http.StatusOK, g)
}

// DELETE /api/groups/{groupID}: refused with 409 group_in_use, listing the
// SOPs, while an SOP in use has the group.
func (s *Server) handleDeleteGroup(w http.ResponseWriter, r *http.Request) {
	actorID := GetUserID(r.Context())
	if err := s.groupService.Delete(r.PathValue("groupID"), &actorID); err != nil {
		writeGroupError(w, err, "failed to delete group")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// GET /api/groups/{groupID}/members
func (s *Server) handleListGroupMembers(w http.ResponseWriter, r *http.Request) {
	members, err := s.groupService.Members(r.PathValue("groupID"))
	if err != nil {
		writeGroupError(w, err, "failed to list members")
		return
	}
	writeJSON(w, http.StatusOK, members)
}

// GET /api/groups/{groupID}/sops: the SOPs that have the group.
func (s *Server) handleListGroupSOPs(w http.ResponseWriter, r *http.Request) {
	sops, err := s.groupService.SOPsOfGroup(r.PathValue("groupID"))
	if err != nil {
		writeGroupError(w, err, "failed to list SOPs")
		return
	}
	writeJSON(w, http.StatusOK, sops)
}

// PUT /api/groups/{groupID}/members/{userID}
func (s *Server) handleAddGroupMember(w http.ResponseWriter, r *http.Request) {
	actorID := GetUserID(r.Context())
	if err := s.groupService.AddMember(r.PathValue("groupID"), r.PathValue("userID"), &actorID); err != nil {
		writeGroupError(w, err, "failed to add member")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// DELETE /api/groups/{groupID}/members/{userID}
func (s *Server) handleRemoveGroupMember(w http.ResponseWriter, r *http.Request) {
	actorID := GetUserID(r.Context())
	if err := s.groupService.RemoveMember(r.PathValue("groupID"), r.PathValue("userID"), &actorID); err != nil {
		writeGroupError(w, err, "failed to remove member")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// PUT /api/sops/{sopID}/groups replaces the SOP's groups. An empty list puts
// it back on every reader. Answers the SOP's groups after the change.
func (s *Server) handleSetSOPGroups(w http.ResponseWriter, r *http.Request) {
	var req struct {
		GroupIDs []string `json:"group_ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid_body", "invalid request body")
		return
	}
	sopID := r.PathValue("sopID")
	actorID := GetUserID(r.Context())
	if err := s.groupService.SetSOPGroups(sopID, req.GroupIDs, &actorID); err != nil {
		writeGroupError(w, err, "failed to set SOP groups")
		return
	}
	groups, err := s.groupService.GroupsOfSOP(sopID)
	if err != nil {
		writeGroupError(w, err, "failed to list SOP groups")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": groups})
}
