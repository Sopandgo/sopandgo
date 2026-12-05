package notify

import (
	"fmt"
	"net"
	"net/http"
	"syscall"
	"time"
)

// cgnat is 100.64.0.0/10, shared address space that is private in practice.
var cgnat = &net.IPNet{IP: net.IPv4(100, 64, 0, 0), Mask: net.CIDRMask(10, 32)}

// isPrivateTarget reports whether ip is loopback, link-local (169.254.x.x,
// where cloud metadata lives), RFC 1918, unique-local, CGNAT, multicast or
// unspecified.
func isPrivateTarget(ip net.IP) bool {
	return ip == nil || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() ||
		ip.IsLinkLocalMulticast() || ip.IsInterfaceLocalMulticast() || ip.IsMulticast() ||
		ip.IsUnspecified() || cgnat.Contains(ip)
}

// guardedClient returns the notification HTTP client. Unless allowPrivate is
// set, it refuses to connect to a private address. The check runs on the
// address actually dialled, after DNS, so a public name that resolves to a
// private address is refused too. It ignores proxy settings, which would
// otherwise hide the real target.
func guardedClient(allowPrivate bool) *http.Client {
	c := httpClient()
	if allowPrivate {
		return c
	}
	dialer := &net.Dialer{
		Timeout: defaultHTTPTimeout,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			if isPrivateTarget(net.ParseIP(host)) {
				return fmt.Errorf("%s is a private network address; allow private networks for this channel to send there", host)
			}
			return nil
		},
	}
	c.Transport = &http.Transport{
		DialContext:           dialer.DialContext,
		TLSHandshakeTimeout:   defaultHTTPTimeout,
		ResponseHeaderTimeout: defaultHTTPTimeout,
		IdleConnTimeout:       30 * time.Second,
	}
	return c
}
