package tui

import (
	"fmt"
	"strings"
	"time"

	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

// The live area, redrawn every frame below the scrollback:
//
//	•●· Harmonizing… (4s · esc to interrupt)
//	  ⎿  working · wam_read_doc
//	  ↳ the next prompt, waiting its turn
//
//	╭──────────────────────────────────────╮
//	│ › _                                  │
//	╰──────────────────────────────────────╯
//	  / for commands · ↑ for history          ◈ capstone · Archer (cli) · 29/30 left

const (
	menuRows  = 6
	pickRows  = 8
	queueRows = 3
)

func (m *model) View() string {
	if m.quitting {
		return ""
	}
	if m.mode == modeBoot {
		return m.bootView()
	}
	var parts []string
	if m.job != nil {
		parts = append(parts, m.activity()...)
	}
	parts = append(parts, "")
	switch m.mode {
	case modeAsk:
		parts = append(parts, m.askView(), m.footer("enter to continue · esc to cancel"))
	case modePick:
		parts = append(parts, m.pickView(), m.footer("↑↓ to move · enter to select · esc to cancel"))
	default:
		parts = append(parts, m.inputBox())
		if len(m.menu) > 0 {
			parts = append(parts, m.menuView())
		} else {
			parts = append(parts, m.footer(""))
		}
	}
	return strings.Join(parts, "\n")
}

/* --------------------------------- activity ---------------------------------- */

func (m *model) activity() []string {
	j := m.job
	var head, sub string
	if !j.rateUntil.IsZero() {
		wait := time.Until(j.rateUntil)
		if wait < 0 {
			wait = 0
		}
		head = theme.SPending.Render(theme.PulsePlain(m.frame)+" Rate limited") +
			theme.SFaint.Render(fmt.Sprintf(" (retrying in %s · try %d of %d · esc to cancel)", theme.Elapsed(wait), j.rateTries, core.MaxRateRetries))
		if l := m.snap.limits; l.Known && !l.Reset.IsZero() {
			sub = fmt.Sprintf("%d of %d prompts left · the window resets in %s", l.Remaining, l.Limit, theme.Elapsed(time.Until(l.Reset)))
		}
	} else {
		stop := "esc to interrupt"
		if j.kind == jobCommand {
			stop = "esc to cancel"
		}
		head = theme.Pulse(m.frame) + " " + theme.Shimmer(j.label+"…", m.frame) +
			theme.SFaint.Render(" ("+theme.Elapsed(time.Since(j.started))+" · "+stop+")")
		if j.kind == jobPrompt {
			sub = m.phase(j)
		}
	}

	lines := []string{"", head}
	if sub != "" {
		lines = append(lines, resultPrefix()+theme.SMuted.Render(ansi.Truncate(sub, m.width-8, "…")))
	}
	for i, q := range m.queue {
		if i == queueRows {
			lines = append(lines, "  "+theme.SFaint.Render(fmt.Sprintf("%s and %d more", theme.Queued, len(m.queue)-queueRows)))
			break
		}
		first := strings.SplitN(q, "\n", 2)[0]
		lines = append(lines, "  "+theme.SFaint.Render(theme.Queued+" ")+theme.SMuted.Render(ansi.Truncate(first, m.width-8, "…")))
	}
	return lines
}

// phase says where a prompt is in the pipeline.
func (m *model) phase(j *job) string {
	agent := m.snap.agent
	if agent == "" {
		agent = "your agent"
	}
	p := j.prompt
	switch {
	case p == nil:
		return "sending to " + agent
	case p.Status == api.PromptQueued:
		return "queued for " + agent
	case len(p.Steps) > 0:
		return "working · " + p.Steps[len(p.Steps)-1].Title
	default:
		return agent + " is starting"
	}
}

/* ----------------------------------- input ----------------------------------- */

func (m *model) box(accent bool) lipgloss.Style {
	border := theme.Line
	if accent {
		border = theme.AccentStrong
	}
	return lipgloss.NewStyle().
		Border(lipgloss.RoundedBorder()).
		BorderForeground(border).
		Padding(0, 1).
		Width(m.width - 3)
}

func (m *model) inputBox() string { return m.box(false).Render(m.input.View()) }

func (m *model) askView() string {
	return m.box(true).Render(theme.SBold.Render(m.askReq.Label) + "\n" + m.ask.View())
}

func (m *model) pickView() string {
	p := m.pick
	labelWidth := 0
	for _, it := range p.Items {
		labelWidth = max(labelWidth, lipgloss.Width(it.Label))
	}
	start := 0
	if m.pickSel >= pickRows {
		start = m.pickSel - pickRows + 1
	}
	end := min(len(p.Items), start+pickRows)

	rows := []string{theme.SBold.Render(p.Title), ""}
	for i := start; i < end; i++ {
		it := p.Items[i]
		pointer, label := "  ", theme.SText.Render(it.Label)
		if i == m.pickSel {
			pointer = theme.SAccent.Render(theme.Pointer) + " "
			label = theme.SAccent.Bold(true).Render(it.Label)
		}
		detail := theme.SFaint.Render(it.Detail)
		if it.Current {
			detail += theme.SSuccess.Render(" · current")
		}
		num := theme.SFaint.Render(fmt.Sprintf("%d.", i+1))
		row := pointer + num + " " + label + spaces(labelWidth-lipgloss.Width(it.Label)) + "  " + detail
		rows = append(rows, ansi.Truncate(row, m.width-7, "…"))
	}
	if end < len(p.Items) {
		rows = append(rows, theme.SFaint.Render(fmt.Sprintf("  ↓ %d more", len(p.Items)-end)))
	}
	return m.box(true).Render(strings.Join(rows, "\n"))
}

func (m *model) menuView() string {
	usageWidth := 0
	for _, c := range m.menu {
		usageWidth = max(usageWidth, len(c.Usage()))
	}
	start := 0
	if m.menuSel >= menuRows {
		start = m.menuSel - menuRows + 1
	}
	end := min(len(m.menu), start+menuRows)
	var rows []string
	for i := start; i < end; i++ {
		c := m.menu[i]
		usage := fmt.Sprintf("%-*s", usageWidth, c.Usage())
		row := "  " + theme.SMuted.Render(usage) + "  " + theme.SFaint.Render(c.Description)
		if i == m.menuSel {
			row = "  " + theme.SAccent.Bold(true).Render(usage) + "  " + theme.SText.Render(c.Description)
		}
		rows = append(rows, ansi.Truncate(row, m.width-1, "…"))
	}
	if end < len(m.menu) {
		rows = append(rows, "  "+theme.SFaint.Render(fmt.Sprintf("↓ %d more", len(m.menu)-end)))
	}
	return strings.Join(rows, "\n")
}

/* ---------------------------------- footer ----------------------------------- */

func (m *model) footer(hint string) string {
	left := theme.SFaint.Render(hint)
	switch {
	case m.hint != "" && time.Now().Before(m.hintUntil):
		left = theme.SPending.Render(m.hint)
	case hint != "":
	case m.job != nil:
		left = theme.SFaint.Render("esc to interrupt · enter queues")
	default:
		left = theme.SFaint.Render("/ for commands · ↑ for history")
	}
	left = "  " + left
	// The status shrinks before it disappears: first the agent goes, then all.
	for _, withAgent := range []bool{true, false} {
		right := m.statusLine(withAgent) + " "
		if gap := m.width - 1 - lipgloss.Width(left) - lipgloss.Width(right); gap >= 2 {
			return left + spaces(gap) + right
		}
	}
	return ansi.Truncate(left, m.width-1, "…")
}

func (m *model) statusLine(withAgent bool) string {
	s := m.snap
	var parts []string
	switch {
	case s.offline:
		parts = append(parts, theme.SDanger.Render("offline"))
	case s.session != "":
		parts = append(parts, theme.SAccent.Render(theme.Mark)+" "+theme.SMuted.Render(s.session))
	default:
		parts = append(parts, theme.SFaint.Render("no session"))
	}
	if s.agent != "" && withAgent {
		parts = append(parts, theme.SMuted.Render(s.agent))
	}
	if l := s.limits; l.Known {
		style := theme.SFaint
		if l.Remaining <= max(1, l.Limit/10) {
			style = theme.SPending
		}
		parts = append(parts, style.Render(fmt.Sprintf("%d/%d left", l.Remaining, l.Limit)))
	}
	return strings.Join(parts, theme.SFaint.Render(" · "))
}
