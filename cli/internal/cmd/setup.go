package cmd

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/spf13/cobra"
	"golang.org/x/term"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/commands"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

var stdin = bufio.NewReader(os.Stdin)

func ask(label string) (string, error) {
	fmt.Print(theme.SMuted.Render(label))
	line, err := stdin.ReadString('\n')
	if err != nil && line == "" {
		return "", err
	}
	return strings.TrimSpace(line), nil
}

func askPassword(label string) (string, error) {
	if !isTerminal(os.Stdin) {
		return "", errors.New("no terminal to read a password from; use --password-stdin")
	}
	fmt.Print(theme.SMuted.Render(label))
	raw, err := term.ReadPassword(int(os.Stdin.Fd()))
	fmt.Println()
	return string(raw), err
}

func loginCmd(a *app) *cobra.Command {
	var email string
	var passwordStdin bool
	c := &cobra.Command{
		Use:   "login",
		Short: "Sign in to the nsemble server",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			var err error
			if email == "" {
				if email, err = ask("Email: "); err != nil {
					return err
				}
			}
			var password string
			if passwordStdin {
				raw, err := stdin.ReadString('\n')
				if err != nil && raw == "" {
					return errors.New("no password on stdin")
				}
				password = strings.TrimRight(raw, "\r\n")
			} else if password, err = askPassword("Password: "); err != nil {
				return err
			}
			u, err := a.core.Login(cmd.Context(), email, password)
			if err != nil {
				return err
			}
			success("Signed in as %s", u.Name)
			if a.core.Config().Session == nil {
				muted("Next: nsemble connect")
			}
			return nil
		},
	}
	c.Flags().StringVar(&email, "email", "", "account email")
	c.Flags().BoolVar(&passwordStdin, "password-stdin", false, "read the password from stdin")
	return c
}

func logoutCmd(a *app) *cobra.Command {
	return &cobra.Command{
		Use:   "logout",
		Short: "Sign out and forget the session and agent",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			return a.runSlash(cmd.Context(), "logout", nil)
		},
	}
}

func sessionsCmd(a *app) *cobra.Command {
	return &cobra.Command{
		Use:     "sessions",
		Aliases: []string{"ls"},
		Short:   "List the sessions you can connect to",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			return a.runSlash(cmd.Context(), "sessions", nil)
		},
	}
}

func connectCmd(a *app) *cobra.Command {
	return &cobra.Command{
		Use:   "connect [session-id]",
		Short: "Join a team session",
		Args:  cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			ctx := cmd.Context()
			id := ""
			if len(args) == 1 {
				id = args[0]
			} else {
				picked, err := pickSession(ctx, a)
				if err != nil {
					return err
				}
				id = picked
			}
			return a.runSlash(ctx, "connect", []string{id})
		},
	}
}

// pickSession lists sessions and reads a number, for `nsemble connect` with
// no argument.
func pickSession(ctx context.Context, a *app) (string, error) {
	if !isTerminal(os.Stdin) {
		return "", errors.New("pass a session id: nsemble connect <session-id>")
	}
	list, err := a.core.Sessions(ctx)
	if err != nil {
		return "", err
	}
	if len(list) == 0 {
		return "", errors.New("there are no sessions to connect to yet")
	}
	for i, ws := range list {
		fmt.Printf("  %s %s  %s\n", theme.SFaint.Render(fmt.Sprintf("%d.", i+1)), ws.Name, theme.SFaint.Render(ws.ID))
	}
	choice, err := ask(fmt.Sprintf("Connect to [1-%d]: ", len(list)))
	if err != nil {
		return "", err
	}
	n, err := strconv.Atoi(choice)
	if err != nil || n < 1 || n > len(list) {
		return "", fmt.Errorf("%q is not one of the sessions", choice)
	}
	return list[n-1].ID, nil
}

func disconnectCmd(a *app) *cobra.Command {
	return &cobra.Command{
		Use:   "disconnect",
		Short: "Leave the current session",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			return a.runSlash(cmd.Context(), "disconnect", nil)
		},
	}
}

func agentCmd(a *app) *cobra.Command {
	c := &cobra.Command{
		Use:   "agent",
		Short: "Show the agent that runs your prompts",
		Args:  cobra.NoArgs,
		RunE: func(*cobra.Command, []string) error {
			ag := a.core.Config().AgentForSession()
			if ag == nil {
				return core.ErrNoAgent
			}
			return render(commands.Lines(
				commands.KVLine("agent", ag.Name),
				commands.KVLine("model", ag.Provider+" / "+ag.Model),
				commands.KVLine("scopes", strings.Join(ag.Scopes, ", ")),
				commands.KVLine("token", commands.MaskToken(ag.Token)),
			))
		},
	}

	var name, provider, model string
	setup := &cobra.Command{
		Use:   "setup",
		Short: "Attach a new agent to the connected session",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			if _, ok := core.ProviderByID(provider); !ok {
				ids := make([]string, 0, len(core.Providers))
				for _, p := range core.Providers {
					ids = append(ids, p.ID)
				}
				return fmt.Errorf("unknown provider %q (one of: %s)", provider, strings.Join(ids, ", "))
			}
			ag, err := a.core.SetupAgent(cmd.Context(), core.AgentSpec{Name: name, Provider: provider, Model: model})
			if err != nil {
				return err
			}
			success("%s is attached to %s", ag.Name, a.core.Config().Session.Name)
			return render(commands.Lines(
				commands.KVLine("model", ag.Provider+" / "+ag.Model),
				commands.KVLine("scopes", strings.Join(ag.Scopes, ", ")),
				commands.KVLine("token", commands.MaskToken(ag.Token)+" · saved to your config"),
			))
		},
	}
	setup.Flags().StringVar(&name, "name", "", "agent name (default: \"<your first name> (cli)\")")
	setup.Flags().StringVar(&provider, "provider", "anthropic", "anthropic, openai, xai, ollama, or claude-code")
	setup.Flags().StringVar(&model, "model", "", "model id (default: the provider's default)")
	c.AddCommand(setup)
	return c
}

func statusCmd(a *app) *cobra.Command {
	return &cobra.Command{
		Use:   "status",
		Short: "Show your server, account, session, agent, and limits",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			return a.runSlash(cmd.Context(), "status", nil)
		},
	}
}

func usageCmd(a *app) *cobra.Command {
	return &cobra.Command{
		Use:     "usage",
		Aliases: []string{"limits"},
		Short:   "Show how many prompts you have left",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			return a.runSlash(cmd.Context(), "usage", nil)
		},
	}
}

func configCmd(a *app) *cobra.Command {
	c := &cobra.Command{
		Use:   "config",
		Short: "Show or change saved settings",
		Args:  cobra.NoArgs,
		RunE: func(*cobra.Command, []string) error {
			cfg := a.core.Config()
			path, _ := configPath()
			return render(commands.Lines(
				commands.KVLine("file", path),
				commands.KVLine("server", a.core.Server()),
				commands.KVLine("saved", orNone(cfg.Server)),
			))
		},
	}
	c.AddCommand(&cobra.Command{
		Use:   "server [url]",
		Short: "Save the server URL (no argument resets it to the placeholder API)",
		Args:  cobra.MaximumNArgs(1),
		RunE: func(_ *cobra.Command, args []string) error {
			cfg := a.core.Config()
			cfg.Server = ""
			if len(args) == 1 {
				cfg.Server = strings.TrimRight(args[0], "/")
			}
			if err := cfg.Save(); err != nil {
				return err
			}
			success("Server is %s", a.core.Server())
			return nil
		},
	})
	return c
}

func orNone(s string) string {
	if s == "" {
		return "(none, using the default)"
	}
	return s
}
