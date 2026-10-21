package commands

import (
	"context"
	"fmt"
	"strings"
	"time"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

func init() {
	Register(Command{
		Name:        "help",
		Aliases:     []string{"?"},
		Description: "Show commands and shortcuts",
		Anytime:     true,
		Run:         help,
	})
	Register(Command{
		Name:        "clear",
		Description: "Clear the screen",
		Anytime:     true,
		Run:         func(context.Context, *Env, []string) Result { return Result{Clear: true} },
	})
	Register(Command{
		Name:        "exit",
		Aliases:     []string{"quit"},
		Description: "Leave nsemble",
		Anytime:     true,
		Run:         func(context.Context, *Env, []string) Result { return Result{Quit: true} },
	})
	Register(Command{
		Name:        "status",
		Description: "Show your server, account, session, agent, and limits",
		Busy:        "Checking",
		Run:         status,
	})
	Register(Command{
		Name:        "usage",
		Aliases:     []string{"limits"},
		Description: "Show how many prompts you have left",
		Busy:        "Checking limits",
		Run:         usage,
	})
}

func help(_ context.Context, env *Env, _ []string) Result {
	lines := []Line{Linef(Plain, "nsemble %s · prompts go through your agent into the team's session", env.Core.Version), {Kind: Blank}}
	width := 0
	for _, c := range All() {
		if n := len(c.Usage()); n > width {
			width = n
		}
	}
	for _, c := range All() {
		lines = append(lines, Line{Kind: KV, Key: fmt.Sprintf("%-*s", width, c.Usage()), Text: c.Description})
	}
	lines = append(lines,
		Line{Kind: Blank},
		Linef(Muted, "enter send · \\ then enter for a new line · ↑↓ history · tab complete"),
		Linef(Muted, "esc interrupt · ctrl+c clear, twice to exit"),
	)
	return Result{Lines: lines}
}

func status(ctx context.Context, env *Env, _ []string) Result {
	c := env.Core
	cfg := c.Config()
	var lines []Line

	server := c.Server()
	if h, err := c.Health(ctx); err != nil {
		lines = append(lines, Line{Kind: KV, Key: "server", Text: server + theme.SDanger.Render(" · unreachable")})
	} else {
		note := fmt.Sprintf(" · %s %s", h.Service, h.Version)
		if c.IsPlaceholder() {
			note += " · placeholder API"
		}
		lines = append(lines, KVLine("server", server+theme.SFaint.Render(note)))
	}

	if cfg.User != nil {
		lines = append(lines, KVLine("account", fmt.Sprintf("%s <%s>", cfg.User.Name, cfg.User.Email)))
	} else {
		lines = append(lines, KVLine("account", theme.SFaint.Render("not signed in · "+env.Cmd(core.ErrNotLoggedIn))))
	}
	if cfg.Session != nil {
		lines = append(lines, KVLine("session", cfg.Session.Name+theme.SFaint.Render(" ("+cfg.Session.ID+")")))
	} else {
		lines = append(lines, KVLine("session", theme.SFaint.Render("none · "+env.Cmd(core.ErrNoSession))))
	}
	if a := cfg.AgentForSession(); a != nil {
		lines = append(lines, KVLine("agent", fmt.Sprintf("%s · %s / %s · %s", a.Name, a.Provider, a.Model, strings.Join(a.Scopes, ", "))))
	} else {
		lines = append(lines, KVLine("agent", theme.SFaint.Render("none · "+env.Cmd(core.ErrNoAgent))))
	}
	if cfg.User != nil {
		if u, err := c.Usage(ctx); err == nil {
			lines = append(lines, KVLine("limits", usageSummary(u.PromptsUsed, u.PromptsLimit, u.ResetsAt)))
		}
	}
	return Result{Lines: lines}
}

func usage(ctx context.Context, env *Env, _ []string) Result {
	u, err := env.Core.Usage(ctx)
	if err != nil {
		return env.Fail(err)
	}
	return Lines(
		KVLine("prompts", theme.Bar(u.PromptsUsed, u.PromptsLimit, 24)+"  "+usageSummary(u.PromptsUsed, u.PromptsLimit, u.ResetsAt)),
		KVLine("window", u.Window),
		KVLine("max size", fmt.Sprintf("%d characters per prompt", u.MaxPromptChars)),
	)
}

func usageSummary(used, limit int, resets time.Time) string {
	left := limit - used
	if left < 0 {
		left = 0
	}
	return fmt.Sprintf("%d of %d left · resets in %s", left, limit, until(resets))
}

func until(t time.Time) string {
	d := time.Until(t).Round(time.Minute)
	if d < time.Minute {
		return "under a minute"
	}
	if d < time.Hour {
		return fmt.Sprintf("%dm", int(d.Minutes()))
	}
	return fmt.Sprintf("%dh %02dm", int(d.Hours()), int(d.Minutes())%60)
}
