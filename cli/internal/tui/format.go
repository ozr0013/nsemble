package tui

import (
	"fmt"
	"strings"

	"github.com/charmbracelet/lipgloss"
	"github.com/charmbracelet/x/ansi"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/commands"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

// What gets printed into scrollback, in Claude Code's shape: a turn starts
// with a blank line and the person's words, an agent step or reply is a ●
// block, and anything that belongs to the block above hangs off a ⎿.

const gutter = "     " // lines up with the text after "  ⎿  "

func resultPrefix() string { return "  " + theme.SFaint.Render(theme.Result) + "  " }

func wrap(text string, width int) []string {
	if width < 12 {
		width = 12
	}
	return strings.Split(ansi.Wrap(text, width, ""), "\n")
}

func spaces(n int) string {
	if n <= 0 {
		return ""
	}
	return strings.Repeat(" ", n)
}

// echo is the person's own prompt or command, dimmed.
func echo(text string, width int) string {
	var out []string
	for i, line := range wrap(text, width-4) {
		lead := "  "
		if i == 0 {
			lead = theme.Prompt + " "
		}
		out = append(out, theme.SMuted.Render(lead+line))
	}
	return "\n" + strings.Join(out, "\n")
}

// resultBlock renders command output hanging off the line above it.
func resultBlock(lines []commands.Line, width int) string {
	keyWidth := 0
	for _, l := range lines {
		if l.Kind == commands.KV {
			keyWidth = max(keyWidth, lipgloss.Width(l.Key))
		}
	}
	avail := width - len(gutter) - 1
	var out []string
	emit := func(s string) {
		lead := gutter
		if len(out) == 0 {
			lead = resultPrefix()
		}
		out = append(out, lead+s)
	}
	for _, l := range lines {
		switch l.Kind {
		case commands.Blank:
			emit("")
		case commands.KV:
			key := theme.SFaint.Render(l.Key) + spaces(keyWidth-lipgloss.Width(l.Key))
			for i, w := range wrap(l.Text, avail-keyWidth-2) {
				if i > 0 {
					key = spaces(keyWidth)
				}
				emit(key + "  " + w)
			}
		default:
			lead, style := lineStyle(l.Kind)
			for i, w := range wrap(l.Text, avail-lipgloss.Width(lead)) {
				if i > 0 {
					lead = spaces(lipgloss.Width(lead))
				}
				emit(lead + style.Render(w))
			}
		}
	}
	return strings.Join(out, "\n")
}

func lineStyle(kind commands.LineKind) (string, lipgloss.Style) {
	switch kind {
	case commands.Muted:
		return "", theme.SMuted
	case commands.Success:
		return theme.SSuccess.Render(theme.OK) + " ", theme.SText
	case commands.Warn:
		return "", theme.SPending
	case commands.Error:
		return "", theme.SDanger
	default:
		return "", theme.SText
	}
}

// stepBlock is one thing the agent did: a tool call, or a line of narration.
//
// WIRE: real runs will produce richer steps (a proposal with a diff, a
// message to the timeline). Add a Kind per shape in api.PromptStep and a case
// here; unknown kinds already fall back to the plain narration style.
func stepBlock(s api.PromptStep, width int) string {
	if s.Kind != "tool" {
		return "\n" + theme.SFaint.Render(theme.Bullet) + " " + theme.SMuted.Render(s.Title)
	}
	out := "\n" + theme.SAccent.Render(theme.Bullet) + " " + theme.SBold.Render(s.Title)
	if s.Detail != "" {
		out += "\n" + resultBlock([]commands.Line{{Kind: commands.Muted, Text: s.Detail}}, width)
	}
	return out
}

// replyBlock is the agent's answer.
func replyBlock(text string, width int) string {
	lines := wrap(strings.TrimSpace(text), width-3)
	for i, line := range lines {
		lead := "  "
		if i == 0 {
			lead = theme.SText.Render(theme.Bullet) + " "
		}
		lines[i] = lead + theme.SText.Render(line)
	}
	return "\n" + strings.Join(lines, "\n")
}

// welcome is the box printed once the session opens.
func welcome(s snapshot, server, version string, width int) string {
	w := min(width-1, 72)
	label := func(k string) string { return theme.SFaint.Render(fmt.Sprintf("%-9s", k)) }

	session := theme.SFaint.Render("none")
	if s.session != "" {
		session = theme.SText.Render(s.session)
	}
	agent := theme.SFaint.Render("none")
	if s.agent != "" {
		agent = theme.SText.Render(s.agent) + theme.SFaint.Render(" · "+s.model)
	}
	host := strings.TrimPrefix(strings.TrimPrefix(server, "http://"), "https://")
	serverLine := theme.SText.Render(host)
	switch {
	case s.offline:
		serverLine += theme.SDanger.Render(" · offline")
	case s.placeholder:
		serverLine += theme.SFaint.Render(" · placeholder API")
	}

	rows := []string{
		theme.SAccent.Render(theme.Mark) + " " + theme.SBold.Render("Welcome to nsemble") + theme.SFaint.Render(" "+version),
		"",
		theme.SMuted.Render("/help for commands · /status for your setup"),
		"",
		label("session") + session,
		label("agent") + agent,
		label("server") + serverLine,
	}
	return lipgloss.NewStyle().
		Border(lipgloss.RoundedBorder()).
		BorderForeground(theme.AccentStrong).
		Padding(0, 1).
		Width(w - 2).
		Render(strings.Join(rows, "\n"))
}

// gettingStarted lists only the setup still missing, then how to begin.
func gettingStarted(s snapshot) string {
	var steps []string
	if s.user == "" {
		steps = append(steps, theme.SAccent.Render("/login")+theme.SMuted.Render(" to sign in"))
	}
	if s.session == "" {
		steps = append(steps, theme.SAccent.Render("/connect")+theme.SMuted.Render(" to join a team session"))
	}
	if s.agent == "" {
		steps = append(steps, theme.SAccent.Render("/agent")+theme.SMuted.Render(" to set up the agent that runs your prompts"))
	}
	if len(steps) == 0 {
		return ""
	}
	steps = append(steps, theme.SMuted.Render("Type a prompt. It runs through your agent and lands in the session."))
	out := []string{"", " " + theme.SBold.Render("Getting started")}
	for i, st := range steps {
		out = append(out, fmt.Sprintf(" %s %s", theme.SFaint.Render(fmt.Sprintf("%d.", i+1)), st))
	}
	return strings.Join(out, "\n")
}
