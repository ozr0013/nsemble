// Package commands is the registry of slash commands for the interactive
// session. A command is data plus a Run function that returns a Result; it
// never draws anything itself. The TUI turns Results into transcript lines,
// prompts, and pickers, so adding a command is one Register call in a new
// file, and the menu, /help, and tab completion pick it up.
package commands

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
)

type Command struct {
	Name        string // without the slash
	Aliases     []string
	Args        string // usage hint, e.g. "[session-id]"
	Description string
	// Busy is the activity label while Run works, e.g. "Connecting". Commands
	// that touch the network must set it: they then run off the UI thread
	// with an animated activity line and can be cancelled with esc. Commands
	// with no Busy label run inline and must return immediately.
	Busy string
	// Anytime commands may run while a prompt is in flight. Leave it false
	// for anything that changes the sign-in, session, or agent underneath it.
	Anytime bool
	Hidden  bool
	Run     func(ctx context.Context, env *Env, args []string) Result
}

// Env is what a command can reach.
type Env struct {
	Core *core.Core
	// Shell is set when a command runs as a terminal subcommand instead of
	// inside the session, so hints say `nsemble login` rather than /login.
	Shell bool
}

// Cmd names the command that fixes a precondition, for where this runs.
func (e *Env) Cmd(h *core.HintError) string {
	if e.Shell {
		return h.Shell
	}
	return h.Slash
}

// Fail turns an error into a result, adding the fix for known preconditions.
func (e *Env) Fail(err error) Result {
	var h *core.HintError
	if errors.As(err, &h) {
		return Lines(Linef(Error, "%s Run %s.", h.Msg, e.Cmd(h)))
	}
	return Lines(Linef(Error, "%s", err.Error()))
}

// Result is what a command produced. Any combination of fields may be set:
// lines print first, then the screen clears, then the follow-up opens.
type Result struct {
	Lines []Line
	Clear bool // clear the screen
	Quit  bool
	Ask   *Ask  // ask for a value, then continue
	Pick  *Pick // choose from a list, then continue
}

type LineKind int

const (
	Plain LineKind = iota
	Muted
	Success
	Warn
	Error
	KV // Key is shown as a label column
	Blank
)

type Line struct {
	Kind LineKind
	Key  string
	Text string
}

// Ask collects one value from the person. Then runs with it, off the UI
// thread under the Busy label, and its Result is handled like any other.
type Ask struct {
	Label       string
	Placeholder string
	Default     string // used when the person submits nothing
	Secret      bool
	Busy        string
	Then        func(ctx context.Context, env *Env, value string) Result
}

// Pick shows a list to choose from with the arrow keys.
type Pick struct {
	Title string
	Items []Item
	Busy  string
	Then  func(ctx context.Context, env *Env, item Item) Result
}

type Item struct {
	Label   string
	Detail  string
	Value   string
	Current bool
}

/* -------------------------------- constructors ------------------------------- */

func Linef(kind LineKind, format string, args ...any) Line {
	return Line{Kind: kind, Text: fmt.Sprintf(format, args...)}
}

func KVLine(key, value string) Line { return Line{Kind: KV, Key: key, Text: value} }

func Lines(lines ...Line) Result { return Result{Lines: lines} }

func Okf(format string, args ...any) Result {
	return Lines(Linef(Success, format, args...))
}

/* ---------------------------------- registry --------------------------------- */

var registry = map[string]*Command{}
var commands []*Command

// Register adds a command. Names and aliases must be unique; a clash is a
// programming error and panics at startup.
func Register(c Command) {
	cmd := c
	for _, n := range append([]string{cmd.Name}, cmd.Aliases...) {
		if _, dup := registry[n]; dup {
			panic("commands: duplicate name /" + n)
		}
		registry[n] = &cmd
	}
	commands = append(commands, &cmd)
	sort.Slice(commands, func(i, j int) bool { return commands[i].Name < commands[j].Name })
}

func Lookup(name string) (*Command, bool) {
	c, ok := registry[strings.ToLower(name)]
	return c, ok
}

// All returns visible commands sorted by name.
func All() []*Command {
	out := make([]*Command, 0, len(commands))
	for _, c := range commands {
		if !c.Hidden {
			out = append(out, c)
		}
	}
	return out
}

// Match ranks visible commands against what was typed after the slash:
// name prefixes first, then alias prefixes, then substrings of the name.
func Match(query string) []*Command {
	q := strings.ToLower(query)
	var prefix, alias, contains []*Command
	for _, c := range All() {
		switch {
		case strings.HasPrefix(c.Name, q):
			prefix = append(prefix, c)
		case hasAliasPrefix(c, q):
			alias = append(alias, c)
		case strings.Contains(c.Name, q):
			contains = append(contains, c)
		}
	}
	return append(append(prefix, alias...), contains...)
}

func hasAliasPrefix(c *Command, q string) bool {
	for _, a := range c.Aliases {
		if strings.HasPrefix(a, q) {
			return true
		}
	}
	return false
}

// Parse splits "/connect ws_1" into the name and its arguments.
func Parse(input string) (name string, args []string, ok bool) {
	s := strings.TrimSpace(input)
	if !strings.HasPrefix(s, "/") || len(s) == 1 {
		return "", nil, false
	}
	fields := strings.Fields(s[1:])
	return strings.ToLower(fields[0]), fields[1:], true
}

// Usage is "/name args" for menus and help.
func (c *Command) Usage() string {
	if c.Args == "" {
		return "/" + c.Name
	}
	return "/" + c.Name + " " + c.Args
}
