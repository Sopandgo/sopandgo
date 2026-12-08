package sop

import (
	"fmt"

	"github.com/sopandgo/sopandgo/backend/internal/auth"
	"github.com/sopandgo/sopandgo/backend/internal/group"
)

// coverageForPublished splits the users into required readers who signed and
// who did not, and the rest who signed anyway. Only active users who can sign
// appear: a deactivated account's signature stays on record but is not listed.
func coverageForPublished(row publishedVersionRow, users []auth.User, duties *group.Duties, acks map[string]string) SOPTrainingCoverage {
	signed := []TrainingMember{}
	unsigned := []TrainingMember{}
	voluntary := []TrainingMember{}
	for _, user := range users {
		signedAt, hasSigned := acks[user.ID]
		member := TrainingMember{UserID: user.ID, DisplayName: user.DisplayName}
		if hasSigned {
			at := signedAt
			member.SignedAt = &at
		}
		owes := duties.Owes(row.SOPID, user)
		switch {
		case owes && hasSigned:
			signed = append(signed, member)
		case owes:
			unsigned = append(unsigned, member)
		case hasSigned && group.CanSign(user):
			voluntary = append(voluntary, member)
		}
	}
	return SOPTrainingCoverage{
		SOPID:             row.SOPID,
		Title:             row.Title,
		HasPublished:      true,
		VersionID:         row.VersionID,
		Version:           row.Version,
		Groups:            duties.GroupsOf(row.SOPID),
		NoOneRequired:     duties.HasGroups(row.SOPID) && len(signed)+len(unsigned) == 0,
		Signed:            signed,
		Unsigned:          unsigned,
		SignedNotRequired: voluntary,
	}
}

// TrainingCoverage lists reader-signature gaps for currently published SOPs.
// Who owes a signature comes from group.Duties, the same rule as each
// person's signature status and the publish email.
// sopID empty returns every published SOP. A specific SOP with no published version
// returns a single row with HasPublished false.
func (s *Service) TrainingCoverage(sopID string, users []auth.User) ([]SOPTrainingCoverage, error) {
	duties, err := s.groups.Duties()
	if err != nil {
		return nil, err
	}
	rows, err := listCurrentlyPublishedVersionsRecord(s.db, sopID)
	if err != nil {
		return nil, fmt.Errorf("failed to list published versions: %w", err)
	}
	if sopID != "" && len(rows) == 0 {
		title := ""
		sopRow, err := getSOPByIDRecord(s.db, sopID)
		if err != nil {
			return nil, err
		}
		title = sopRow.Title
		return []SOPTrainingCoverage{{
			SOPID:             sopID,
			Title:             title,
			HasPublished:      false,
			Groups:            duties.GroupsOf(sopID),
			Signed:            []TrainingMember{},
			Unsigned:          []TrainingMember{},
			SignedNotRequired: []TrainingMember{},
		}}, nil
	}

	ids := make([]string, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.VersionID)
	}
	acks, err := listReaderAcksByVersionIDsRecord(s.db, ids)
	if err != nil {
		return nil, fmt.Errorf("failed to list reader acknowledgments: %w", err)
	}

	out := make([]SOPTrainingCoverage, 0, len(rows))
	for _, row := range rows {
		out = append(out, coverageForPublished(row, users, duties, acks[row.VersionID]))
	}
	return out, nil
}
