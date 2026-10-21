package tui

import (
	"bytes"
	"context"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/x/ansi"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/stub"
)

type syncBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (s *syncBuffer) Write(p []byte) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.b.Write(p)
}

func (s *syncBuffer) String() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return ansi.Strip(s.b.String())
}

// waitFor polls the program's output until it contains want.
func waitFor(t *testing.T, out *syncBuffer, want string) {
	t.Helper()
	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		if strings.Contains(out.String(), want) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("output never contained %q; last output:\n%s", want, tail(out.String(), 2000))
}

func tail(s string, n int) string {
	if len(s) > n {
		return s[len(s)-n:]
	}
	return s
}

func typeText(p *tea.Program, s string) {
	for _, r := range s {
		p.Send(tea.KeyMsg{Type: tea.KeyRunes, Runes: []rune{r}})
	}
}

// TestSession drives the real program end to end against the stub: the boot
// screen, the welcome box, the slash menu, a prompt's steps and reply, and
// exiting with ctrl+c twice.
func TestSession(t *testing.T) {
	srv := httptest.NewServer(stub.New(stub.Options{StepDelay: 15 * time.Millisecond}))
	defer srv.Close()
	t.Setenv("NSEMBLE_CONFIG", filepath.Join(t.TempDir(), "config.json"))
	t.Setenv("NSEMBLE_SERVER", "")

	cfg, _ := config.Load()
	c := core.New(cfg, srv.URL, "test")
	ctx := context.Background()
	if _, err := c.Login(ctx, "archer@nsemble.dev", "password123"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := c.Connect(ctx, "ws_capstone"); err != nil {
		t.Fatal(err)
	}
	if _, err := c.SetupAgent(ctx, core.AgentSpec{Provider: "anthropic"}); err != nil {
		t.Fatal(err)
	}

	out := &syncBuffer{}
	p := tea.NewProgram(newModel(c, Options{}), tea.WithInput(nil), tea.WithOutput(out))
	done := make(chan error, 1)
	go func() { _, err := p.Run(); done <- err }()
	p.Send(tea.WindowSizeMsg{Width: 100, Height: 30})

	waitFor(t, out, "Reaching server")
	waitFor(t, out, "Welcome to nsemble")
	waitFor(t, out, "Archer (cli)")

	typeText(p, "/con")
	waitFor(t, out, "Join a team session")
	p.Send(tea.KeyMsg{Type: tea.KeyEsc})

	p.Send(tea.KeyMsg{Type: tea.KeyCtrlC}) // clears "/con"
	typeText(p, "summarize the plan")
	p.Send(tea.KeyMsg{Type: tea.KeyEnter})
	waitFor(t, out, "wam_context")
	waitFor(t, out, "placeholder reply from the nsemble stub")

	p.Send(tea.KeyMsg{Type: tea.KeyCtrlC})
	waitFor(t, out, "Press Ctrl-C again to exit")
	p.Send(tea.KeyMsg{Type: tea.KeyCtrlC})
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the program did not exit on the second ctrl+c")
	}
}

// TestOfflineStart opens the session with nothing running at the server URL:
// startup must finish and say how to fix it, not hang or exit.
func TestOfflineStart(t *testing.T) {
	t.Setenv("NSEMBLE_CONFIG", filepath.Join(t.TempDir(), "config.json"))
	cfg, _ := config.Load()
	c := core.New(cfg, "http://127.0.0.1:1", "test")

	out := &syncBuffer{}
	p := tea.NewProgram(newModel(c, Options{}), tea.WithInput(nil), tea.WithOutput(out))
	done := make(chan error, 1)
	go func() { _, err := p.Run(); done <- err }()
	p.Send(tea.WindowSizeMsg{Width: 100, Height: 30})

	waitFor(t, out, "offline")
	waitFor(t, out, "/login")
	p.Send(tea.KeyMsg{Type: tea.KeyCtrlD})
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("the program did not exit on ctrl+d")
	}
}
