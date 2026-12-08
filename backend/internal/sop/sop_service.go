package sop

import (
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/auth"
)

func (s *Service) RegisterSOP(
	title string,
	actorUserID *string,
) (string, error) {
	tx, err := s.db.Begin()
	if err != nil {
		return "", err
	}
	defer tx.Rollback()

	id := uuid.NewString()
	createdAt := time.Now().UTC().Format(time.RFC3339Nano)

	// Create Sop Record
	if err := createSOPRecord(tx, id, title, createdAt); err != nil {
		return "", fmt.Errorf("failed to create sop: %w", err)
	}

	// Audit Log
	err = s.auditLogger.Log(
		tx,
		audit.EventSOPCreated,
		audit.EntitySOP,
		id,
		actorUserID,
		map[string]string{
			"title": title,
		},
	)
	if err != nil {
		return "", fmt.Errorf("audit log failed: %w", err)
	}

	return id, tx.Commit()
}

func (s *Service) GetSOPByID(id string) (*SOP, error) {
	return getSOPByIDRecord(s.db, id)
}

func (s *Service) ListSOPs(
	actorUserID string,
	limit, offset int,
	tagID string,
	searchQuery string,
	favoritesOnly, favoritesFirst bool,
	requiredFor *auth.User,
	archived ArchiveFilter,
) ([]SOPListItem, int, error) {
	return listSOPsRecord(s.db, actorUserID, limit, offset, tagID, searchQuery, favoritesOnly, favoritesFirst, requiredFor, archived)
}

func (s *Service) GetSOPByIDWithTags(id string, viewerUserID string) (*SOPWithTags, error) {
	base, err := getSOPByIDRecord(s.db, id) // returns your existing *SOP (minimal)
	if err != nil {
		return nil, err
	}

	tags, err := getTagsForSOPRecord(s.db, id)
	if err != nil {
		return nil, err
	}

	isFav, err := isSOPFavoritedRecord(s.db, viewerUserID, id)
	if err != nil {
		return nil, err
	}

	latest, published, err := getSOPVersionPointersRecord(s.db, id)
	if err != nil {
		return nil, err
	}

	archive, err := getSOPArchiveRecord(s.db, id)
	if err != nil {
		return nil, err
	}

	groups, err := s.groups.GroupsOfSOP(id)
	if err != nil {
		return nil, err
	}

	out := &SOPWithTags{
		Groups:        groups,
		ID:            base.ID,
		Title:         base.Title,
		CreatedAt:     base.CreatedAt,
		Tags:          tags,
		IsFavorite:    isFav,
		Archive:       archive,
		LatestVersion: latest,
	}
	if published != nil {
		out.PublishedVersion = &published.Version
		out.PublishedVersionID = &published.ID
	}

	return out, nil
}
