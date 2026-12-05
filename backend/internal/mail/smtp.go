package mail

import (
	"net/smtp"
	"time"
)

func NewSmtpSender(host, port, username, password, from string) *SmtpSender {
	return &SmtpSender{
		host:     host,
		port:     port,
		username: username,
		password: password,
		from:     from,
	}
}

// Send delivers one message built by BuildMessage. Sender and recipients may
// carry a display name; the SMTP envelope uses their bare addresses.
func (s *SmtpSender) Send(to []string, subject string, body string) error {
	envelopeFrom, err := envelopeAddress(s.from)
	if err != nil {
		return err
	}
	msg, err := BuildMessage(s.from, to, subject, body, time.Now())
	if err != nil {
		return err
	}
	envelopeTo := make([]string, 0, len(to))
	for _, raw := range to {
		addr, err := envelopeAddress(raw)
		if err != nil {
			return err
		}
		envelopeTo = append(envelopeTo, addr)
	}
	auth := smtp.PlainAuth("", s.username, s.password, s.host)
	return smtp.SendMail(s.host+":"+s.port, auth, envelopeFrom, envelopeTo, msg)
}
