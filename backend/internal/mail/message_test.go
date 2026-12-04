package mail_test

import (
	"bytes"
	"io"
	"mime"
	"mime/quotedprintable"
	netmail "net/mail"
	"strings"
	"testing"
	"time"

	"github.com/sopandgo/sopandgo/backend/internal/mail"
)

func parse(t *testing.T, raw []byte) *netmail.Message {
	t.Helper()
	msg, err := netmail.ReadMessage(bytes.NewReader(raw))
	if err != nil {
		t.Fatalf("message does not parse: %v\n%s", err, raw)
	}
	return msg
}

func decodedSubject(t *testing.T, msg *netmail.Message) string {
	t.Helper()
	s, err := new(mime.WordDecoder).DecodeHeader(msg.Header.Get("Subject"))
	if err != nil {
		t.Fatalf("subject does not decode: %v", err)
	}
	return s
}

func decodedBody(t *testing.T, msg *netmail.Message) string {
	t.Helper()
	b, err := io.ReadAll(quotedprintable.NewReader(msg.Body))
	if err != nil {
		t.Fatalf("body does not decode: %v", err)
	}
	return string(b)
}

func TestBuildMessage_HasTheHeadersMailServersExpect(t *testing.T) {
	date := time.Date(2026, 12, 4, 9, 30, 0, 0, time.UTC)
	raw, err := mail.BuildMessage("noreply@lab.example", []string{"ada@lab.example", "bo@lab.example"}, "Published: Water Protocol (version 2)", "Hello", date)
	if err != nil {
		t.Fatal(err)
	}
	msg := parse(t, raw)

	if from, err := msg.Header.AddressList("From"); err != nil || len(from) != 1 || from[0].Address != "noreply@lab.example" {
		t.Errorf("From: %v %v", from, err)
	}
	if to, err := msg.Header.AddressList("To"); err != nil || len(to) != 2 || to[1].Address != "bo@lab.example" {
		t.Errorf("To: %v %v", to, err)
	}
	if got, err := msg.Header.Date(); err != nil || !got.Equal(date) {
		t.Errorf("Date: %v %v", got, err)
	}
	if id := msg.Header.Get("Message-Id"); !strings.HasPrefix(id, "<") || !strings.HasSuffix(id, "@lab.example>") {
		t.Errorf("Message-ID: %q", id)
	}
	if v := msg.Header.Get("Mime-Version"); v != "1.0" {
		t.Errorf("MIME-Version: %q", v)
	}
	if ct := msg.Header.Get("Content-Type"); ct != "text/plain; charset=UTF-8" {
		t.Errorf("Content-Type: %q", ct)
	}
	if cte := msg.Header.Get("Content-Transfer-Encoding"); cte != "quoted-printable" {
		t.Errorf("Content-Transfer-Encoding: %q", cte)
	}
}

func TestBuildMessage_TwoMessagesGetDifferentIDs(t *testing.T) {
	a, _ := mail.BuildMessage("noreply@lab.example", []string{"ada@lab.example"}, "s", "b", time.Now())
	b, _ := mail.BuildMessage("noreply@lab.example", []string{"ada@lab.example"}, "s", "b", time.Now())
	if parse(t, a).Header.Get("Message-Id") == parse(t, b).Header.Get("Message-Id") {
		t.Fatal("Message-ID must be unique per message")
	}
}

func TestBuildMessage_NonASCIISubjectAndBodyRoundTrip(t *testing.T) {
	subject := "Veröffentlicht: Wasserprotokoll (Version 2) — 公開されました"
	body := "Hallo Jürgen,\n\nDie neue Version ist da: https://lab.example/sops/1?view=changes&x=1\n" +
		strings.Repeat("Ä", 120) + "\n"
	raw, err := mail.BuildMessage("noreply@lab.example", []string{"j@lab.example"}, subject, body, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for i, line := range strings.Split(string(raw), "\r\n") {
		if len(line) > 998 {
			t.Fatalf("line %d is %d octets, over the RFC 5322 limit", i, len(line))
		}
		for _, r := range line {
			if r > 127 {
				t.Fatalf("line %d has a raw non-ASCII character: %q", i, line)
			}
		}
	}
	msg := parse(t, raw)
	if got := decodedSubject(t, msg); got != subject {
		t.Errorf("subject:\nwant %q\ngot  %q", subject, got)
	}
	if got := decodedBody(t, msg); got != strings.ReplaceAll(body, "\n", "\r\n") {
		t.Errorf("body:\nwant %q\ngot  %q", body, got)
	}
}

func TestBuildMessage_SubjectCannotInjectHeaders(t *testing.T) {
	hostile := "Published: Safety\r\nBcc: attacker@evil.example\r\n\r\nInjected body"
	raw, err := mail.BuildMessage("noreply@lab.example", []string{"ada@lab.example"}, hostile, "Real body", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	msg := parse(t, raw)
	if bcc := msg.Header.Get("Bcc"); bcc != "" {
		t.Fatalf("injected Bcc header: %q", bcc)
	}
	subject := decodedSubject(t, msg)
	if strings.ContainsAny(subject, "\r\n") {
		t.Errorf("subject still holds a line break: %q", subject)
	}
	if !strings.Contains(subject, "Published: Safety") {
		t.Errorf("subject lost its text: %q", subject)
	}
	if got := decodedBody(t, msg); got != "Real body" {
		t.Errorf("body: %q", got)
	}
}

func TestBuildMessage_RefusesHostileAddresses(t *testing.T) {
	for name, tc := range map[string]struct {
		from string
		to   []string
	}{
		"from with a line break": {"noreply@lab.example\r\nBcc: x@evil.example", []string{"ada@lab.example"}},
		"to with a line break":   {"noreply@lab.example", []string{"ada@lab.example\r\nBcc: x@evil.example"}},
		"no recipients":          {"noreply@lab.example", nil},
	} {
		if _, err := mail.BuildMessage(tc.from, tc.to, "s", "b", time.Now()); err == nil {
			t.Errorf("%s: want an error", name)
		}
	}
}

func TestBuildMessage_SubjectThatLooksEncodedIsShownLiterally(t *testing.T) {
	spoof := "=?UTF-8?B?VVJHRU5UOiByZXNldCB5b3VyIHBhc3N3b3Jk?="
	raw, err := mail.BuildMessage("noreply@lab.example", []string{"ada@lab.example"}, spoof, "b", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if got := decodedSubject(t, parse(t, raw)); got != spoof {
		t.Fatalf("mail clients would show %q instead of the title %q", got, spoof)
	}
}
