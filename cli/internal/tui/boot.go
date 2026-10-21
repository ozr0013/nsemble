package tui

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

// The loading screen: each thing the session depends on is checked in turn,
// with its own animated line, and a progress bar glides underneath. Steps
// that cannot apply yet (no sign-in, no session) are skipped, not failed, and
// a failure never blocks the session from opening: the welcome screen says
// what is wrong and how to fix it.

type stepStatus int

const (
	stepPending stepStatus = iota
	stepRunning
	stepOK
	stepFailed
	stepSkipped
)

// A step's check sees the outcome of the steps before it, so it can skip
// when something it depends on did not work.
type check func(ctx context.Context, before []stepStatus) (stepStatus, string)

type bootStep struct {
	label  string
	status stepStatus
	detail string
	run    check
}

type stepDoneMsg struct {
	index  int
	status stepStatus
	detail string
}

type boot struct {
	steps    []bootStep
	shown    float64 // eased progress, 0..1
	finished bool
}

const (
	// A step that answers faster than this is held so its line is seen, not
	// flashed: a loading screen that flickers reads as broken.
	minStepTime = 220 * time.Millisecond
	stepTimeout = 10 * time.Second
	// A beat at 100% before the session opens.
	bootLinger = 260 * time.Millisecond
)

const (
	iServer = iota
	iAccount
	iSession
	iAgent
	iLimits
)

func newBoot(c *core.Core) *boot {
	cfg := c.Config()
	b := &boot{}
	b.steps = []bootStep{
		{label: "Reaching server", run: func(ctx context.Context, _ []stepStatus) (stepStatus, string) {
			h, err := c.Health(ctx)
			if err != nil {
				return stepFailed, "can't reach " + c.Server()
			}
			detail := c.Server()
			if c.IsPlaceholder() {
				detail += " · placeholder API"
			} else if h.Version != "" {
				detail += " · " + h.Service + " " + h.Version
			}
			return stepOK, detail
		}},
		{label: "Signing in", run: func(ctx context.Context, before []stepStatus) (stepStatus, string) {
			if before[iServer] != stepOK {
				return stepSkipped, "server unreachable"
			}
			if cfg.Token == "" {
				return stepSkipped, "not signed in"
			}
			u, err := c.Me(ctx)
			if err != nil {
				return stepFailed, describe(err)
			}
			return stepOK, u.Name
		}},
		{label: "Joining session", run: func(ctx context.Context, before []stepStatus) (stepStatus, string) {
			if before[iAccount] != stepOK {
				return stepSkipped, "needs sign-in"
			}
			if cfg.Session == nil {
				return stepSkipped, "none yet"
			}
			ws, err := c.Rejoin(ctx)
			if err != nil {
				return stepFailed, describe(err)
			}
			return stepOK, ws.Name
		}},
		{label: "Waking agent", run: func(ctx context.Context, before []stepStatus) (stepStatus, string) {
			if before[iSession] != stepOK {
				return stepSkipped, "needs a session"
			}
			a := cfg.AgentForSession()
			if a == nil {
				return stepSkipped, "none yet"
			}
			if _, err := c.AgentContext(ctx); err != nil {
				return stepFailed, describe(err)
			}
			return stepOK, fmt.Sprintf("%s · %s / %s", a.Name, a.Provider, a.Model)
		}},
		{label: "Checking limits", run: func(ctx context.Context, before []stepStatus) (stepStatus, string) {
			if before[iAccount] != stepOK {
				return stepSkipped, "needs sign-in"
			}
			u, err := c.Usage(ctx)
			var missing *core.NotOnServerError
			if errors.As(err, &missing) {
				return stepSkipped, "not on this server yet"
			}
			if err != nil {
				return stepFailed, describe(err)
			}
			return stepOK, fmt.Sprintf("%d of %d prompts left this %s", u.PromptsLimit-u.PromptsUsed, u.PromptsLimit, windowName(u.Window))
		}},
	}
	return b
}

func (b *boot) start() tea.Cmd { return b.launch(0) }

func (b *boot) launch(i int) tea.Cmd {
	b.steps[i].status = stepRunning
	before := make([]stepStatus, len(b.steps))
	for j, s := range b.steps {
		before[j] = s.status
	}
	run := b.steps[i].run
	return func() tea.Msg {
		started := time.Now()
		ctx, cancel := context.WithTimeout(context.Background(), stepTimeout)
		status, detail := run(ctx, before)
		cancel()
		if wait := minStepTime - time.Since(started); wait > 0 {
			time.Sleep(wait)
		}
		return stepDoneMsg{index: i, status: status, detail: detail}
	}
}

func (b *boot) done(msg stepDoneMsg) tea.Cmd {
	b.steps[msg.index].status, b.steps[msg.index].detail = msg.status, msg.detail
	if next := msg.index + 1; next < len(b.steps) {
		return b.launch(next)
	}
	b.finished = true
	return tea.Tick(bootLinger, func(time.Time) tea.Msg { return bootDoneMsg{} })
}

func (b *boot) progress() float64 {
	done := 0
	for _, s := range b.steps {
		if s.status != stepPending && s.status != stepRunning {
			done++
		}
	}
	return float64(done) / float64(len(b.steps))
}

// ease moves the shown progress a third of the way to the real progress each
// frame, so the bar glides instead of jumping a step at a time.
func (b *boot) ease() {
	target := b.progress()
	b.shown += (target - b.shown) * 0.34
	if target-b.shown < 0.004 {
		b.shown = target
	}
}

func (b *boot) settled() bool { return b.finished && b.shown >= b.progress() }

func (b *boot) offline() bool { return b.steps[iServer].status == stepFailed }

func (m *model) bootView() string {
	b := m.boot
	labelWidth := 0
	for _, s := range b.steps {
		if w := lipgloss.Width(s.label) + 1; w > labelWidth {
			labelWidth = w
		}
	}
	lines := []string{
		"",
		"  " + theme.SBrand.Render(theme.Mark+" nsemble") + theme.SFaint.Render("  "+m.core.Version),
		"  " + theme.SMuted.Render("one session for your team and its agents"),
		"",
	}
	for _, s := range b.steps {
		var icon, label string
		switch s.status {
		case stepPending:
			icon, label = theme.SFaint.Render(" · "), theme.SFaint.Render(s.label)
		case stepRunning:
			icon, label = theme.Pulse(m.frame), theme.Shimmer(s.label+"…", m.frame)
		case stepOK:
			icon, label = theme.SSuccess.Render(" "+theme.OK+" "), theme.SText.Render(s.label)
		case stepFailed:
			icon, label = theme.SDanger.Render(" "+theme.Fail+" "), theme.SText.Render(s.label)
		case stepSkipped:
			icon, label = theme.SFaint.Render(" "+theme.Skip+" "), theme.SMuted.Render(s.label)
		}
		detail := theme.SFaint.Render(s.detail)
		if s.status == stepFailed {
			detail = theme.SDanger.Render(s.detail)
		}
		pad := strings.Repeat(" ", max(1, labelWidth-lipgloss.Width(label)+1))
		lines = append(lines, "  "+icon+" "+label+pad+detail)
	}
	done := int(b.progress()*float64(len(b.steps)) + 0.5)
	lines = append(lines, "", "  "+theme.Progress(b.shown, 38)+theme.SFaint.Render(fmt.Sprintf("  %d/%d", done, len(b.steps))), "")
	return strings.Join(lines, "\n")
}

// describe shortens an error for a one-line step detail.
func describe(err error) string {
	var h *core.HintError
	if errors.As(err, &h) {
		return strings.TrimSuffix(h.Msg, ".") + " · " + h.Slash
	}
	var ne *api.NetworkError
	if errors.As(err, &ne) {
		return "server unreachable"
	}
	return err.Error()
}

func windowName(w string) string {
	if w == "1h" {
		return "hour"
	}
	return w
}

func defaultServer() string { return config.DefaultServer }
