package main

import (
	"encoding/json"
	"net/http"
	"strings"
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
		http.Error(w, "Open Cowordinate on localhost to add a solution.", http.StatusForbidden)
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
	Scope     string         `json:"scope"`
	Available bool           `json:"available"`
	Cells     []int          `json:"cells,omitempty"`
	Total     int            `json:"total"`
	Checked   int            `json:"checked"`
	Incorrect map[int]string `json:"incorrect"`
	// Correct letters found by this check that are not locked yet.
	confirmed []int
}

// Called while the room is locked. Block squares hold "" and open squares one
// letter, so the joined letters match only when every square is right.
func (r *room) solved() bool {
	return r.solution != "" && strings.Join(r.board.Letters, "") == strings.ReplaceAll(r.solution, "#", "")
}

// Called while the room is locked. Only entered letters can be marked wrong.
func (r *room) correct(i int, value string) bool {
	return r.solution != "" && value != "" && value == string(r.solution[i])
}

// Called while the room is locked. Only entered letters can be marked wrong.
func (r *room) incorrect(i int, value string) bool {
	return r.solution != "" && value != "" && value != string(r.solution[i])
}

func (p Puzzle) entryCells(cell int, direction string) []int {
	stride, start, offset, length := 1, cell-cell%p.Cols, cell%p.Cols, p.Cols
	switch direction {
	case "Across":
	case "Down":
		stride, start, offset, length = p.Cols, cell%p.Cols, cell/p.Cols, p.Rows
	default:
		return nil
	}
	for offset > 0 && p.Blocks[start+(offset-1)*stride] == '.' {
		offset--
	}
	var cells []int
	for ; offset < length; offset++ {
		i := start + offset*stride
		if p.Blocks[i] != '.' {
			break
		}
		cells = append(cells, i)
	}
	return cells
}

// Called while the room is locked. A nil result indicates an invalid selection.
func (r *room) check(m message) *checkResult {
	result := &checkResult{
		Type: "checked", Scope: m.Scope, Available: r.solution != "",
		Incorrect: make(map[int]string),
	}
	switch m.Scope {
	case "", "puzzle":
		result.Scope = "puzzle"
	case "square", "word":
		if m.Cell == nil || !r.board.openCell(*m.Cell) {
			return nil
		}
		result.Cells = []int{*m.Cell}
		if m.Scope == "word" {
			result.Cells = r.board.entryCells(*m.Cell, m.Direction)
			if len(result.Cells) < 2 {
				return nil
			}
		}
	default:
		return nil
	}
	if !result.Available {
		return result
	}
	limit := len(r.board.Letters)
	if result.Cells != nil {
		limit = len(result.Cells)
	}
	for i := range limit {
		if result.Cells != nil {
			i = result.Cells[i]
		}
		if r.board.Blocks[i] == '#' {
			continue
		}
		result.Total++
		value := r.board.Letters[i]
		if value == "" {
			continue
		}
		result.Checked++
		if r.incorrect(i, value) {
			result.Incorrect[i] = value
		} else if !r.board.Correct[i] {
			result.confirmed = append(result.confirmed, i)
		}
	}
	return result
}
