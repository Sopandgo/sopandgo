package mail

import (
	"fmt"
	"log"

	"github.com/sopandgo/sopandgo/backend/internal/audit"
	"github.com/sopandgo/sopandgo/backend/internal/i18n"
)

func (s *Service) SendWelcomeEmail(recipientEmail string, userID string, locale string) error {
	// 1. Prepare Content
	subject := i18n.T(locale, "mail.welcome.subject", nil)
	body := i18n.T(locale, "mail.welcome.body", nil)

	// 2. Attempt to Send
	// If this fails, we generally do NOT want to audit log a "success" or "sent" event.
	if err := s.sender.Send([]string{recipientEmail}, subject, body); err != nil {
		// Audit Failure
		payload := map[string]string{
			"recipient": recipientEmail,
			"template":  "welcome_email_v1",
			"status":    "failed",
		}

		err := s.auditor.Log(nil, audit.EventEmailFailed, audit.EntityUser, userID, nil, payload)
		if err != nil {
			// In production, use a proper logger like zap/logrus here
			fmt.Printf("WARNING: Failed to write audit log for email sent: %v\n", err)
		}

		return fmt.Errorf("failed to send welcome email: %w", err)
	}

	// 3. Audit the Success
	// We run this asynchronously (go func) OR synchronously depending on strictness.
	// Usually, for "Welcome Emails", if the audit fails, we don't want to crash the request,
	// but we should log the error to the console.
	payload := map[string]string{
		"recipient": recipientEmail,
		"template":  "welcome_email_v1",
		"status":    "sent",
	}

	// Helper to handle pointer for actorID (System sent this, so actor is nil or specific system ID)
	// Passing 'nil' as executor uses the audit logger's default DB connection.
	err := s.auditor.Log(nil, audit.EventEmailSent, audit.EntityUser, userID, nil, payload)
	if err != nil {
		// In production, use a proper logger like zap/logrus here
		fmt.Printf("WARNING: Failed to write audit log for email sent: %v\n", err)
	}

	return nil
}

func (s *Service) SendUserWelcomeEmail(recipientEmail, userID, userDisplayName, inviteURL, locale string) error {
	// 1. Prepare Content
	subject := i18n.T(locale, "mail.invite.subject", nil)
	body := i18n.T(locale, "mail.invite.body", map[string]string{
		"name": userDisplayName,
		"url":  inviteURL,
	})
	// 2. Attempt to Send
	// If this fails, we generally do NOT want to audit log a "success" or "sent" event.
	if err := s.sender.Send([]string{recipientEmail}, subject, body); err != nil {
		// Audit Failure
		payload := map[string]string{
			"recipient": recipientEmail,
			"template":  "welcome_email_v1",
			"status":    "failed",
		}

		err := s.auditor.Log(nil, audit.EventEmailFailed, audit.EntityUser, userID, nil, payload)
		if err != nil {
			// In production, use a proper logger like zap/logrus here
			fmt.Printf("WARNING: Failed to write audit log for email send failure: %v\n", err)
		}

		return fmt.Errorf("failed to send welcome email: %w", err)
	}

	// 3. Audit the Success
	payload := map[string]string{
		"recipient": recipientEmail,
		"template":  "welcome_email_v1",
		"status":    "sent",
	}

	err := s.auditor.Log(nil, audit.EventEmailSent, audit.EntityUser, userID, nil, payload)
	if err != nil {
		// In production, use a proper logger like zap/logrus here
		fmt.Printf("WARNING: Failed to write audit log for email sent: %v\n", err)
	}

	return nil
}

// SendNotification sends one notification email (see internal/notify,
// which renders it and audits the delivery). In demo mode it fails with
// ErrSilenced like every other send.
func (s *Service) SendNotification(to []string, subject, body string) error {
	return s.sender.Send(to, subject, body)
}

// SendPasswordResetEmail is sent when an admin manually triggers a reset for an EXISTING user.
func (s *Service) SendPasswordResetEmail(recipientEmail, userID, userDisplayName, resetURL, locale string) error {
	// 1. Prepare Content
	subject := i18n.T(locale, "mail.reset.subject", nil)
	body := i18n.T(locale, "mail.reset.body", map[string]string{
		"name": userDisplayName,
		"url":  resetURL,
	})

	// 2. Attempt to Send
	if err := s.sender.Send([]string{recipientEmail}, subject, body); err != nil {
		// Audit Failure
		payload := map[string]string{
			"recipient": recipientEmail,
			"template":  "password_reset_v1",
			"status":    "failed",
		}

		err := s.auditor.Log(nil, audit.EventEmailFailed, audit.EntityUser, userID, nil, payload)
		if err != nil {
			// In production, use a proper logger like zap/logrus here
			fmt.Printf("WARNING: Failed to write audit log for email send failure: %v\n", err)
		}

		return fmt.Errorf("failed to send password reset email: %w", err)
	}

	// 3. Audit the Success
	payload := map[string]string{
		"recipient": recipientEmail,
		"template":  "password_reset_v1",
		"status":    "sent",
	}

	err := s.auditor.Log(nil, audit.EventEmailSent, audit.EntityUser, userID, nil, payload)
	if err != nil {
		log.Printf("COMPLIANCE WARNING: Reset email sent to %s (User %s) but audit log failed: %v", recipientEmail, userID, err)
	}

	return nil
}

// SendTwoFactorCodeEmail delivers a one-time sign-in code (the 2FA email
// fallback). The audit entry records the template, never the code.
func (s *Service) SendTwoFactorCodeEmail(recipientEmail, userID, userDisplayName, code, locale string) error {
	subject := i18n.T(locale, "mail.two_factor_code.subject", nil)
	body := i18n.T(locale, "mail.two_factor_code.body", map[string]string{
		"name": userDisplayName,
		"code": code,
	})
	if err := s.sender.Send([]string{recipientEmail}, subject, body); err != nil {
		payload := map[string]string{
			"recipient": recipientEmail,
			"template":  "two_factor_code_v1",
			"status":    "failed",
		}
		if logErr := s.auditor.Log(nil, audit.EventEmailFailed, audit.EntityUser, userID, nil, payload); logErr != nil {
			log.Printf("WARNING: Failed to write audit log for sign-in code failure: %v", logErr)
		}
		return fmt.Errorf("failed to send sign-in code: %w", err)
	}
	payload := map[string]string{
		"recipient": recipientEmail,
		"template":  "two_factor_code_v1",
		"status":    "sent",
	}
	if err := s.auditor.Log(nil, audit.EventEmailSent, audit.EntityUser, userID, nil, payload); err != nil {
		log.Printf("WARNING: Failed to write audit log for sign-in code: %v", err)
	}
	return nil
}
