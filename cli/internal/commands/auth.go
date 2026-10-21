package commands

import (
	"context"
	"strings"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
)

func init() {
	Register(Command{
		Name:        "login",
		Description: "Sign in to the nsemble server",
		Run:         login,
	})
	Register(Command{
		Name:        "logout",
		Description: "Sign out and forget the session and agent",
		Run:         logout,
	})
}

func login(_ context.Context, env *Env, _ []string) Result {
	prev := ""
	if u := env.Core.Config().User; u != nil {
		prev = u.Email
	}
	return Result{Ask: &Ask{
		Label:       "Email",
		Placeholder: orDefault(prev, "you@team.dev"),
		Default:     prev,
		Then: func(_ context.Context, env *Env, email string) Result {
			if !strings.Contains(email, "@") {
				return Lines(Linef(Error, "That doesn't look like an email address."))
			}
			return Result{Ask: &Ask{
				Label:  "Password for " + email,
				Secret: true,
				Busy:   "Signing in",
				Then: func(ctx context.Context, env *Env, password string) Result {
					user, err := env.Core.Login(ctx, email, password)
					if err != nil {
						return env.Fail(err)
					}
					res := Okf("Signed in as %s", user.Name)
					if env.Core.Config().Session == nil {
						res.Lines = append(res.Lines, Linef(Muted, "Next: %s to join a session", env.Cmd(core.ErrNoSession)))
					}
					return res
				},
			}}
		},
	}}
}

func logout(_ context.Context, env *Env, _ []string) Result {
	if env.Core.Config().Token == "" {
		return Lines(Linef(Muted, "You weren't signed in."))
	}
	if err := env.Core.Logout(); err != nil {
		return env.Fail(err)
	}
	return Okf("Signed out")
}

func orDefault(s, def string) string {
	if s == "" {
		return def
	}
	return s
}
