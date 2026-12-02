package main

import (
	"bytes"
	"encoding/json"
	"io"
	"maps"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"golang.org/x/net/websocket"
)

// A pipe still runs the HTTP upgrade and WebSocket framing on both ends.
// It also makes the collaboration tests independent of firewall permissions.
type pipeListener struct {
	connections chan net.Conn
	done        chan struct{}
}

func (l *pipeListener) Accept() (net.Conn, error) {
	select {
	case c := <-l.connections:
		return c, nil
	case <-l.done:
		return nil, net.ErrClosed
	}
}
func (l *pipeListener) Close() error   { close(l.done); return nil }
func (l *pipeListener) Addr() net.Addr { return &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: 8080} }

type event struct {
	Type                       string
	Board                      Board
	Incorrect                  map[int]string
	Checked, Total             int
	Cells                      []int
	Scope                      string
	Wrong                      bool
	HasSolution                bool
	Self, ID, Value, Direction string
	Cell                       int
	Peers                      map[string]*cursor
	Next                       *cursor
}

func receive(t *testing.T, c *websocket.Conn, kind string) event {
	t.Helper()
	c.SetReadDeadline(time.Now().Add(3 * time.Second))
	for {
		var e event
		if err := websocket.JSON.Receive(c, &e); err != nil {
			t.Fatal(err)
		}
		if e.Type == kind {
			return e
		}
	}
}
func startServer(t *testing.T, a *app) *pipeListener {
	t.Helper()
	l := &pipeListener{connections: make(chan net.Conn), done: make(chan struct{})}
	s := &http.Server{Handler: a.routes()}
	go s.Serve(l)
	t.Cleanup(func() { s.Close() })
	return l
}
func join(t *testing.T, l *pipeListener, id string) (*websocket.Conn, event) {
	t.Helper()
	local, server := net.Pipe()
	t.Cleanup(func() { local.Close() })
	l.connections <- server
	cfg, err := websocket.NewConfig("ws://localhost:8080/api/rooms/"+id+"/live", "http://localhost:8080")
	if err != nil {
		t.Fatal(err)
	}
	c, err := websocket.NewClient(cfg, local)
	if err != nil {
		t.Fatal(err)
	}
	return c, receive(t, c, "snapshot")
}
func send(t *testing.T, c *websocket.Conn, m map[string]any) {
	t.Helper()
	if err := websocket.JSON.Send(c, m); err != nil {
		t.Fatal(err)
	}
}
func createFixture(t *testing.T, a *app) string {
	t.Helper()
	var buf bytes.Buffer
	form := multipart.NewWriter(&buf)
	form.WriteField("puzzle", `{"title":"Weekend","clues":{"Across":{"1":"Across one"},"Down":{"1":"Down one"}},"rows":3,"cols":3,"page":1,"blocks":"....#....","bounds":{"x":0.1,"y":0.1,"w":0.8,"h":0.8}}`)
	pdf, _ := form.CreateFormFile("pdf", "test.pdf")
	io.WriteString(pdf, "%PDF-1.7\nfixture")
	form.Close()
	req := httptest.NewRequest("POST", "http://localhost:8080/api/rooms", &buf)
	req.RemoteAddr = "127.0.0.1:1234"
	req.Header.Set("Content-Type", form.FormDataContentType())
	res := httptest.NewRecorder()
	a.routes().ServeHTTP(res, req)
	var result struct{ ID string }
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &result) != nil || !regexp.MustCompile("^[a-f0-9]{24}$").MatchString(result.ID) {
		t.Fatalf("create: %d %s", res.Code, res.Body)
	}
	return result.ID
}
func TestSharedRoom(t *testing.T) {
	a := newApp(8080)
	id := createFixture(t, a)
	l := startServer(t, a)
	host, h := join(t, l, id)
	guest, g := join(t, l, id)
	if g.Board.Clues == nil || g.Board.Clues.Across[1] != "Across one" || g.Board.Clues.Down[1] != "Down one" {
		t.Fatal("missing guest clues")
	}
	if h.Self == g.Self || strings.Join(h.Board.Letters, "") != "" || h.Board.Blocks != "....#...." {
		t.Fatal("incorrect new room")
	}
	send(t, host, map[string]any{"type": "cursor", "cell": 0, "direction": "Across"})
	if e := receive(t, guest, "cursor"); e.ID != h.Self || e.Cell != 0 {
		t.Fatal(e)
	}
	// The sender's own cursor is not echoed back. A ping marks the end of its queue.
	send(t, host, map[string]any{"type": "ping"})
	for e := (event{}); e.Type != "pong"; {
		host.SetReadDeadline(time.Now().Add(3 * time.Second))
		if err := websocket.JSON.Receive(host, &e); err != nil {
			t.Fatal(err)
		}
		if e.Type == "cursor" {
			t.Fatal("cursor echoed to its sender")
		}
	}
	send(t, guest, map[string]any{"type": "cursor", "cell": 8, "direction": "Down"})
	// Send both edits before reading either acknowledgement.
	send(t, host, map[string]any{"type": "edit", "cell": 0, "value": "A"})
	send(t, guest, map[string]any{"type": "edit", "cell": 8, "value": "Z"})
	for _, c := range []*websocket.Conn{host, guest} {
		got := map[int]string{}
		for range 2 {
			e := receive(t, c, "edit")
			got[e.Cell] = e.Value
		}
		if got[0] != "A" || got[8] != "Z" {
			t.Fatal(got)
		}
	}
	send(t, guest, map[string]any{"type": "edit", "cell": 0, "value": "B"})
	if e := receive(t, host, "edit"); e.Cell != 0 || e.Value != "B" {
		t.Fatal(e)
	}
	// An edit can move the editor's cursor without a separate cursor message.
	send(t, host, map[string]any{"type": "edit", "cell": 8, "value": "", "next": map[string]any{"cell": 1, "direction": "Across"}})
	if e := receive(t, host, "edit"); e.Cell != 8 || e.Value != "" {
		t.Fatal(e)
	}
	for {
		if e := receive(t, guest, "edit"); e.Cell == 8 {
			if e.ID != h.Self || e.Next == nil || e.Next.Cell != 1 || e.Next.Direction != "Across" {
				t.Fatal(e)
			}
			break
		}
	}
	late, snapshot := join(t, l, id)
	if snapshot.Peers[h.Self].Cell != 1 || snapshot.Peers[g.Self].Cell != 8 || snapshot.Board.Letters[0] != "B" || snapshot.Board.Letters[8] != "" {
		t.Fatal(snapshot)
	}
	t.Run("solution from the host", func(t *testing.T) {
		path := "http://localhost:8080/api/rooms/" + id + "/solution"
		for _, test := range []struct {
			client, answer string
			status         int
		}{
			{"192.168.1.2:8080", "ACDE#FGHI", http.StatusForbidden},
			{"127.0.0.1:8080", "ABCDEFGHI", http.StatusBadRequest},
			{"127.0.0.1:8080", "ACDE#FGHI", http.StatusNoContent},
		} {
			req := httptest.NewRequest("PUT", path, strings.NewReader(`{"answer":"`+test.answer+`"}`))
			req.RemoteAddr = test.client
			rec := httptest.NewRecorder()
			a.routes().ServeHTTP(rec, req)
			if rec.Code != test.status {
				t.Fatalf("set solution: %d %s", rec.Code, rec.Body)
			}
		}
		receive(t, guest, "solution-ready")
		send(t, guest, map[string]any{"type": "check"})
		result := receive(t, guest, "checked")
		if result.Checked != 1 || len(result.Incorrect) != 1 || result.Incorrect[0] != "B" {
			t.Fatalf("unexpected check: %+v", result)
		}
	})
	t.Run("scoped checks and private auto-check", func(t *testing.T) {
		edit := func(c *websocket.Conn, cell int, value string, wantGuestMark bool) {
			t.Helper()
			send(t, c, map[string]any{"type": "edit", "cell": cell, "value": value})
			hostEdit, guestEdit := receive(t, host, "edit"), receive(t, guest, "edit")
			if hostEdit.Cell != cell || guestEdit.Cell != cell || hostEdit.Value != value || guestEdit.Value != value ||
				hostEdit.Wrong || guestEdit.Wrong != wantGuestMark {
				t.Fatalf("unexpected shared edit: host=%+v guest=%+v", hostEdit, guestEdit)
			}
		}
		edit(guest, 1, "X", false)
		edit(host, 3, "Y", false)
		for _, test := range []struct {
			scope, direction    string
			cell, filled, total int
			cells               []int
			wrong               map[int]string
		}{
			{"square", "", 2, 0, 1, []int{2}, nil},
			{"square", "", 3, 1, 1, []int{3}, map[int]string{3: "Y"}},
			{"word", "Across", 1, 2, 3, []int{0, 1, 2}, map[int]string{0: "B", 1: "X"}},
			{"word", "Down", 3, 2, 3, []int{0, 3, 6}, map[int]string{0: "B", 3: "Y"}},
			{"puzzle", "", 0, 3, 8, nil, map[int]string{0: "B", 1: "X", 3: "Y"}},
		} {
			send(t, guest, map[string]any{"type": "check", "scope": test.scope, "cell": test.cell, "direction": test.direction})
			result := receive(t, guest, "checked")
			if result.Scope != test.scope || result.Checked != test.filled || result.Total != test.total ||
				!slices.Equal(result.Cells, test.cells) || !maps.Equal(result.Incorrect, test.wrong) {
				t.Fatalf("%s %s: unexpected check: %+v", test.scope, test.direction, result)
			}
		}
		confirmed := func(want ...int) {
			t.Helper()
			for _, c := range []*websocket.Conn{host, guest} {
				if e := receive(t, c, "confirmed"); !slices.Equal(e.Cells, want) {
					t.Fatalf("confirmed %v, want %v", e.Cells, want)
				}
			}
		}
		// A check that finds a correct letter locks it for everyone.
		edit(host, 2, "D", false)
		send(t, guest, map[string]any{"type": "check", "scope": "square", "cell": 2})
		confirmed(2)
		send(t, guest, map[string]any{"type": "edit", "cell": 2, "value": "Z"})
		if undo := receive(t, guest, "edit"); undo.Cell != 2 || undo.Value != "D" {
			t.Fatalf("locked edit not undone: %+v", undo)
		}
		// Turning auto-check on locks the correct letters already entered.
		edit(host, 5, "F", false)
		send(t, guest, map[string]any{"type": "auto-check", "enabled": true})
		baseline := receive(t, guest, "auto-checked")
		if !maps.Equal(baseline.Incorrect, map[int]string{0: "B", 1: "X", 3: "Y"}) {
			t.Fatalf("unexpected auto-check baseline: %+v", baseline)
		}
		confirmed(5)
		// While anyone auto-checks, a correct letter locks as it is typed.
		edit(host, 6, "Z", true)
		edit(host, 6, "G", false)
		confirmed(6)
		send(t, guest, map[string]any{"type": "auto-check", "enabled": false})
		// The edit that completes the grid correctly tells everyone it is solved.
		for cell, value := range map[int]string{0: "A", 1: "C", 3: "E", 7: "H"} {
			edit(guest, cell, value, false)
		}
		edit(guest, 8, "I", false)
		receive(t, host, "solved")
		receive(t, guest, "solved")
		edit(guest, 0, "B", false)
		for _, cell := range []int{1, 3, 7, 8} {
			edit(guest, cell, "", false)
		}
	})
	// Closing a socket removes only that participant's cursor.
	late.SetDeadline(time.Now().Add(200 * time.Millisecond))
	late.Close()
	if e := receive(t, host, "leave"); e.ID != snapshot.Self {
		t.Fatal(e)
	}
	_, rejoined := join(t, l, id)
	if !rejoined.HasSolution || !slices.Equal(rejoined.Board.Letters, []string{"B", "", "D", "", "", "F", "G", "", ""}) {
		t.Fatal(rejoined)
	}
	if locks := []bool{false, false, true, false, false, true, true, false, false}; !slices.Equal(rejoined.Board.Correct, locks) {
		t.Fatalf("rejoin locks %v, want %v", rejoined.Board.Correct, locks)
	}
	res := httptest.NewRecorder()
	a.routes().ServeHTTP(res, httptest.NewRequest("GET", "http://192.168.0.2/api/rooms/"+id+"/pdf", nil))
	if res.Code != 200 || res.Header().Get("Content-Type") != "application/pdf" || res.Body.String() != "%PDF-1.7\nfixture" {
		t.Fatal("guest PDF unavailable")
	}
	// Ctrl+C tells connected solvers to dismiss the board.
	go a.endRooms()
	receive(t, host, "ended")
	receive(t, guest, "ended")

	fresh := newApp(8080).routes()
	for _, path := range []string{"/r/" + id, "/api/rooms/" + id + "/pdf", "/api/rooms/" + id + "/live"} {
		res := httptest.NewRecorder()
		fresh.ServeHTTP(res, httptest.NewRequest("GET", path, nil))
		if res.Code != http.StatusNotFound {
			t.Fatalf("old room %s returned %d", path, res.Code)
		}
	}

}
func TestSolved(t *testing.T) {
	r := &room{solution: "AB#C", board: Board{Letters: []string{"", "", "", ""}}}
	for _, test := range []struct {
		letters []string
		want    bool
	}{
		{[]string{"", "", "", ""}, false},
		{[]string{"A", "B", "", ""}, false},
		{[]string{"A", "X", "", "C"}, false},
		{[]string{"A", "B", "", "C"}, true},
	} {
		r.board.Letters = test.letters
		if r.solved() != test.want {
			t.Errorf("solved(%q) = %v, want %v", test.letters, !test.want, test.want)
		}
	}
	r.solution = ""
	if r.solved() {
		t.Error("solved without an answer key")
	}
}
func TestHostOnlyUpload(t *testing.T) {
	a := newApp(8080)
	r := httptest.NewRequest("POST", "http://192.168.1.2:8080/api/rooms", nil)
	w := httptest.NewRecorder()
	a.routes().ServeHTTP(w, r)
	if w.Code != http.StatusForbidden {
		t.Fatalf("non-host upload returned %d", w.Code)
	}
}
