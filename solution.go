package main

import (
	"encoding/json"
	"net/http"
)

func validSolution(solution, blocks string) bool {
	if len(solution) != len(blocks) {
		return false
	}
	for i := range blocks {
		char := solution[i]
		if blocks[i] == '#' {
			if char != '#' {
				return false
			}
		} else if char < 'A' || char > 'Z' {
			return false
		}
	}
	return true
}

func (a *app) setSolution(w http.ResponseWriter, r *http.Request) {
	if !hostRequest(r) || !sameOrigin(r) {
		http.Error(w, "Open Crossplay on localhost to add a solution.", http.StatusForbidden)
		return
	}
	rm := a.lookup(r.PathValue("id"))
	if rm == nil {
		http.NotFound(w, r)
		return
	}
	var input struct {
		Answer string `json:"answer"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&input); err != nil ||
		!validSolution(input.Answer, rm.board.Blocks) {
		http.Error(w, "The answer grid does not match this puzzle.", http.StatusBadRequest)
		return
	}
	rm.Lock()
	defer rm.Unlock()
	// Racing imports from multiple host tabs should keep the first solution.
	if rm.solution == "" {
		rm.solution = input.Answer
		rm.broadcast(map[string]string{"type": "solution-ready"})
	}
	w.WriteHeader(http.StatusNoContent)
}

type checkResult struct {
	Type      string         `json:"type"`
	Available bool           `json:"available"`
	Checked   int            `json:"checked"`
	Incorrect map[int]string `json:"incorrect"`
}

// Called while the room is locked. The result contains entered letters only.
func (r *room) check() checkResult {
	result := checkResult{Type: "checked", Available: r.solution != "", Incorrect: make(map[int]string)}
	if r.solution == "" {
		return result
	}
	for i, value := range r.board.Letters {
		if value == "" {
			continue
		}
		result.Checked++
		if value != string(r.solution[i]) {
			result.Incorrect[i] = value
		}
	}
	return result
}
