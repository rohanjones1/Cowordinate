package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"strings"
	"syscall"
	"time"
)

var errPublicURL = errors.New("Enter a public http:// or https:// PDF link.")
var nonInternetRanges = []netip.Prefix{
	netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("192.0.0.0/24"), netip.MustParsePrefix("198.18.0.0/15"),
	netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("192.88.99.0/24"),
	netip.MustParsePrefix("2001::/32"), netip.MustParsePrefix("2002::/16"),
}
var internetIPv6 = netip.MustParsePrefix("2000::/3")

func publicAddress(ip netip.Addr) bool {
	ip = ip.Unmap()
	if !ip.IsGlobalUnicast() || ip.IsPrivate() || (ip.Is6() && !internetIPv6.Contains(ip)) {
		return false
	}
	for _, prefix := range nonInternetRanges {
		if prefix.Contains(ip) {
			return false
		}
	}
	return true
}

func validPDFURL(u *url.URL) bool {
	if u == nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" || u.User != nil {
		return false
	}
	host := strings.TrimSuffix(strings.ToLower(u.Hostname()), ".")
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") {
		return false
	}
	ip, err := netip.ParseAddr(host)
	return err != nil || publicAddress(ip)
}

func pdfLinkClient() *http.Client {
	dialer := &net.Dialer{Timeout: 8 * time.Second}
	// Check the resolved address of each socket, including redirect hops.
	dialer.ControlContext = func(_ context.Context, _, address string, _ syscall.RawConn) error {
		addr, err := netip.ParseAddrPort(address)
		if err != nil || !publicAddress(addr.Addr()) {
			return errPublicURL
		}
		return nil
	}
	return &http.Client{
		Timeout:   30 * time.Second,
		Transport: &http.Transport{DialContext: dialer.DialContext, IdleConnTimeout: 30 * time.Second, TLSHandshakeTimeout: 8 * time.Second, MaxResponseHeaderBytes: 1 << 16},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if !validPDFURL(req.URL) {
				return errPublicURL
			}
			if len(via) >= 10 {
				return errors.New("too many redirects")
			}
			req.Header.Del("Referer")
			return nil
		},
	}
}

func importPDFLink(client *http.Client) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !hostRequest(r) || !sameOrigin(r) {
			http.Error(w, "Open Cowordinate on localhost to import a PDF.", http.StatusForbidden)
			return
		}
		var input struct {
			URL string `json:"url"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input); err != nil {
			http.Error(w, errPublicURL.Error(), 400)
			return
		}
		u, err := url.Parse(strings.TrimSpace(input.URL))
		if err != nil || !validPDFURL(u) {
			http.Error(w, errPublicURL.Error(), 400)
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, u.String(), nil)
		if err != nil {
			http.Error(w, errPublicURL.Error(), 400)
			return
		}
		req.Header.Set("Accept", "application/pdf, application/octet-stream;q=0.9, */*;q=0.5")
		resp, err := client.Do(req)
		if err != nil {
			if errors.Is(err, errPublicURL) {
				http.Error(w, errPublicURL.Error(), 400)
				return
			}
			http.Error(w, "Could not reach that PDF. Check the link or choose a file.", 502)
			return
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			http.Error(w, "The website did not provide the PDF. If it requires sign-in, download it and choose the file.", 502)
			return
		}
		if resp.ContentLength > maxPDF {
			http.Error(w, "Choose a PDF up to 32 MB.", 413)
			return
		}
		data, err := io.ReadAll(io.LimitReader(resp.Body, maxPDF+1))
		if err != nil {
			http.Error(w, "The PDF download was interrupted. Try again.", 502)
			return
		}
		if len(data) > maxPDF {
			http.Error(w, "Choose a PDF up to 32 MB.", 413)
			return
		}
		if !bytes.HasPrefix(data, []byte("%PDF-")) {
			http.Error(w, "This link did not return a PDF. Paste the direct PDF link, or download and choose the file.", 422)
			return
		}
		name := path.Base(resp.Request.URL.Path)
		_, params, _ := mime.ParseMediaType(resp.Header.Get("Content-Disposition"))
		if supplied := params["filename"]; supplied != "" {
			name = path.Base(strings.ReplaceAll(supplied, "\\", "/"))
		}
		if !strings.HasSuffix(strings.ToLower(name), ".pdf") || len(name) > 255 {
			name = "Crossword.pdf"
		}
		w.Header().Set("Content-Type", "application/pdf")
		w.Header().Set("X-PDF-Name", url.PathEscape(name))
		w.Write(data)
	}
}
