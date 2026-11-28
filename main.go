package main

import (
	"bytes"
	"embed"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"sort"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/net/websocket"
)

//go:embed web
var assets embed.FS

const maxPDF = 32 << 20

type app struct {
	mu    sync.RWMutex
	rooms map[string]*room
	port  int
}

func newApp(port int) *app {
	return &app{rooms: make(map[string]*room), port: port}
}

func hostRequest(r *http.Request) bool {
	ip, _, _ := net.SplitHostPort(r.RemoteAddr)
	h := r.URL.Hostname()
	if h == "" {
		h = (&url.URL{Host: r.Host}).Hostname()
	}
	return net.ParseIP(ip).IsLoopback() && (strings.EqualFold(h, "localhost") || net.ParseIP(h).IsLoopback())
}
func sameOrigin(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	u, err := url.Parse(origin)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && strings.EqualFold(u.Host, r.Host)
}
func respond(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}
func lanBases(port int) []string {
	type candidate struct {
		address string
		rank    int
	}
	var candidates []candidate
	interfaces, _ := net.Interfaces()
	for _, nic := range interfaces {
		if nic.Flags&net.FlagUp == 0 || nic.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := nic.Addrs()
		for _, addr := range addrs {
			ip, _, err := net.ParseCIDR(addr.String())
			if err != nil || ip.To4() == nil || ip.IsLoopback() || ip.IsLinkLocalUnicast() {
				continue
			}
			rank := 2
			if ip.IsPrivate() {
				rank = 1
			}
			if strings.HasPrefix(nic.Name, "en") || strings.HasPrefix(nic.Name, "wl") || strings.Contains(strings.ToLower(nic.Name), "wi-fi") {
				rank = 0
			}
			candidates = append(candidates, candidate{ip.String(), rank})
		}
	}
	sort.SliceStable(candidates, func(i, j int) bool { return candidates[i].rank < candidates[j].rank })
	out := []string{}
	for _, c := range candidates {
		out = append(out, "http://"+net.JoinHostPort(c.address, strconv.Itoa(port)))
	}
	return out
}
func (a *app) create(w http.ResponseWriter, r *http.Request) {
	if !hostRequest(r) || !sameOrigin(r) {
		http.Error(w, "Open the app on localhost to host a room.", 403)
		return
	}
	const maxUpload = maxPDF + (1 << 20)
	r.Body = http.MaxBytesReader(w, r.Body, maxUpload)
	if err := r.ParseMultipartForm(maxUpload); err != nil {
		http.Error(w, "Choose a PDF up to 32 MB.", 400)
		return
	}
	defer r.MultipartForm.RemoveAll()
	var puzzle Puzzle
	if err := json.Unmarshal([]byte(r.FormValue("puzzle")), &puzzle); err != nil || !puzzle.valid() {
		http.Error(w, "Review the dimensions, selection and open squares.", 400)
		return
	}
	f, h, err := r.FormFile("pdf")
	if err != nil {
		http.Error(w, "Missing PDF.", 400)
		return
	}
	defer f.Close()
	if h.Size > maxPDF {
		http.Error(w, "Choose a PDF up to 32 MB.", 400)
		return
	}
	pdf, err := io.ReadAll(f)
	if err != nil || !bytes.HasPrefix(pdf, []byte("%PDF-")) {
		http.Error(w, "Choose a valid PDF up to 32 MB.", 400)
		return
	}
	rm := &room{
		board: Board{Puzzle: puzzle, Letters: make([]string, len(puzzle.Blocks)), Correct: make([]bool, len(puzzle.Blocks)), Updated: time.Now().UTC()},
		pdf:   pdf,
		peers: make(map[*peer]bool),
	}
	id := randomID()
	a.mu.Lock()
	a.rooms[id] = rm
	a.mu.Unlock()
	respond(w, map[string]string{"id": id})
}

type summary struct {
	ID      string    `json:"id"`
	Title   string    `json:"title"`
	Rows    int       `json:"rows"`
	Cols    int       `json:"cols"`
	Updated time.Time `json:"updated"`
}

func (a *app) lookup(id string) *room {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.rooms[id]
}
func serveRoomPage(w http.ResponseWriter, r *http.Request) {
	http.ServeFileFS(w, r, assets, "web/index.html")
}
func (rm *room) servePDF(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/pdf")
	http.ServeContent(w, r, "puzzle.pdf", time.Time{}, bytes.NewReader(rm.pdf))
}
func (rm *room) serveLive(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(r) {
		http.Error(w, "Origin mismatch", 403)
		return
	}
	websocket.Handler(rm.connect).ServeHTTP(w, r)
}
func (a *app) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/home", func(w http.ResponseWriter, r *http.Request) {
		isHost := hostRequest(r)
		recent := []summary{}
		if isHost {
			a.mu.RLock()
			for id, rm := range a.rooms {
				rm.Lock()
				b := rm.board
				rm.Unlock()
				recent = append(recent, summary{id, b.Title, b.Rows, b.Cols, b.Updated})
			}
			a.mu.RUnlock()
			sort.Slice(recent, func(i, j int) bool { return recent[i].Updated.After(recent[j].Updated) })
		}
		respond(w, map[string]any{"host": isHost, "rooms": recent})
	})
	mux.HandleFunc("POST /api/rooms", a.create)
	mux.HandleFunc("PUT /api/rooms/{id}/solution", a.setSolution)
	mux.HandleFunc("GET /api/rooms/{id}/tunnel", a.tunnelAction)
	mux.HandleFunc("POST /api/rooms/{id}/tunnel", a.tunnelAction)
	mux.HandleFunc("DELETE /api/rooms/{id}/tunnel", a.tunnelAction)
	mux.HandleFunc("POST /api/pdf-link", importPDFLink(pdfLinkClient()))
	mux.HandleFunc("GET /api/rooms/{id}/{action}", func(w http.ResponseWriter, r *http.Request) {
		rm := a.lookup(r.PathValue("id"))
		if rm == nil {
			http.NotFound(w, r)
			return
		}
		switch r.PathValue("action") {
		case "pdf":
			rm.servePDF(w, r)
		case "links":
			bases := lanBases(a.port)
			if hostRequest(r) {
				w.Header().Set("X-Cowordinate-Host", "1")
			} else {
				bases = []string{"http://" + r.Host}
			}
			respond(w, bases)
		case "live":
			rm.serveLive(w, r)
		default:
			http.NotFound(w, r)
		}
	})
	ui, _ := fs.Sub(assets, "web")
	static := http.FileServer(http.FS(ui))
	mux.HandleFunc("GET /r/{id}", func(w http.ResponseWriter, r *http.Request) {
		if a.lookup(r.PathValue("id")) == nil {
			http.Error(w, "This room has ended or the link is incorrect. Ask your host for a new link.", 404)
			return
		}
		serveRoomPage(w, r)
	})
	mux.Handle("GET /", static)
	return responseHeaders(mux)
}

func responseHeaders(mux http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if strings.HasPrefix(r.URL.Path, "/api/") || strings.HasPrefix(r.URL.Path, "/r/") {
			w.Header().Set("Cache-Control", "no-store")
		}
		mux.ServeHTTP(w, r)
	})
}

// Established WebSockets are hijacked connections and outlive HTTP shutdown.
func (a *app) endRooms() {
	var writers sync.WaitGroup
	a.mu.RLock()
	for _, rm := range a.rooms {
		rm.Lock()
		for p := range rm.peers {
			writers.Add(1)
			go func(conn *websocket.Conn) {
				defer writers.Done()
				conn.SetWriteDeadline(time.Now().Add(time.Second))
				websocket.JSON.Send(conn, map[string]string{"type": "ended"})
				conn.Close()
			}(p.conn)
		}
		rm.Unlock()
	}
	a.mu.RUnlock()
	writers.Wait()
	a.mu.RLock()
	defer a.mu.RUnlock()
	for _, rm := range a.rooms {
		rm.tunnel.stop(true)
	}
}

func main() {
	port := flag.Int("port", 8080, "LAN listening port")
	flag.Parse()
	if *port < 1 || *port > 65535 {
		log.Fatal("Port must be between 1 and 65535")
	}
	a := newApp(*port)
	server := http.Server{Addr: fmt.Sprintf(":%d", *port), Handler: a.routes(), ReadHeaderTimeout: 10 * time.Second, IdleTimeout: 120 * time.Second}
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Open http://localhost:%d on this computer to host a crossword.\n", *port)
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, os.Interrupt, syscall.SIGTERM)
	defer signal.Stop(signals)
	serveError := make(chan error, 1)
	go func() { serveError <- server.Serve(listener) }()
	select {
	case err := <-serveError:
		a.endRooms()
		log.Fatal(err)
	case <-signals:
		server.Close()
		a.endRooms()
	}
}
