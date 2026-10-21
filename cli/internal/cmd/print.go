package cmd

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"sync"
	"time"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/theme"
)

// printPrompt is `nsemble -p`: one prompt through the whole pipeline, the
// reply on stdout, and progress on stderr only when stderr is a terminal, so
// `nsemble -p ... | other-tool` gets nothing but the answer.
func (a *app) printPrompt(parent context.Context, prompt, format string) error {
	piped, err := readStdin()
	if err != nil {
		return err
	}
	if piped = strings.TrimSpace(piped); piped != "" {
		if prompt == "" {
			prompt = piped
		} else {
			prompt += "\n\n" + piped
		}
	}
	if strings.TrimSpace(prompt) == "" {
		return errors.New("nothing to send: pass a prompt, or pipe one in")
	}
	if format != "text" && format != "json" {
		return fmt.Errorf("--output-format must be text or json, not %q", format)
	}

	if parent == nil {
		parent = context.Background()
	}
	ctx, stop := signal.NotifyContext(parent, os.Interrupt)
	defer stop()

	sp := startSpinner(theme.RandomVerb())
	shown := 0
	p, err := a.core.RunPrompt(ctx, prompt, func(u core.Update) {
		if u.RateWait > 0 {
			sp.label(fmt.Sprintf("Rate limited, retrying in %s (try %d of %d)", theme.Elapsed(u.RateWait), u.RateTries, core.MaxRateRetries))
			return
		}
		for ; shown < len(u.Prompt.Steps); shown++ {
			s := u.Prompt.Steps[shown]
			line := theme.SAccent.Render(theme.Bullet) + " " + s.Title
			if s.Detail != "" {
				line += theme.SFaint.Render("  " + s.Detail)
			}
			sp.println(line)
		}
	})
	sp.stop()

	if err != nil {
		if errors.Is(err, context.Canceled) {
			return errors.New("interrupted")
		}
		if rl, ok := api.AsRateLimit(err); ok {
			return fmt.Errorf("%s; try again in %s", rl.Message, theme.Elapsed(rl.RetryAfter))
		}
		return err
	}
	if format == "json" {
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(p)
	}
	switch p.Status {
	case api.PromptFailed:
		return errors.New(p.Error)
	case api.PromptCancelled:
		return errors.New("cancelled on the server")
	}
	fmt.Println(p.Output)
	return nil
}

// spinner is the activity line for -p, drawn on stderr. On anything but a
// terminal it does nothing.
type spinner struct {
	mu      sync.Mutex
	on      bool
	text    string
	started time.Time
	frame   int
	done    chan struct{}
	wg      sync.WaitGroup
}

func startSpinner(verb string) *spinner {
	s := &spinner{on: isTerminal(os.Stderr), text: verb + "…", started: time.Now(), done: make(chan struct{})}
	if !s.on {
		return s
	}
	s.wg.Add(1)
	go func() {
		defer s.wg.Done()
		t := time.NewTicker(theme.FrameEvery)
		defer t.Stop()
		for {
			select {
			case <-s.done:
				return
			case <-t.C:
				s.mu.Lock()
				s.frame++
				s.draw()
				s.mu.Unlock()
			}
		}
	}()
	return s
}

func (s *spinner) draw() {
	fmt.Fprintf(os.Stderr, "\r%s %s%s\x1b[K", theme.Pulse(s.frame), theme.Shimmer(s.text, s.frame),
		theme.SFaint.Render(" ("+theme.Elapsed(time.Since(s.started))+" · ctrl+c to interrupt)"))
}

func (s *spinner) label(text string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.text = text
}

func (s *spinner) println(line string) {
	if !s.on {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	fmt.Fprintf(os.Stderr, "\r\x1b[K%s\n", line)
	s.draw()
}

func (s *spinner) stop() {
	if !s.on {
		return
	}
	close(s.done)
	s.wg.Wait()
	fmt.Fprint(os.Stderr, "\r\x1b[K")
}

func configPath() (string, error) { return config.Path() }
