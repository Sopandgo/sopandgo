package mail

import (
	"bytes"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"mime"
	"mime/quotedprintable"
	netmail "net/mail"
	"strings"
	"time"
	"unicode"
)

// ErrInvalidAddress refuses a sender or recipient that isn't a single valid
// address, such as one carrying a line break.
var ErrInvalidAddress = errors.New("invalid email address")

// BuildMessage returns an RFC 5322 plain-text message ready for SMTP: From,
// To, Date, a unique Message-ID, MIME-Version, a UTF-8 Content-Type and a
// quoted-printable body. The subject is RFC 2047 encoded when it isn't plain
// ASCII, and control characters in it (line breaks included) become spaces,
// so text such as an SOP title can never add headers.
func BuildMessage(from string, to []string, subject, body string, date time.Time) ([]byte, error) {
	sender, err := parseAddress(from)
	if err != nil {
		return nil, fmt.Errorf("from: %w", err)
	}
	if len(to) == 0 {
		return nil, fmt.Errorf("to: %w: no recipients", ErrInvalidAddress)
	}
	recipients := make([]string, 0, len(to))
	for _, raw := range to {
		addr, err := parseAddress(raw)
		if err != nil {
			return nil, fmt.Errorf("to: %w", err)
		}
		recipients = append(recipients, addr.String())
	}

	var b bytes.Buffer
	writeHeader := func(name, value string) {
		b.WriteString(name + ": " + value + "\r\n")
	}
	writeHeader("From", sender.String())
	writeHeader("To", strings.Join(recipients, ", "))
	writeHeader("Subject", encodeSubject(subject))
	writeHeader("Date", date.Format(time.RFC1123Z))
	writeHeader("Message-ID", messageID(sender.Address))
	writeHeader("MIME-Version", "1.0")
	writeHeader("Content-Type", "text/plain; charset=UTF-8")
	writeHeader("Content-Transfer-Encoding", "quoted-printable")
	b.WriteString("\r\n")

	qp := quotedprintable.NewWriter(&b)
	if _, err := qp.Write([]byte(body)); err != nil {
		return nil, err
	}
	if err := qp.Close(); err != nil {
		return nil, err
	}
	return b.Bytes(), nil
}

// envelopeAddress is the bare address SMTP's MAIL FROM needs, even when the
// configured sender carries a display name ("Lab <noreply@lab.example>").
func envelopeAddress(from string) (string, error) {
	addr, err := parseAddress(from)
	if err != nil {
		return "", err
	}
	return addr.Address, nil
}

func parseAddress(raw string) (*netmail.Address, error) {
	if strings.ContainsFunc(raw, unicode.IsControl) {
		return nil, fmt.Errorf("%w: %q holds a control character", ErrInvalidAddress, raw)
	}
	addr, err := netmail.ParseAddress(raw)
	if err != nil {
		return nil, fmt.Errorf("%w: %q", ErrInvalidAddress, raw)
	}
	return addr, nil
}

// cleanHeaderText turns every run of control characters (line breaks, tabs)
// into one space, so user text such as an SOP title stays on its header line.
func cleanHeaderText(s string) string {
	return strings.Join(strings.FieldsFunc(s, unicode.IsControl), " ")
}

func encodeSubject(subject string) string {
	clean := cleanHeaderText(subject)
	if strings.Contains(clean, "=?") {
		// Text that looks like an encoded word would be decoded by mail
		// clients and shown as something else, so encode all of it.
		return bEncodeWords(clean)
	}
	// Fold between encoded words so no header line grows past the limit.
	return strings.ReplaceAll(mime.QEncoding.Encode("UTF-8", clean), "?= =?", "?=\r\n =?")
}

// bEncodeWords always encodes s as folded RFC 2047 B-words of at most 45
// bytes each (72 characters encoded), splitting only between runes.
func bEncodeWords(s string) string {
	var words []string
	var chunk []byte
	flush := func() {
		words = append(words, "=?UTF-8?B?"+base64.StdEncoding.EncodeToString(chunk)+"?=")
		chunk = chunk[:0]
	}
	for _, r := range s {
		enc := string(r)
		if len(chunk)+len(enc) > 45 {
			flush()
		}
		chunk = append(chunk, enc...)
	}
	if len(chunk) > 0 {
		flush()
	}
	return strings.Join(words, "\r\n ")
}

func messageID(senderAddress string) string {
	domain := "localhost"
	if at := strings.LastIndex(senderAddress, "@"); at >= 0 && at < len(senderAddress)-1 {
		domain = senderAddress[at+1:]
	}
	var buf [16]byte
	_, _ = rand.Read(buf[:])
	return "<" + hex.EncodeToString(buf[:]) + "@" + domain + ">"
}
