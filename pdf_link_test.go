package main

import (
	"bufio"
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestPDFLinkImport(t *testing.T) {
	// Use HTTP over a pipe so redirects, headers and response bodies exercise
	// the normal transport even when the test runner has no internet access.
	client := pdfLinkClient()
	tr := client.Transport.(*http.Transport)
	tr.DisableKeepAlives = true
	tr.DialContext = func(_ context.Context, _, _ string) (net.Conn, error) {
		local, remote := net.Pipe()
		go func() {
			defer remote.Close()
			req, err := http.ReadRequest(bufio.NewReader(remote))
			if err != nil {
				return
			}
			res := httptest.NewRecorder()
			switch req.URL.Path {
			case "/redirect":
				http.Redirect(res, req, "/download", http.StatusFound)
			case "/download":
				res.Header().Set("Content-Disposition", `attachment; filename="Daily crossword.pdf"`)
				res.WriteString("%PDF-1.7\nfixture")
			case "/login":
				res.WriteString("<html>Sign in</html>")
			case "/large":
				res.Header().Set("Content-Length", "50000000")
			case "/private":
				http.Redirect(res, req, "http://localhost/puzzle.pdf", http.StatusFound)
			default:
				res.WriteHeader(http.StatusNotFound)
			}
			res.Result().Write(remote)
		}()
		return local, nil
	}
	handler := importPDFLink(client)
	for _, tt := range []struct {
		path string
		code int
	}{
		{"/redirect", 200}, {"/login", 422}, {"/large", 413}, {"/missing", 502}, {"/private", 400},
	} {
		t.Run(tt.path, func(t *testing.T) {
			req := httptest.NewRequest("POST", "http://localhost:8080/api/pdf-link", strings.NewReader(`{"url":"http://example.org`+tt.path+`"}`))
			req.RemoteAddr = "127.0.0.1:12345"
			w := httptest.NewRecorder()
			handler(w, req)
			if w.Code != tt.code {
				t.Fatalf("status %d: %s", w.Code, w.Body.String())
			}
			if tt.code == 200 && (w.Body.String() != "%PDF-1.7\nfixture" || w.Header().Get("X-PDF-Name") != "Daily%20crossword.pdf") {
				t.Fatalf("unexpected PDF or filename")
			}
		})
	}
	req := httptest.NewRequest("POST", "http://192.168.1.2/api/pdf-link", nil)
	w := httptest.NewRecorder()
	handler(w, req)
	if w.Code != 403 {
		t.Fatalf("guest import status %d", w.Code)
	}
}

func TestPDFLinkDestinations(t *testing.T) {
	for _, raw := range []string{"file:///puzzle.pdf", "http://127.0.0.1", "http://[::1]", "https://user:password@example.org", "http://192.168.1.1", "http://[::ffff:169.254.1.1]"} {
		u, err := url.Parse(raw)
		if err != nil || validPDFURL(u) {
			t.Errorf("unexpected accepted URL: %s", raw)
		}
	}
}
