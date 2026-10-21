package commands

import (
	"context"
	"fmt"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

func init() {
	Register(Command{
		Name:        "sessions",
		Description: "List the sessions you can connect to",
		Busy:        "Loading sessions",
		Run:         sessions,
	})
	Register(Command{
		Name:        "connect",
		Args:        "[session-id]",
		Description: "Join a team session",
		Busy:        "Loading sessions",
		Run:         connect,
	})
	Register(Command{
		Name:        "disconnect",
		Description: "Leave the current session",
		Run:         disconnect,
	})
}

func sessions(ctx context.Context, env *Env, _ []string) Result {
	list, err := env.Core.Sessions(ctx)
	if err != nil {
		return env.Fail(err)
	}
	if len(list) == 0 {
		return Lines(Linef(Muted, "No sessions yet."))
	}
	current := ""
	if s := env.Core.Config().Session; s != nil {
		current = s.ID
	}
	var lines []Line
	for _, ws := range list {
		marker := "  "
		if ws.ID == current {
			marker = theme.SAccent.Render(theme.Bullet) + " "
		}
		lines = append(lines, KVLine(marker+ws.Name, theme.SFaint.Render(sessionDetail(ws))))
	}
	return Result{Lines: lines}
}

func connect(ctx context.Context, env *Env, args []string) Result {
	if len(args) > 0 {
		return join(ctx, env, args[0])
	}
	list, err := env.Core.Sessions(ctx)
	if err != nil {
		return env.Fail(err)
	}
	if len(list) == 0 {
		return Lines(Linef(Muted, "No sessions to connect to yet."))
	}
	current := ""
	if s := env.Core.Config().Session; s != nil {
		current = s.ID
	}
	items := make([]Item, 0, len(list))
	for _, ws := range list {
		items = append(items, Item{Label: ws.Name, Detail: sessionDetail(ws), Value: ws.ID, Current: ws.ID == current})
	}
	return Result{Pick: &Pick{
		Title: "Connect to a session",
		Items: items,
		Busy:  "Joining session",
		Then: func(ctx context.Context, env *Env, item Item) Result {
			return join(ctx, env, item.Value)
		},
	}}
}

func join(ctx context.Context, env *Env, id string) Result {
	ws, dropped, err := env.Core.Connect(ctx, id)
	if err != nil {
		return env.Fail(err)
	}
	lines := []Line{Linef(Success, "Connected to %s", ws.Name)}
	if ws.Goal != "" {
		lines = append(lines, KVLine("goal", ws.Goal))
	}
	switch {
	case dropped:
		lines = append(lines, Linef(Warn, "Your agent belongs to another session. Run %s to set one up here.", env.Cmd(core.ErrNoAgent)))
	case env.Core.Config().AgentForSession() == nil:
		lines = append(lines, Linef(Muted, "Next: %s to set up the agent that runs your prompts", env.Cmd(core.ErrNoAgent)))
	}
	return Result{Lines: lines}
}

func disconnect(_ context.Context, env *Env, _ []string) Result {
	s := env.Core.Config().Session
	if s == nil {
		return Lines(Linef(Muted, "You weren't connected to a session."))
	}
	if err := env.Core.Disconnect(); err != nil {
		return env.Fail(err)
	}
	return Okf("Left %s", s.Name)
}

func sessionDetail(ws api.Workspace) string {
	detail := ws.ID
	if ws.Counts != nil {
		detail += fmt.Sprintf(" · %s · %s", count(ws.Counts.Members, "member"), count(ws.Counts.Agents, "agent"))
	}
	if ws.Role == "" {
		detail += " · not joined"
	}
	return detail
}

func count(n int, noun string) string {
	if n == 1 {
		return "1 " + noun
	}
	return fmt.Sprintf("%d %ss", n, noun)
}
