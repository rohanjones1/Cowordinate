package main

import (
	"bufio"
	"context"
	"errors"
	"io/fs"
	"net"
	"net/http"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
)

type tunnelStatus struct {
	State   string `json:"state"`
	URL     string `json:"url,omitempty"`
	Message string `json:"message,omitempty"`
}
type tunnelProcess struct {
	cancel context.CancelFunc
	done   chan struct{}
}
type quickTunnel struct {
	mu      sync.Mutex
	process *tunnelProcess
	status  tunnelStatus
	closed  bool
}

func (t *quickTunnel) current() tunnelStatus {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.status.State == "" {
		return tunnelStatus{State: "off"}
	}
	return t.status
}

var quickURL = regexp.MustCompile(`https://[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.trycloudflare\.com(?:[[:space:]|/]|$)`)

// Only the selected room is served on this dedicated loopback listener.
// Host actions and the host's list of rooms are absent even if the proxy
// rewrites Host or attaches forwarding headers.
func publicRoom(id string, rm *room) http.Handler {
	mux := http.NewServeMux()
	ui, _ := fs.Sub(assets, "web")
	mux.Handle("GET /", http.FileServer(http.FS(ui)))
	mux.HandleFunc("GET /api/home", func(w http.ResponseWriter, r *http.Request) {
		respond(w, map[string]any{"host": false, "rooms": []summary{}})
	})
	mux.HandleFunc("GET /r/"+id, serveRoomPage)
	prefix := "GET /api/rooms/" + id
	mux.HandleFunc(prefix+"/pdf", rm.servePDF)
	mux.HandleFunc(prefix+"/links", func(w http.ResponseWriter, r *http.Request) {
		respond(w, []string{strings.TrimSuffix(rm.tunnel.current().URL, "/r/"+id)})
	})
	mux.HandleFunc(prefix+"/live", func(w http.ResponseWriter, r *http.Request) {
		// Compare the browser Origin with the actual public hostname.
		r.Host = strings.TrimPrefix(strings.TrimSuffix(rm.tunnel.current().URL, "/r/"+id), "https://")
		rm.serveLive(w, r)
	})
	return responseHeaders(mux)
}

func (t *quickTunnel) start(id string, guest http.Handler) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.closed || t.process != nil {
		return
	}
	listener, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.status = tunnelStatus{State: "error", Message: "Could not open a local port for this room."}
		return
	}
	t.startLocked(id, guest, listener)
}

// The caller owns the mutex and transfers ownership of listener here.
func (t *quickTunnel) startLocked(id string, guest http.Handler, listener net.Listener) {
	ctx, cancel := context.WithCancel(context.Background())
	cmd := exec.CommandContext(ctx, "cloudflared", "tunnel", "--no-autoupdate", "--url", "http://"+listener.Addr().String())
	logs, err := cmd.StdoutPipe()
	if err == nil {
		cmd.Stderr = cmd.Stdout
		err = cmd.Start()
	}
	if err != nil {
		cancel()
		listener.Close()
		message := "Could not start cloudflared. Check that it is installed and available on PATH."
		if errors.Is(err, exec.ErrNotFound) {
			message = "Install cloudflared on the host (brew install cloudflared on macOS), then try again."
		}
		t.status = tunnelStatus{State: "error", Message: message}
		return
	}

	run := &tunnelProcess{cancel: cancel, done: make(chan struct{})}
	t.process = run
	t.status = tunnelStatus{State: "starting"}
	server := &http.Server{Handler: guest, ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	go func() {
		if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			cancel()
		}
	}()
	timer := time.AfterFunc(45*time.Second, func() {
		t.mu.Lock()
		defer t.mu.Unlock()
		if t.process == run && t.status.State == "starting" {
			t.status = tunnelStatus{State: "error", Message: "Cloudflare took too long to create the link. Check the host’s internet connection and try again."}
			cancel()
		}
	})
	go func() {
		defer close(run.done)
		scanner := bufio.NewScanner(logs)
		scanner.Buffer(make([]byte, 4096), 1<<20)
		for scanner.Scan() {
			base := quickURL.FindString(scanner.Text())
			if base != "" {
				t.mu.Lock()
				if t.process == run && t.status.State == "starting" {
					t.status = tunnelStatus{State: "ready", URL: strings.TrimRight(base, " \t\r\n|/") + "/r/" + id}
					timer.Stop()
				}
				t.mu.Unlock()
			}
		}
		if scanner.Err() != nil {
			cancel()
		}
		cmd.Wait()
		cancel()
		timer.Stop()
		server.Close()
		t.mu.Lock()
		if t.process == run {
			t.process = nil
			if t.status.State != "error" {
				t.status = tunnelStatus{State: "error", Message: "The Cloudflare tunnel closed. Check the host’s internet connection and try again."}
			}
		}
		t.mu.Unlock()
	}()
}

func (t *quickTunnel) stop(shutdown bool) {
	t.mu.Lock()
	run := t.process
	t.closed = t.closed || shutdown
	t.process = nil
	t.status = tunnelStatus{State: "off"}
	if run != nil {
		run.cancel()
	}
	t.mu.Unlock()
	if run != nil {
		<-run.done
	}
}

func (a *app) tunnelAction(w http.ResponseWriter, r *http.Request) {
	if !hostRequest(r) || !sameOrigin(r) {
		http.Error(w, "Open the room on localhost to manage internet sharing.", 403)
		return
	}
	id := r.PathValue("id")
	rm := a.lookup(id)
	if rm == nil {
		http.NotFound(w, r)
		return
	}
	switch r.Method {
	case http.MethodPost:
		rm.tunnel.start(id, publicRoom(id, rm))
	case http.MethodDelete:
		rm.tunnel.stop(false)
	}
	respond(w, rm.tunnel.current())
}
