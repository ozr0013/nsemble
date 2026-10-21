package commands

import (
	"context"
	"strings"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
)

func init() {
	Register(Command{
		Name:        "agent",
		Args:        "[setup]",
		Description: "Show or set up the agent that runs your prompts",
		Run:         agent,
	})
}

func agent(_ context.Context, env *Env, args []string) Result {
	cfg := env.Core.Config()
	a := cfg.AgentForSession()
	wantsSetup := len(args) > 0 && args[0] == "setup"
	if a != nil && !wantsSetup {
		return Lines(
			KVLine("agent", a.Name),
			KVLine("model", a.Provider+" / "+a.Model),
			KVLine("scopes", strings.Join(a.Scopes, ", ")),
			KVLine("token", maskToken(a.Token)),
			Linef(Muted, "Run %s to replace it.", setupCmd(env)),
		)
	}
	if err := env.Core.Ready(); err != nil && err != core.ErrNoAgent {
		return env.Fail(err)
	}

	items := make([]Item, 0, len(core.Providers))
	for _, p := range core.Providers {
		items = append(items, Item{
			Label:   p.Label,
			Detail:  p.DefaultModel,
			Value:   p.ID,
			Current: a != nil && a.Provider == p.ID,
		})
	}
	return Result{Pick: &Pick{
		Title: "What should your agent run on?",
		Items: items,
		Then: func(_ context.Context, env *Env, item Item) Result {
			provider, _ := core.ProviderByID(item.Value)
			name := env.Core.DefaultAgentName()
			return Result{Ask: &Ask{
				Label:       "Agent name",
				Placeholder: name,
				Default:     name,
				Then: func(_ context.Context, env *Env, name string) Result {
					return Result{Ask: &Ask{
						Label:       "Model",
						Placeholder: provider.DefaultModel,
						Default:     provider.DefaultModel,
						Busy:        "Attaching agent",
						Then: func(ctx context.Context, env *Env, model string) Result {
							return setup(ctx, env, core.AgentSpec{Name: name, Provider: provider.ID, Model: model})
						},
					}}
				},
			}}
		},
	}}
}

func setup(ctx context.Context, env *Env, spec core.AgentSpec) Result {
	a, err := env.Core.SetupAgent(ctx, spec)
	if err != nil {
		return env.Fail(err)
	}
	session := env.Core.Config().Session.Name
	return Lines(
		Linef(Success, "%s is attached to %s", a.Name, session),
		KVLine("model", a.Provider+" / "+a.Model),
		KVLine("scopes", strings.Join(a.Scopes, ", ")+" · every write waits for a human"),
		KVLine("token", maskToken(a.Token)+" · saved to your config"),
		Linef(Muted, "Type a prompt to send it through your agent."),
	)
}

func setupCmd(env *Env) string {
	if env.Shell {
		return "nsemble agent setup"
	}
	return "/agent setup"
}

// MaskToken shows enough of a token to recognize it, never enough to use it.
func MaskToken(t string) string { return maskToken(t) }

func maskToken(t string) string {
	if len(t) <= 12 {
		return "••••"
	}
	return t[:4] + "…" + t[len(t)-4:]
}
