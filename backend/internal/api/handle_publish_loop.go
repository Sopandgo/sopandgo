package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/sopandgo/sopandgo/backend/internal/errkind"
)

func (s *Server) handleDiffSOPVersion(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	versionID := r.PathValue("sopVersionID")
	if sopID == "" || versionID == "" {
		http.Error(w, "missing id", http.StatusBadRequest)
		return
	}

	diff, err := s.sopService.DiffSOPVersion(sopID, versionID, r.URL.Query().Get("against"))
	if err != nil {
		if errors.Is(err, errkind.NotFound) {
			writeKindText(w, err, "Version not found")
			return
		}
		http.Error(w, "Failed to compare versions", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(diff)
}

func (s *Server) handleListRecentPublishes(w http.ResponseWriter, r *http.Request) {
	limit := 12
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			http.Error(w, "invalid limit", http.StatusBadRequest)
			return
		}
		limit = n
	}

	items, err := s.sopService.ListRecentPublishes(limit)
	if err != nil {
		http.Error(w, "Failed to list recent publishes", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(items)
}

func (s *Server) handleTrainingCoverage(w http.ResponseWriter, r *http.Request) {
	s.writeTrainingCoverage(w, "")
}

func (s *Server) handleSOPTrainingCoverage(w http.ResponseWriter, r *http.Request) {
	sopID := r.PathValue("sopID")
	if sopID == "" {
		http.Error(w, "missing id", http.StatusBadRequest)
		return
	}
	s.writeTrainingCoverage(w, sopID)
}

func (s *Server) writeTrainingCoverage(w http.ResponseWriter, sopID string) {
	users, err := s.authService.ListUsers()
	if err != nil {
		http.Error(w, "Failed to list users", http.StatusInternalServerError)
		return
	}
	rows, err := s.sopService.TrainingCoverage(sopID, users)
	if err != nil {
		if errors.Is(err, errkind.NotFound) {
			writeKindText(w, err, "SOP not found")
			return
		}
		http.Error(w, "Failed to load signature coverage", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(rows)
}
