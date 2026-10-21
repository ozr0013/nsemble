// Package tui is the interactive nsemble session: a Claude Code style prompt
// loop in nsemble's colors. Finished output is printed into the terminal's
// own scrollback (Bubble Tea's inline mode, as Claude Code does), and only
// the live area is redrawn: the activity line, the input box, and whatever
// menu, question, or picker is open.
//
// One thing runs at a time, a command or a prompt, as the model's job.
// Prompts typed while a job runs wait in a queue and start in order.
package tui

import (
	"context"
	"errors"
	"io"
	"math/rand"
	"strings"
	"time"

	"github.com/charmbracelet/bubbles/textarea"
	"github.com/charmbracelet/bubbles/textinput"
	tea "github.com/charmbracelet/bubbletea"
	"github.com/charmbracelet/lipgloss"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/commands"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

type Options struct {
	InitialPrompt string    // sent as soon as startup finishes, like `claude "query"`
	Input         io.Reader // tests; defaults to the terminal
	Output        io.Writer
}

func Run(c *core.Core, opts Options) error {
	var popts []tea.ProgramOption
	if opts.Input != nil {
		popts = append(popts, tea.WithInput(opts.Input))
	}
	if opts.Output != nil {
		popts = append(popts, tea.WithOutput(opts.Output))
	}
	_, err := tea.NewProgram(newModel(c, opts), popts...).Run()
	return err
}

type mode int

const (
	modeBoot mode = iota
	modeInput
	modeAsk
	modePick
)

type jobKind int

const (
	jobCommand jobKind = iota
	jobPrompt
)

// job is what is running. Messages carry its id, so a late reply for a job
// that was interrupted is recognized and dropped.
type job struct {
	id      int
	kind    jobKind
	label   string
	started time.Time
	ctx     context.Context
	cancel  context.CancelFunc

	text       string
	prompt     *api.Prompt
	stepsShown int
	rateUntil  time.Time
	rateTries  int
}

// snapshot is what the status line shows. It is copied from the config only
// while nothing is running, because running commands write the config.
type snapshot struct {
	user        string
	session     string
	agent       string
	model       string
	limits      api.Limits
	placeholder bool
	offline     bool
}

type model struct {
	core *core.Core
	env  *commands.Env
	opts Options

	width   int
	mode    mode
	frame   int
	ticking bool
	snap    snapshot

	boot *boot

	input    textarea.Model
	menu     []*commands.Command
	menuSel  int
	menuShut string // input for which esc closed the menu

	ask    textinput.Model
	askReq *commands.Ask

	pick    *commands.Pick
	pickSel int

	job    *job
	jobSeq int
	queue  []string

	hist      *history
	hint      string
	hintUntil time.Time
	lastCtrlC time.Time

	out      []string // printed above the live area when this update ends
	quitting bool
}

type (
	frameMsg    struct{}
	hintMsg     struct{}
	bootDoneMsg struct{}
	resultMsg   struct {
		job int
		res commands.Result
	}
	submittedMsg struct {
		job int
		p   *api.Prompt
		err error
	}
	polledMsg struct {
		job int
		p   *api.Prompt
		err error
	}
	pollMsg     struct{ job int }
	resubmitMsg struct{ job int }
)

var placeholders = []string{
	`Try "summarize what the team did today"`,
	`Try "draft the next step of the plan"`,
	`Try "what's waiting for review?"`,
	`Try "propose a fix for the failing smoke test"`,
}

func newModel(c *core.Core, opts Options) *model {
	ta := textarea.New()
	ta.ShowLineNumbers = false
	ta.SetPromptFunc(2, func(line int) string {
		if line == 0 {
			return theme.Prompt + " "
		}
		return "  "
	})
	ta.CharLimit = 0
	ta.MaxHeight = 10
	ta.Placeholder = placeholders[rand.Intn(len(placeholders))]
	ta.FocusedStyle = textarea.Style{
		Base:        lipgloss.NewStyle(),
		CursorLine:  lipgloss.NewStyle(),
		Placeholder: theme.SFaint,
		Prompt:      theme.SAccent,
		Text:        theme.SText,
		EndOfBuffer: theme.SFaint,
	}
	ta.BlurredStyle = ta.FocusedStyle
	// Enter sends; \ then enter, ctrl+j, or alt+enter start a new line.
	ta.KeyMap.InsertNewline.SetKeys("ctrl+j", "alt+enter")
	ta.Focus()

	m := &model{
		core:  c,
		env:   &commands.Env{Core: c},
		opts:  opts,
		width: 80,
		mode:  modeBoot,
		input: ta,
		hist:  loadHistory(c.Config().Dir()),
	}
	m.boot = newBoot(c)
	m.resize(80)
	return m
}

func (m *model) Init() tea.Cmd {
	return tea.Batch(textarea.Blink, m.boot.start(), m.animate())
}

/* ---------------------------------- update ----------------------------------- */

func (m *model) Update(msg tea.Msg) (tea.Model, tea.Cmd) {
	var cmds []tea.Cmd
	switch msg := msg.(type) {
	case tea.WindowSizeMsg:
		m.resize(msg.Width)

	case frameMsg:
		m.frame++
		m.boot.ease()
		if m.animating() {
			cmds = append(cmds, tick())
		} else {
			m.ticking = false
		}

	case hintMsg:
		// Redraws so an expired hint disappears.

	case tea.KeyMsg:
		cmds = append(cmds, m.key(msg))

	case stepDoneMsg:
		cmds = append(cmds, m.boot.done(msg))

	case bootDoneMsg:
		cmds = append(cmds, m.finishBoot())

	case resultMsg:
		if m.current(msg.job) {
			m.endJob()
			cmds = append(cmds, m.apply(msg.res), m.next())
		}

	case submittedMsg:
		cmds = append(cmds, m.submitted(msg))

	case pollMsg:
		if m.current(msg.job) {
			cmds = append(cmds, m.poll(m.job))
		}

	case polledMsg:
		cmds = append(cmds, m.polled(msg))

	case resubmitMsg:
		if m.current(msg.job) {
			m.job.rateUntil = time.Time{}
			cmds = append(cmds, m.submit(m.job))
		}

	default:
		// Cursor blink and anything else the focused input wants.
		var cmd tea.Cmd
		switch m.mode {
		case modeAsk:
			m.ask, cmd = m.ask.Update(msg)
		case modeInput:
			m.input, cmd = m.input.Update(msg)
		}
		cmds = append(cmds, cmd)
	}

	if m.animating() && !m.ticking {
		m.ticking = true
		cmds = append(cmds, tick())
	}
	if m.quitting {
		return m, tea.Sequence(m.flush(), tea.Quit)
	}
	return m, tea.Batch(append(cmds, m.flush())...)
}

func tick() tea.Cmd {
	return tea.Tick(theme.FrameEvery, func(time.Time) tea.Msg { return frameMsg{} })
}

func (m *model) animate() tea.Cmd {
	m.ticking = true
	return tick()
}

func (m *model) animating() bool {
	return m.mode == modeBoot || m.job != nil || !m.boot.settled()
}

func (m *model) current(id int) bool { return m.job != nil && m.job.id == id }

func (m *model) print(s string) { m.out = append(m.out, s) }

func (m *model) flush() tea.Cmd {
	if len(m.out) == 0 {
		return nil
	}
	s := strings.Join(m.out, "\n")
	m.out = nil
	return tea.Println(s)
}

func (m *model) flash(text string) tea.Cmd {
	m.hint, m.hintUntil = text, time.Now().Add(2*time.Second)
	return tea.Tick(2*time.Second+50*time.Millisecond, func(time.Time) tea.Msg { return hintMsg{} })
}

func (m *model) resize(width int) {
	if width < 30 {
		width = 30
	}
	m.width = width
	// Box border (2) + padding (2) + one spare column, so a box never touches
	// the last column and wraps on terminals that auto-wrap there.
	m.input.SetWidth(width - 5)
	m.ask.Width = width - 10
	m.fitInput()
}

// fitInput grows the input box with its content, up to ten rows.
func (m *model) fitInput() {
	w := m.input.Width()
	if w < 1 {
		w = 1
	}
	rows := 0
	for _, line := range strings.Split(m.input.Value(), "\n") {
		rows += 1 + lipgloss.Width(line)/w
	}
	m.input.SetHeight(rows)
}

func (m *model) refresh() {
	cfg := m.core.Config()
	s := snapshot{placeholder: m.core.IsPlaceholder(), offline: m.snap.offline}
	if cfg.User != nil {
		s.user = cfg.User.Name
	}
	if cfg.Session != nil {
		s.session = cfg.Session.Name
	}
	if a := cfg.AgentForSession(); a != nil {
		s.agent, s.model = a.Name, a.Model
	}
	if cfg.Token != "" {
		s.limits = m.core.Limits()
	}
	m.snap = s
}

/* ----------------------------------- boot ------------------------------------ */

func (m *model) finishBoot() tea.Cmd {
	m.mode = modeInput
	m.snap.offline = m.boot.offline()
	m.refresh()
	m.print(welcome(m.snap, m.core.Server(), m.core.Version, m.width))
	if tips := gettingStarted(m.snap); tips != "" {
		m.print(tips)
	}
	for _, s := range m.boot.steps {
		if s.status == stepFailed {
			m.print(resultBlock([]commands.Line{commands.Linef(commands.Error, "%s: %s", s.label, s.detail)}, m.width))
		}
	}
	if m.snap.offline && m.core.Server() == defaultServer() {
		m.print(resultBlock([]commands.Line{commands.Linef(commands.Muted, "Start the placeholder API with: go run ./cmd/nsemble-stub")}, m.width))
	}
	if p := strings.TrimSpace(m.opts.InitialPrompt); p != "" {
		return m.send(p)
	}
	return nil
}

/* ------------------------------------ keys ----------------------------------- */

func (m *model) key(k tea.KeyMsg) tea.Cmd {
	if k.Type == tea.KeyCtrlC {
		return m.ctrlC()
	}
	switch m.mode {
	case modeBoot:
		return nil
	case modeAsk:
		return m.askKey(k)
	case modePick:
		return m.pickKey(k)
	}
	return m.inputKey(k)
}

// ctrlC follows Claude Code: interrupt what is running, else clear the
// input, else ask for a second press before exiting.
func (m *model) ctrlC() tea.Cmd {
	switch {
	case m.mode == modeBoot:
		m.quitting = true
	case m.mode == modeAsk || m.mode == modePick:
		return m.cancelOverlay()
	case m.job != nil:
		return m.interrupt()
	case m.input.Value() != "":
		m.input.Reset()
		m.fitInput()
		m.menu = nil
	case time.Since(m.lastCtrlC) < 2*time.Second:
		m.quitting = true
	default:
		m.lastCtrlC = time.Now()
		return m.flash("Press Ctrl-C again to exit")
	}
	return nil
}

func (m *model) inputKey(k tea.KeyMsg) tea.Cmd {
	switch k.Type {
	case tea.KeyEsc:
		if m.job != nil {
			return m.interrupt()
		}
		if len(m.menu) > 0 {
			m.menuShut, m.menu = m.input.Value(), nil
		}
		return nil

	case tea.KeyCtrlD:
		if m.input.Value() == "" {
			m.quitting = true
		}
		return nil

	case tea.KeyEnter:
		if k.Alt {
			break
		}
		if len(m.menu) > 0 {
			c := m.menu[m.menuSel]
			m.clearInput()
			return m.send("/" + c.Name)
		}
		v := m.input.Value()
		if strings.HasSuffix(v, `\`) {
			m.input.SetValue(strings.TrimSuffix(v, `\`) + "\n")
			m.fitInput()
			return nil
		}
		m.clearInput()
		return m.send(v)

	case tea.KeyTab:
		if len(m.menu) > 0 {
			c := m.menu[m.menuSel]
			m.input.SetValue("/" + c.Name + " ")
			m.menu = nil
		}
		return nil

	case tea.KeyUp:
		if n := len(m.menu); n > 0 {
			m.menuSel = (m.menuSel - 1 + n) % n
			return nil
		}
		if m.input.Line() == 0 {
			if s, ok := m.hist.prev(m.input.Value()); ok {
				m.setInput(s)
			}
			return nil
		}

	case tea.KeyDown:
		if n := len(m.menu); n > 0 {
			m.menuSel = (m.menuSel + 1) % n
			return nil
		}
		if m.input.Line() == m.input.LineCount()-1 {
			if s, ok := m.hist.next(); ok {
				m.setInput(s)
			}
			return nil
		}
	}

	var cmd tea.Cmd
	m.input, cmd = m.input.Update(k)
	m.fitInput()
	m.updateMenu()
	return cmd
}

func (m *model) setInput(s string) {
	m.input.SetValue(s)
	m.fitInput()
	m.updateMenu()
}

func (m *model) clearInput() {
	m.input.Reset()
	m.fitInput()
	m.menu = nil
}

// updateMenu opens the slash menu while the input is a bare "/word".
func (m *model) updateMenu() {
	v := m.input.Value()
	if !strings.HasPrefix(v, "/") || strings.ContainsAny(v, " \n") || v == m.menuShut {
		m.menu = nil
		return
	}
	m.menuShut = ""
	prev := ""
	if len(m.menu) > 0 {
		prev = m.menu[m.menuSel].Name
	}
	m.menu, m.menuSel = commands.Match(v[1:]), 0
	for i, c := range m.menu {
		if c.Name == prev {
			m.menuSel = i
		}
	}
}

func (m *model) askKey(k tea.KeyMsg) tea.Cmd {
	switch k.Type {
	case tea.KeyEsc:
		return m.cancelOverlay()
	case tea.KeyEnter:
		a := m.askReq
		value := strings.TrimSpace(m.ask.Value())
		if a.Secret {
			value = m.ask.Value()
		}
		if value == "" {
			value = a.Default
		}
		if value == "" {
			return m.flash("Enter a value, or esc to cancel")
		}
		m.closeOverlay()
		if !a.Secret {
			m.print(resultBlock([]commands.Line{commands.KVLine(a.Label, value)}, m.width))
		}
		return m.continueWith(a.Busy, func(ctx context.Context) commands.Result { return a.Then(ctx, m.env, value) })
	}
	var cmd tea.Cmd
	m.ask, cmd = m.ask.Update(k)
	return cmd
}

func (m *model) pickKey(k tea.KeyMsg) tea.Cmd {
	n := len(m.pick.Items)
	switch k.String() {
	case "esc":
		return m.cancelOverlay()
	case "up", "k", "shift+tab":
		m.pickSel = (m.pickSel - 1 + n) % n
	case "down", "j", "tab":
		m.pickSel = (m.pickSel + 1) % n
	case "enter":
		p, item := m.pick, m.pick.Items[m.pickSel]
		m.closeOverlay()
		m.print(resultBlock([]commands.Line{commands.Linef(commands.Muted, "%s", item.Label)}, m.width))
		return m.continueWith(p.Busy, func(ctx context.Context) commands.Result { return p.Then(ctx, m.env, item) })
	default:
		if r := k.Runes; len(r) == 1 && r[0] >= '1' && r[0] <= '9' && int(r[0]-'1') < n {
			m.pickSel = int(r[0] - '1')
		}
	}
	return nil
}

func (m *model) openAsk(a *commands.Ask) tea.Cmd {
	ti := textinput.New()
	ti.Prompt = theme.Prompt + " "
	ti.PromptStyle = theme.SAccent
	ti.TextStyle = theme.SText
	ti.PlaceholderStyle = theme.SFaint
	ti.Placeholder = a.Placeholder
	ti.Width = m.width - 10
	if a.Secret {
		ti.EchoMode = textinput.EchoPassword
		ti.EchoCharacter = '•'
	}
	m.ask, m.askReq, m.mode = ti, a, modeAsk
	return m.ask.Focus()
}

func (m *model) openPick(p *commands.Pick) {
	m.pick, m.pickSel, m.mode = p, 0, modePick
	for i, it := range p.Items {
		if it.Current {
			m.pickSel = i
		}
	}
}

func (m *model) closeOverlay() {
	m.mode, m.askReq, m.pick = modeInput, nil, nil
}

func (m *model) cancelOverlay() tea.Cmd {
	m.closeOverlay()
	m.print(resultBlock([]commands.Line{commands.Linef(commands.Muted, "Cancelled")}, m.width))
	return m.next()
}

/* ------------------------------ commands & jobs ------------------------------ */

// send handles one submitted line: a slash command or a prompt.
func (m *model) send(raw string) tea.Cmd {
	text := strings.TrimSpace(raw)
	if text == "" {
		return nil
	}
	m.hist.add(text)
	m.print(echo(text, m.width))

	if name, args, ok := commands.Parse(text); ok {
		c, found := commands.Lookup(name)
		if !found {
			m.print(resultBlock([]commands.Line{commands.Linef(commands.Error, "Unknown command /%s. /help lists them.", name)}, m.width))
			return nil
		}
		if m.job != nil && !c.Anytime {
			m.print(resultBlock([]commands.Line{commands.Linef(commands.Muted, "Wait for the current task, or press esc to interrupt it.")}, m.width))
			return nil
		}
		return m.continueWith(c.Busy, func(ctx context.Context) commands.Result { return c.Run(ctx, m.env, args) })
	}

	if m.job != nil {
		m.queue = append(m.queue, text)
		return nil
	}
	return m.startPrompt(text)
}

// continueWith runs a command step: inline when it has no busy label (it is
// local and instant), otherwise as a cancellable job with an activity line.
func (m *model) continueWith(busy string, fn func(ctx context.Context) commands.Result) tea.Cmd {
	if busy == "" {
		applied := m.apply(fn(context.Background()))
		return tea.Batch(applied, m.next())
	}
	j := m.startJob(jobCommand, busy)
	return func() tea.Msg { return resultMsg{job: j.id, res: fn(j.ctx)} }
}

func (m *model) startJob(kind jobKind, label string) *job {
	ctx, cancel := context.WithCancel(context.Background())
	m.jobSeq++
	m.job = &job{id: m.jobSeq, kind: kind, label: label, started: time.Now(), ctx: ctx, cancel: cancel}
	return m.job
}

func (m *model) endJob() {
	if m.job != nil {
		m.job.cancel()
		m.job = nil
	}
	m.refresh()
}

func (m *model) apply(res commands.Result) tea.Cmd {
	if len(res.Lines) > 0 {
		m.print(resultBlock(res.Lines, m.width))
	}
	m.refresh()
	var cmds []tea.Cmd
	if res.Clear {
		cmds = append(cmds, tea.ClearScreen)
	}
	if res.Quit {
		m.quitting = true
	}
	switch {
	case res.Ask != nil:
		cmds = append(cmds, m.openAsk(res.Ask))
	case res.Pick != nil && len(res.Pick.Items) == 0:
		m.print(resultBlock([]commands.Line{commands.Linef(commands.Muted, "Nothing to choose from.")}, m.width))
	case res.Pick != nil:
		m.openPick(res.Pick)
	}
	return tea.Batch(cmds...)
}

// interrupt stops the running job. Queued prompts come back into the input
// so they can be edited or sent again, as in Claude Code.
func (m *model) interrupt() tea.Cmd {
	j := m.job
	if j == nil {
		return nil
	}
	j.cancel()
	note := "Cancelled"
	if j.kind == jobPrompt {
		note = "Interrupted · tell the agent what to do instead"
		if j.prompt != nil && !j.prompt.Status.Terminal() {
			m.core.CancelInBackground(j.prompt.ID)
		}
	}
	m.print(resultBlock([]commands.Line{commands.Linef(commands.Warn, "%s", note)}, m.width))
	m.endJob()
	if len(m.queue) > 0 {
		m.setInput(strings.Join(m.queue, "\n"))
		m.queue = nil
	}
	return nil
}

// next starts the oldest queued prompt once nothing is running.
func (m *model) next() tea.Cmd {
	if m.job != nil || len(m.queue) == 0 || m.mode != modeInput {
		return nil
	}
	text := m.queue[0]
	m.queue = m.queue[1:]
	return m.startPrompt(text)
}

/* ------------------------------ prompt pipeline ------------------------------ */

func (m *model) startPrompt(text string) tea.Cmd {
	if err := m.core.Ready(); err != nil {
		m.print(resultBlock(m.env.Fail(err).Lines, m.width))
		return m.next()
	}
	if err := m.core.ValidatePrompt(text); err != nil {
		m.print(resultBlock(m.env.Fail(err).Lines, m.width))
		return m.next()
	}
	j := m.startJob(jobPrompt, theme.RandomVerb())
	j.text = text
	return m.submit(j)
}

func (m *model) submit(j *job) tea.Cmd {
	c, id, ctx, text := m.core, j.id, j.ctx, j.text
	return func() tea.Msg {
		p, err := c.SubmitPrompt(ctx, text)
		return submittedMsg{job: id, p: p, err: err}
	}
}

func (m *model) submitted(msg submittedMsg) tea.Cmd {
	if !m.current(msg.job) {
		// Interrupted before the server answered: stop what it queued.
		if msg.p != nil {
			m.core.CancelInBackground(msg.p.ID)
		}
		return nil
	}
	j := m.job
	if msg.err != nil {
		if errors.Is(msg.err, context.Canceled) {
			return nil
		}
		if rl, ok := api.AsRateLimit(msg.err); ok && j.rateTries < core.MaxRateRetries && rl.RetryAfter <= core.MaxRateWait {
			j.rateTries++
			j.rateUntil = time.Now().Add(rl.RetryAfter)
			m.refresh()
			id := j.id
			return tea.Tick(rl.RetryAfter, func(time.Time) tea.Msg { return resubmitMsg{job: id} })
		}
		m.print(resultBlock(m.failLines(msg.err), m.width))
		m.endJob()
		return m.next()
	}
	return m.advance(msg.p)
}

func (m *model) poll(j *job) tea.Cmd {
	c, id, ctx, pid := m.core, j.id, j.ctx, j.prompt.ID
	return func() tea.Msg {
		p, err := c.GetPrompt(ctx, pid)
		return polledMsg{job: id, p: p, err: err}
	}
}

func (m *model) polled(msg polledMsg) tea.Cmd {
	if !m.current(msg.job) {
		return nil
	}
	if msg.err != nil {
		if errors.Is(msg.err, context.Canceled) {
			return nil
		}
		if rl, ok := api.AsRateLimit(msg.err); ok {
			id := m.job.id
			return tea.Tick(rl.RetryAfter, func(time.Time) tea.Msg { return pollMsg{job: id} })
		}
		m.print(resultBlock(m.failLines(msg.err), m.width))
		m.endJob()
		return m.next()
	}
	return m.advance(msg.p)
}

// advance prints whatever is new about the prompt and schedules the next poll
// or finishes it.
func (m *model) advance(p *api.Prompt) tea.Cmd {
	j := m.job
	j.prompt = p
	for ; j.stepsShown < len(p.Steps); j.stepsShown++ {
		m.print(stepBlock(p.Steps[j.stepsShown], m.width))
	}
	m.snap.limits = m.core.Limits()
	if !p.Status.Terminal() {
		id := j.id
		return tea.Tick(core.PollInterval(time.Since(j.started)), func(time.Time) tea.Msg { return pollMsg{job: id} })
	}
	switch p.Status {
	case api.PromptDone:
		m.print(replyBlock(p.Output, m.width))
	case api.PromptFailed:
		m.print(resultBlock([]commands.Line{commands.Linef(commands.Error, "%s", orElse(p.Error, "The agent couldn't finish this prompt."))}, m.width))
	case api.PromptCancelled:
		m.print(resultBlock([]commands.Line{commands.Linef(commands.Warn, "Cancelled on the server")}, m.width))
	}
	m.endJob()
	return m.next()
}

func (m *model) failLines(err error) []commands.Line {
	if rl, ok := api.AsRateLimit(err); ok {
		return []commands.Line{
			commands.Linef(commands.Error, "%s", rl.Message),
			commands.Linef(commands.Muted, "Try again in %s. /usage shows your limits.", theme.Elapsed(rl.RetryAfter)),
		}
	}
	return m.env.Fail(err).Lines
}

func orElse(s, def string) string {
	if s == "" {
		return def
	}
	return s
}
