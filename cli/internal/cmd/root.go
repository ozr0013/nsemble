// Package cmd is the nsemble command line: `nsemble` opens the interactive
// session, `nsemble -p` sends one prompt and prints the reply, and the
// subcommands do setup from a plain shell. All of them call internal/core;
// the read-only ones reuse the slash commands so their output matches.
package cmd

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/charmbracelet/lipgloss"
	"github.com/spf13/cobra"
	"golang.org/x/term"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/commands"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/tui"
)

// Version is set at build time: -ldflags "-X .../internal/cmd.Version=v0.2.0".
var Version = "0.1.0-dev"

type app struct {
	server string
	core   *core.Core
}

func (a *app) load() error {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("reading config: %w", err)
	}
	a.core = core.New(cfg, a.server, Version)
	return nil
}

func (a *app) env() *commands.Env { return &commands.Env{Core: a.core, Shell: true} }

// Execute runs the CLI and returns the process exit code.
func Execute() int {
	if err := newRoot().Execute(); err != nil {
		printError(err)
		return 1
	}
	return 0
}

func newRoot() *cobra.Command {
	a := &app{}
	var printMode bool
	var format string

	root := &cobra.Command{
		Use:   "nsemble [prompt]",
		Short: "Prompt your agent inside a shared nsemble session",
		Long: "nsemble connects you to a team session and sends your prompts through\n" +
			"your own agent, where the team can see them.\n\n" +
			"  nsemble                 open the interactive session\n" +
			"  nsemble \"query\"         open it and send a first prompt\n" +
			"  nsemble -p \"query\"      send one prompt, print the reply, exit\n" +
			"  cat notes.md | nsemble -p \"summarize\"",
		Version:       Version,
		Args:          cobra.ArbitraryArgs,
		SilenceUsage:  true,
		SilenceErrors: true,
		PersistentPreRunE: func(*cobra.Command, []string) error {
			return a.load()
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			prompt := strings.Join(args, " ")
			if printMode {
				return a.printPrompt(cmd.Context(), prompt, format)
			}
			if !isTerminal(os.Stdin) || !isTerminal(os.Stdout) {
				return errors.New("the interactive session needs a terminal; use -p to send one prompt and print the reply")
			}
			return tui.Run(a.core, tui.Options{InitialPrompt: prompt})
		},
	}
	root.SetVersionTemplate("nsemble {{.Version}}\n")
	root.PersistentFlags().StringVar(&a.server, "server", "", "server URL (overrides $NSEMBLE_SERVER and the saved server)")
	root.Flags().BoolVarP(&printMode, "print", "p", false, "send one prompt, print the reply, and exit")
	root.Flags().StringVar(&format, "output-format", "text", "with -p: text or json")

	root.AddCommand(
		loginCmd(a), logoutCmd(a),
		sessionsCmd(a), connectCmd(a), disconnectCmd(a),
		agentCmd(a),
		statusCmd(a), usageCmd(a),
		configCmd(a),
	)
	return root
}

/* ---------------------------------- output ----------------------------------- */

func success(format string, args ...any) {
	fmt.Println(theme.SSuccess.Render(theme.OK) + " " + fmt.Sprintf(format, args...))
}

func muted(format string, args ...any) {
	fmt.Println(theme.SMuted.Render(fmt.Sprintf(format, args...)))
}

func printError(err error) {
	msg := err.Error()
	var h *core.HintError
	if errors.As(err, &h) {
		msg = fmt.Sprintf("%s Run `%s`.", h.Msg, h.Shell)
	}
	fmt.Fprintln(os.Stderr, theme.SDanger.Render(theme.Fail+" "+msg))
}

// render prints a command result in a shell: no ⎿ gutter, same content.
func render(res commands.Result) error {
	keyWidth := 0
	for _, l := range res.Lines {
		if l.Kind == commands.KV {
			keyWidth = max(keyWidth, lipgloss.Width(l.Key))
		}
	}
	var failed error
	for _, l := range res.Lines {
		switch l.Kind {
		case commands.KV:
			pad := strings.Repeat(" ", keyWidth-lipgloss.Width(l.Key))
			fmt.Printf("%s%s  %s\n", theme.SFaint.Render(l.Key), pad, l.Text)
		case commands.Success:
			success("%s", l.Text)
		case commands.Muted:
			muted("%s", l.Text)
		case commands.Warn:
			fmt.Println(theme.SPending.Render(l.Text))
		case commands.Error:
			failed = errors.New(l.Text)
		case commands.Blank:
			fmt.Println()
		default:
			fmt.Println(l.Text)
		}
	}
	return failed
}

// runSlash runs a read-only slash command as a subcommand.
func (a *app) runSlash(ctx context.Context, name string, args []string) error {
	c, ok := commands.Lookup(name)
	if !ok {
		return fmt.Errorf("no command %q", name)
	}
	if ctx == nil {
		ctx = context.Background()
	}
	return render(c.Run(ctx, a.env(), args))
}

/* ---------------------------------- terminal --------------------------------- */

// byteOrderMark is U+FEFF, spelled as a code point so editors cannot eat it.
var byteOrderMark = string(rune(0xFEFF))

func isTerminal(f *os.File) bool { return term.IsTerminal(int(f.Fd())) }

func readStdin() (string, error) {
	if isTerminal(os.Stdin) {
		return "", nil
	}
	raw, err := io.ReadAll(io.LimitReader(os.Stdin, 4<<20))
	// PowerShell pipes text with a UTF-8 byte order mark; it is not content.
	return strings.TrimPrefix(string(raw), byteOrderMark), err
}
