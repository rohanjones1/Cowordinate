package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// cloudflared connects from loopback, so these requests would pass hostRequest.
// Only the guest mux's missing routes keep internet guests out of host actions.
func TestPublicRoomHasNoHostActions(t *testing.T) {
	a := newApp(8080)
	id := createFixture(t, a)
	guest := publicRoom(id, a.lookup(id))
	call := func(method, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "http://localhost:8080"+path, strings.NewReader("{}"))
		req.RemoteAddr = "127.0.0.1:1234"
		res := httptest.NewRecorder()
		guest.ServeHTTP(res, req)
		return res
	}
	for _, tt := range []struct{ method, path string }{
		{"POST", "/api/rooms"},
		{"PUT", "/api/rooms/" + id + "/solution"},
		{"GET", "/api/rooms/" + id + "/tunnel"},
		{"POST", "/api/rooms/" + id + "/tunnel"},
		{"DELETE", "/api/rooms/" + id + "/tunnel"},
		{"POST", "/api/pdf-link"},
		{"GET", "/api/rooms/other/pdf"},
		{"GET", "/r/other"},
	} {
		if code := call(tt.method, tt.path).Code; code != http.StatusNotFound && code != http.StatusMethodNotAllowed {
			t.Errorf("%s %s returned %d", tt.method, tt.path, code)
		}
	}
	if res := call("GET", "/api/home"); res.Code != 200 || !strings.Contains(res.Body.String(), `"host":false,"rooms":[]`) {
		t.Errorf("guest home: %d %s", res.Code, res.Body)
	}
	if res := call("GET", "/api/rooms/"+id+"/pdf"); res.Code != 200 || res.Body.String() != "%PDF-1.7\nfixture" {
		t.Errorf("guest PDF: %d", res.Code)
	}
}
