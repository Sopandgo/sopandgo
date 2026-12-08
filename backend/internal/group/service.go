// Package group decides who owes a reader signature on an SOP.
//
// Duties.Owes is the only place that rule lives; RequiredReaders applies it to
// a list of people. Signature coverage, each
// person's signature status and the publish email all ask it, so they cannot
// disagree. See README.md.
package group

import (
	"database/sql"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
)

// Service manages groups, their members, and which groups each SOP has.
type Service struct {
	db          *sql.DB
	auditLogger *audit.Logger
}

// NewService returns a group service on db that writes its changes to l.
func NewService(db *sql.DB, l *audit.Logger) *Service {
	return &Service{db: db, auditLogger: l}
}
