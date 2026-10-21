package tui

import (
	"bufio"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// history is the up-arrow list of past prompts and commands, kept in a file
// next to the config, one JSON string per line so multi-line prompts survive.
// Answers to questions (passwords included) never reach it: only lines sent
// from the main input do.
type history struct {
	path  string
	items []string
	pos   int    // len(items) means "not browsing"
	draft string // what was typed before browsing started
}

const historyKeep = 500

func loadHistory(dir string) *history {
	h := &history{path: filepath.Join(dir, "history")}
	if f, err := os.Open(h.path); err == nil {
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 64*1024), 1<<20)
		for sc.Scan() {
			var s string
			if json.Unmarshal(sc.Bytes(), &s) == nil && s != "" {
				h.items = append(h.items, s)
			}
		}
		f.Close()
	}
	if len(h.items) > historyKeep {
		h.items = h.items[len(h.items)-historyKeep:]
		h.rewrite()
	}
	h.pos = len(h.items)
	return h
}

func (h *history) add(s string) {
	h.pos, h.draft = len(h.items), ""
	if strings.TrimSpace(s) == "" || (len(h.items) > 0 && h.items[len(h.items)-1] == s) {
		return
	}
	h.items = append(h.items, s)
	h.pos = len(h.items)
	if len(h.items) > 2*historyKeep {
		h.items = h.items[len(h.items)-historyKeep:]
		h.pos = len(h.items)
		h.rewrite()
		return
	}
	_ = os.MkdirAll(filepath.Dir(h.path), 0o700)
	if f, err := os.OpenFile(h.path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600); err == nil {
		line, _ := json.Marshal(s)
		f.Write(append(line, '\n'))
		f.Close()
	}
}

func (h *history) prev(current string) (string, bool) {
	if h.pos == 0 {
		return "", false
	}
	if h.pos == len(h.items) {
		h.draft = current
	}
	h.pos--
	return h.items[h.pos], true
}

func (h *history) next() (string, bool) {
	if h.pos >= len(h.items) {
		return "", false
	}
	h.pos++
	if h.pos == len(h.items) {
		return h.draft, true
	}
	return h.items[h.pos], true
}

func (h *history) rewrite() {
	var b strings.Builder
	for _, s := range h.items {
		line, _ := json.Marshal(s)
		b.Write(line)
		b.WriteByte('\n')
	}
	_ = os.MkdirAll(filepath.Dir(h.path), 0o700)
	_ = os.WriteFile(h.path, []byte(b.String()), 0o600)
}
