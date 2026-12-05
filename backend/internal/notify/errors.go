package notify

import (
	"errors"

	"github.com/sopandgo/sopandgo/backend/internal/errkind"
)

var (
	// ErrKeyMissing is returned when saving or sending requires SECRET_ENCRYPTION_KEY but it is unset.
	ErrKeyMissing = errors.New("SECRET_ENCRYPTION_KEY is not set or invalid")

	// ErrSilenced is returned by SendTest on a silenced service (demo mode).
	ErrSilenced = errors.New("notifications are switched off on this instance")

	// ErrNotConfigured is returned when a channel is enabled but credentials are missing.
	ErrNotConfigured = errors.New("integration channel is not configured")

	// ErrSlackWebhookRequired is returned on first Slack save without a webhook URL.
	ErrSlackWebhookRequired = errors.New("slack webhook URL is required on first setup")

	// ErrGotifyTokenRequired is returned on first Gotify save without a token.
	ErrGotifyTokenRequired = errors.New("gotify token is required on first setup")

	// ErrWebhookURLRequired is returned when enabling or saving a generic webhook without a URL.
	ErrWebhookURLRequired = errors.New("webhook URL is required")

	// ErrInvalidEvent is returned when an unknown notification event type is provided.
	ErrInvalidEvent = errkind.New(errkind.Invalid, "invalid notification event type")

	// ErrInvalidChannel is returned for a channel name that doesn't exist.
	ErrInvalidChannel = errkind.New(errkind.Invalid, "invalid notification channel")

	// ErrInvalidOpsEmail refuses an ops address that isn't one plain address.
	ErrInvalidOpsEmail = errkind.New(errkind.Invalid, "ops email must be one plain address, such as ops@lab.example")

	// ErrMandatoryEmail refuses switching off an email the recipient must get.
	ErrMandatoryEmail = errkind.New(errkind.Invalid, "this email can't be switched off")

	// ErrNotYourEmail refuses a preference for an email the user can't receive.
	ErrNotYourEmail = errkind.New(errkind.Invalid, "you don't receive this email")

	// ErrVersionRequired is returned when previewing a lifecycle event without a version.
	ErrVersionRequired = errkind.New(errkind.Invalid, "pick an SOP version to preview this event")

	// ErrDeliveryNotFound is returned for an outbox row that doesn't exist.
	ErrDeliveryNotFound = errkind.New(errkind.NotFound, "delivery not found")

	// ErrNotResendable refuses resending a delivery that hasn't failed or been cancelled.
	ErrNotResendable = errkind.New(errkind.Conflict, "only failed or cancelled deliveries can be resent")

	// ErrNoAddress is returned when "send to me" has no address to send to.
	ErrNoAddress = errkind.New(errkind.Invalid, "your account has no email address")

	// ErrInvalidURL refuses a Slack, Gotify or webhook URL that is malformed or
	// uses the wrong scheme. The message says which form is required.
	ErrInvalidURL = errkind.New(errkind.Invalid, "invalid integration URL")
)
