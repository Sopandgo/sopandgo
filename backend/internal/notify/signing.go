package notify

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"strconv"
	"strings"
)

// signingSecretPrefix marks a Standard Webhooks secret.
const signingSecretPrefix = "whsec_"

// ErrInvalidSigningSecret is returned for a secret that isn't whsec_ plus base64.
var ErrInvalidSigningSecret = errors.New("invalid webhook signing secret")

// NewSigningSecret returns a fresh Standard Webhooks secret: whsec_ and 24
// random bytes in base64.
func NewSigningSecret() (string, error) {
	var b [24]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return signingSecretPrefix + base64.StdEncoding.EncodeToString(b[:]), nil
}

// SignWebhook returns the webhook-signature header value per Standard
// Webhooks (https://www.standardwebhooks.com/): for each secret,
// "v1," + base64(HMAC-SHA256(key, id + "." + timestamp + "." + body)),
// separated by spaces. Receivers accept the request if any signature matches,
// which is what lets a secret rotate without dropping events.
func SignWebhook(secrets []string, id string, timestamp int64, body []byte) (string, error) {
	signed := []byte(id + "." + strconv.FormatInt(timestamp, 10) + ".")
	signed = append(signed, body...)
	sigs := make([]string, 0, len(secrets))
	for _, s := range secrets {
		key, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(s, signingSecretPrefix))
		if err != nil || !strings.HasPrefix(s, signingSecretPrefix) {
			return "", ErrInvalidSigningSecret
		}
		mac := hmac.New(sha256.New, key)
		mac.Write(signed)
		sigs = append(sigs, "v1,"+base64.StdEncoding.EncodeToString(mac.Sum(nil)))
	}
	return strings.Join(sigs, " "), nil
}
