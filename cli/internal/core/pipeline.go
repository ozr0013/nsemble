package core

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
)

// DefaultMaxPromptChars applies until the server reports its own limit.
const DefaultMaxPromptChars = 32_000

// How many times a rate-limited submit waits and tries again before giving
// up, and the longest single wait worth sitting through.
const (
	MaxRateRetries = 3
	MaxRateWait    = 90 * time.Second
)

// PollInterval paces following a prompt: quick at first, so short runs feel
// instant, then backing off so a long run does not hammer the server.
//
// WIRE: polling is the simplest thing the stub can serve. When the server can
// push prompt updates (the existing /ws/events socket, or SSE on
// GET /prompts/{pid}), replace the poll loop here and in tui.poll with a
// subscription; the Update/advance code that consumes prompts stays the same.
func PollInterval(elapsed time.Duration) time.Duration {
	switch {
	case elapsed < 3*time.Second:
		return 300 * time.Millisecond
	case elapsed < 15*time.Second:
		return 700 * time.Millisecond
	case elapsed < time.Minute:
		return 1500 * time.Millisecond
	default:
		return 3 * time.Second
	}
}

// ValidatePrompt rejects what the server would reject, before spending a
// request or a unit of quota on it.
func (c *Core) ValidatePrompt(text string) error {
	if strings.TrimSpace(text) == "" {
		return errors.New("the prompt is empty")
	}
	if n, max := utf8.RuneCountInString(text), c.maxPromptChars(); n > max {
		return fmt.Errorf("the prompt is %d characters; the limit is %d", n, max)
	}
	return nil
}

// SubmitPrompt queues one prompt for the session's agent. It sends once and
// never retries on its own: a rate limit comes back as *api.RateLimitError
// for the caller to wait out where the person can see it.
func (c *Core) SubmitPrompt(ctx context.Context, text string) (*api.Prompt, error) {
	if err := c.Ready(); err != nil {
		return nil, err
	}
	if err := c.ValidatePrompt(text); err != nil {
		return nil, err
	}
	p, err := c.userAPI().SubmitPrompt(ctx, c.cfg.Session.ID, api.SubmitPromptRequest{
		Text:    text,
		AgentID: c.cfg.Agent.ID,
	})
	return p, notOnServer(c.authErr(err), "the prompt pipeline", "POST /api/workspaces/{id}/prompts")
}

func (c *Core) GetPrompt(ctx context.Context, id string) (*api.Prompt, error) {
	if err := c.requireSession(); err != nil {
		return nil, err
	}
	p, err := c.userAPI().GetPrompt(ctx, c.cfg.Session.ID, id)
	return p, c.authErr(err)
}

func (c *Core) CancelPrompt(ctx context.Context, id string) error {
	if err := c.requireSession(); err != nil {
		return err
	}
	_, err := c.userAPI().CancelPrompt(ctx, c.cfg.Session.ID, id)
	return c.authErr(err)
}

// Update is one change while following a prompt.
type Update struct {
	Prompt    *api.Prompt
	RateWait  time.Duration // non-zero while waiting out a rate limit
	RateTries int
}

// RunPrompt submits a prompt and follows it to the end, reporting each change.
// It is the whole pipeline in one blocking call, for `nsemble -p`; the
// interactive session drives the same steps one message at a time so it can
// animate between them. Cancelling ctx interrupts the prompt on the server.
func (c *Core) RunPrompt(ctx context.Context, text string, onUpdate func(Update)) (*api.Prompt, error) {
	var p *api.Prompt
	for tries := 0; ; tries++ {
		var err error
		p, err = c.SubmitPrompt(ctx, text)
		if err == nil {
			break
		}
		rl, ok := api.AsRateLimit(err)
		if !ok || tries >= MaxRateRetries || rl.RetryAfter > MaxRateWait {
			return nil, err
		}
		onUpdate(Update{RateWait: rl.RetryAfter, RateTries: tries + 1})
		if err := sleep(ctx, rl.RetryAfter); err != nil {
			return nil, err
		}
	}
	onUpdate(Update{Prompt: p})

	started := time.Now()
	for !p.Status.Terminal() {
		if err := sleep(ctx, PollInterval(time.Since(started))); err != nil {
			c.cancelQuietly(p.ID)
			return p, err
		}
		next, err := c.GetPrompt(ctx, p.ID)
		if rl, ok := api.AsRateLimit(err); ok {
			if err := sleep(ctx, rl.RetryAfter); err != nil {
				c.cancelQuietly(p.ID)
				return p, err
			}
			continue
		}
		if err != nil {
			if errors.Is(err, context.Canceled) {
				c.cancelQuietly(p.ID)
			}
			return p, err
		}
		p = next
		onUpdate(Update{Prompt: p})
	}
	return p, nil
}

// cancelQuietly tells the server to stop a prompt the caller walked away from.
// It runs on its own short deadline because the caller's context is done.
func (c *Core) cancelQuietly(id string) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = c.CancelPrompt(ctx, id)
}

// CancelInBackground is cancelQuietly for callers that cannot block.
func (c *Core) CancelInBackground(id string) { go c.cancelQuietly(id) }

func sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}
