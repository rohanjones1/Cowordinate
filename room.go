package main

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"strings"
	"sync"
	"time"

	"golang.org/x/net/websocket"
)

type Bounds struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}
type Clues struct {
	Across map[int]string `json:"Across"`
	Down   map[int]string `json:"Down"`
}

type Puzzle struct {
	Date   string `json:"date,omitempty"`
	Clues  *Clues `json:"clues,omitempty"`
	Title  string `json:"title"`
	Page   int    `json:"page"`
	Rows   int    `json:"rows"`
	Cols   int    `json:"cols"`
	Blocks string `json:"blocks"`
	Bounds Bounds `json:"bounds"`
}

func (p Puzzle) valid() bool {
	b := p.Bounds
	if p.Date != "" {
		if _, err := time.Parse(time.DateOnly, p.Date); err != nil {
			return false
		}
	}
	return strings.TrimSpace(p.Title) != "" && len(p.Title) <= 256 && p.Page > 0 && p.Page <= 10000 &&
		p.Rows >= 2 && p.Rows <= 64 && p.Cols >= 2 && p.Cols <= 64 &&
		len(p.Blocks) == p.Rows*p.Cols && strings.Contains(p.Blocks, ".") && strings.Trim(p.Blocks, ".#") == "" &&
		b.X >= 0 && b.Y >= 0 && b.W > 0 && b.H > 0 && b.X+b.W <= 1.000001 && b.Y+b.H <= 1.000001
}

func (p Puzzle) openCell(i int) bool {
	return i >= 0 && i < len(p.Blocks) && p.Blocks[i] == '.'
}

type Board struct {
	Puzzle
	Letters []string `json:"letters"`
	// Correct marks letters a check confirmed. They can no longer be edited.
	Correct []bool    `json:"correct"`
	Updated time.Time `json:"updated"`
}
type cursor struct {
	Cell      int    `json:"cell"`
	Direction string `json:"direction"`
}
type peer struct {
	id        string
	conn      *websocket.Conn
	queue     chan []byte
	position  *cursor
	autoCheck bool
}
type room struct {
	tunnel quickTunnel
	sync.Mutex
	board    Board
	solution string
	pdf      []byte
	peers    map[*peer]bool
}

func randomID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func packet(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return b
}

// All queue operations run under the room lock, preserving snapshot/edit order.
func (r *room) send(p *peer, data []byte) {
	select {
	case p.queue <- data:
	default:
		// A slow reader must not hold up the other solver. Expiring the
		// connection wakes its reader and writer, which handle cleanup.
		p.conn.SetDeadline(time.Now())
	}
}
func (r *room) broadcast(v any) {
	r.broadcastExcept(nil, v)
}

// Cursor updates skip their sender, which already shows its own selection.
func (r *room) broadcastExcept(sender *peer, v any) {
	data := packet(v)
	for p := range r.peers {
		if p != sender {
			r.send(p, data)
		}
	}
}

type message struct {
	Type      string  `json:"type"`
	Cell      *int    `json:"cell"`
	Direction string  `json:"direction"`
	Value     string  `json:"value"`
	Scope     string  `json:"scope"`
	Enabled   bool    `json:"enabled"`
	Next      *cursor `json:"next"`
}

// An edit can carry the editor's new cursor, so typing a letter and
// advancing is one message instead of an edit followed by a cursor.
type editEvent struct {
	Type  string  `json:"type"`
	Cell  int     `json:"cell"`
	Value string  `json:"value"`
	Wrong bool    `json:"wrong,omitempty"`
	ID    string  `json:"id,omitempty"`
	Next  *cursor `json:"next,omitempty"`
}

func validDirection(d string) bool {
	return d == "Across" || d == "Down"
}

// Everyone gets the same edit. Only opted-in peers receive its check result.
func (r *room) broadcastEdit(p *peer, i int, value string, next *cursor) {
	edit := editEvent{Type: "edit", Cell: i, Value: value, Next: next}
	if next != nil {
		edit.ID = p.id
	}
	if !r.incorrect(i, value) {
		r.broadcast(edit)
		if r.autoChecking() && r.correct(i, value) {
			r.confirm([]int{i})
		}
		return
	}
	plain := packet(edit)
	edit.Wrong = true
	marked := packet(edit)
	for p := range r.peers {
		if p.autoCheck {
			r.send(p, marked)
		} else {
			r.send(p, plain)
		}
	}
}

// Called while the room is locked.
func (r *room) autoChecking() bool {
	for p := range r.peers {
		if p.autoCheck {
			return true
		}
	}
	return false
}

// Called while the room is locked. Locks the cells and tells every player.
func (r *room) confirm(cells []int) {
	if len(cells) == 0 {
		return
	}
	for _, i := range cells {
		r.board.Correct[i] = true
	}
	r.broadcast(map[string]any{"type": "confirmed", "cells": cells})
}

func (r *room) apply(p *peer, m message) {
	r.Lock()
	defer r.Unlock()
	switch m.Type {
	case "ping":
		r.send(p, packet(map[string]any{"type": "pong"}))
		return
	case "check":
		if result := r.check(m); result != nil {
			r.send(p, packet(result))
			r.confirm(result.confirmed)
		}
		return
	case "auto-check":
		p.autoCheck = m.Enabled && r.solution != ""
		if p.autoCheck {
			result := r.check(message{Scope: "puzzle"})
			result.Type = "auto-checked"
			r.send(p, packet(result))
			r.confirm(result.confirmed)
		}
		return
	}
	if m.Cell == nil {
		return
	}
	i := *m.Cell
	if !r.board.openCell(i) {
		return
	}
	switch m.Type {
	case "cursor":
		if !validDirection(m.Direction) {
			return
		}
		p.position = &cursor{i, m.Direction}
		r.broadcastExcept(p, map[string]any{"type": "cursor", "id": p.id, "cell": i, "direction": m.Direction})
	case "edit":
		if m.Value != "" && (len(m.Value) != 1 || m.Value[0] < 'A' || m.Value[0] > 'Z') {
			return
		}
		if r.board.Correct[i] {
			// Undo the sender's provisional letter. Nobody else saw it.
			r.send(p, packet(editEvent{Type: "edit", Cell: i, Value: r.board.Letters[i]}))
			return
		}
		next := m.Next
		if next != nil && (!r.board.openCell(next.Cell) || !validDirection(next.Direction)) {
			next = nil
		}
		if next != nil {
			p.position = next
		}
		old := r.board.Letters[i]
		r.board.Letters[i] = m.Value
		r.board.Updated = time.Now().UTC()
		r.broadcastEdit(p, i, m.Value, next)
		// Retyping the same letter must not replay the celebration.
		if old != m.Value && r.solved() {
			r.broadcast(map[string]string{"type": "solved"})
		}
	}
}
func (r *room) connect(conn *websocket.Conn) {
	conn.MaxPayloadBytes = 4096
	p := &peer{id: randomID(), conn: conn, queue: make(chan []byte, 128)}
	r.Lock()
	positions := map[string]*cursor{}
	for other := range r.peers {
		positions[other.id] = other.position
	}
	r.peers[p] = true
	r.send(p, packet(map[string]any{"type": "snapshot", "board": r.board, "self": p.id, "peers": positions, "hasSolution": r.solution != ""}))
	r.broadcast(map[string]any{"type": "join", "id": p.id})
	r.Unlock()
	go func() {
		for data := range p.queue {
			conn.SetWriteDeadline(time.Now().Add(5 * time.Second))
			if err := websocket.Message.Send(conn, string(data)); err != nil {
				conn.Close()
				return
			}
		}
	}()
	defer func() {
		r.Lock()
		delete(r.peers, p)
		close(p.queue)
		r.broadcast(map[string]any{"type": "leave", "id": p.id})
		r.Unlock()
		conn.Close()
	}()
	for {
		conn.SetReadDeadline(time.Now().Add(100 * time.Second))
		var m message
		if err := websocket.JSON.Receive(conn, &m); err != nil {
			return
		}
		r.apply(p, m)
	}
}
