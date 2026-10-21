package core_test

import (
	"context"
	"errors"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/core"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/stub"
)

// newCore points a fresh config at a fresh stub. Everything below goes over
// real HTTP, so it exercises the same contract the real server must serve.
func newCore(t *testing.T, opts stub.Options) *core.Core {
	t.Helper()
	if opts.StepDelay == 0 {
		opts.StepDelay = 5 * time.Millisecond
	}
	srv := httptest.NewServer(stub.New(opts))
	t.Cleanup(srv.Close)
	t.Setenv("NSEMBLE_CONFIG", filepath.Join(t.TempDir(), "config.json"))
	t.Setenv("NSEMBLE_SERVER", "")
	cfg, err := config.Load()
	if err != nil {
		t.Fatal(err)
	}
	return core.New(cfg, srv.URL, "test")
}

// ready signs in, connects, and sets up an agent.
func ready(t *testing.T, c *core.Core) {
	t.Helper()
	ctx := context.Background()
	if _, err := c.Login(ctx, "archer@nsemble.dev", "password123"); err != nil {
		t.Fatalf("login: %v", err)
	}
	if _, _, err := c.Connect(ctx, "ws_capstone"); err != nil {
		t.Fatalf("connect: %v", err)
	}
	if _, err := c.SetupAgent(ctx, core.AgentSpec{Provider: "anthropic"}); err != nil {
		t.Fatalf("agent setup: %v", err)
	}
}

func TestSetupFlow(t *testing.T) {
	c := newCore(t, stub.Options{})
	ctx := context.Background()

	if err := c.Ready(); !errors.Is(err, core.ErrNotLoggedIn) {
		t.Fatalf("Ready before login = %v, want ErrNotLoggedIn", err)
	}
	if _, err := c.Login(ctx, "archer@nsemble.dev", "short"); err == nil {
		t.Fatal("a 5-character password was accepted")
	}
	u, err := c.Login(ctx, "archer@nsemble.dev", "password123")
	if err != nil || u.Name != "Archer" {
		t.Fatalf("login = %+v, %v", u, err)
	}
	if err := c.Ready(); !errors.Is(err, core.ErrNoSession) {
		t.Fatalf("Ready before connect = %v, want ErrNoSession", err)
	}

	list, err := c.Sessions(ctx)
	if err != nil || len(list) != 2 {
		t.Fatalf("sessions = %v, %v", list, err)
	}
	if _, _, err := c.Connect(ctx, "ws_nope"); !api.IsStatus(err, 404) {
		t.Fatalf("connect to a missing session = %v, want 404", err)
	}
	ws, _, err := c.Connect(ctx, "ws_hackathon")
	if err != nil || ws.Name != "hackathon-brief" {
		t.Fatalf("connect = %+v, %v", ws, err)
	}
	if err := c.Ready(); !errors.Is(err, core.ErrNoAgent) {
		t.Fatalf("Ready before agent = %v, want ErrNoAgent", err)
	}

	a, err := c.SetupAgent(ctx, core.AgentSpec{Provider: "ollama"})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(a.Token, "wam_") || a.Model != "qwen3:8b" || a.Name != "Archer (cli)" {
		t.Fatalf("agent = %+v", a)
	}
	if err := c.Ready(); err != nil {
		t.Fatalf("Ready after setup = %v", err)
	}
	actx, err := c.AgentContext(ctx)
	if err != nil || actx.You.Name != a.Name || actx.Workspace.ID != "ws_hackathon" {
		t.Fatalf("agent context = %+v, %v", actx, err)
	}

	// Switching sessions drops the agent: its token is scoped to the old one.
	if _, dropped, err := c.Connect(ctx, "ws_capstone"); err != nil || !dropped {
		t.Fatalf("switching sessions: dropped=%v err=%v", dropped, err)
	}
	if err := c.Ready(); !errors.Is(err, core.ErrNoAgent) {
		t.Fatalf("Ready after switching = %v, want ErrNoAgent", err)
	}

	// The config round-trips through disk.
	reloaded, err := config.Load()
	if err != nil || reloaded.Session.ID != "ws_capstone" || reloaded.User.Email != "archer@nsemble.dev" {
		t.Fatalf("reloaded config = %+v, %v", reloaded, err)
	}
}

func TestPromptPipeline(t *testing.T) {
	c := newCore(t, stub.Options{})
	ready(t, c)

	var statuses []api.PromptStatus
	p, err := c.RunPrompt(context.Background(), "summarize the plan", func(u core.Update) {
		if u.Prompt != nil {
			statuses = append(statuses, u.Prompt.Status)
		}
	})
	if err != nil {
		t.Fatal(err)
	}
	if p.Status != api.PromptDone || !strings.Contains(p.Output, "summarize the plan") || len(p.Steps) != 3 {
		t.Fatalf("finished prompt = %+v", p)
	}
	if statuses[0] != api.PromptQueued || statuses[len(statuses)-1] != api.PromptDone {
		t.Fatalf("statuses = %v, want queued … done", statuses)
	}
	if l := c.Limits(); !l.Known || l.Limit != 30 || l.Remaining != 29 {
		t.Fatalf("limits after one prompt = %+v", l)
	}
}

func TestPromptFailure(t *testing.T) {
	c := newCore(t, stub.Options{})
	ready(t, c)
	p, err := c.RunPrompt(context.Background(), "break please #fail", func(core.Update) {})
	if err != nil || p.Status != api.PromptFailed || p.Error == "" {
		t.Fatalf("prompt = %+v, %v; want a failed prompt with an error", p, err)
	}
}

func TestPromptInterrupt(t *testing.T) {
	c := newCore(t, stub.Options{StepDelay: 200 * time.Millisecond})
	ready(t, c)
	ctx, cancel := context.WithCancel(context.Background())
	var id string
	_, err := c.RunPrompt(ctx, "take your time", func(u core.Update) {
		if u.Prompt != nil && id == "" {
			id = u.Prompt.ID
			cancel()
		}
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	// RunPrompt cancels on the server before returning.
	p, err := c.GetPrompt(context.Background(), id)
	if err != nil || p.Status != api.PromptCancelled {
		t.Fatalf("server-side prompt = %+v, %v; want cancelled", p, err)
	}
}

func TestPromptQuota(t *testing.T) {
	c := newCore(t, stub.Options{PromptsPerHour: 1})
	ready(t, c)
	if _, err := c.SubmitPrompt(context.Background(), "one"); err != nil {
		t.Fatal(err)
	}
	_, err := c.RunPrompt(context.Background(), "two", func(core.Update) {})
	rl, ok := api.AsRateLimit(err)
	if !ok {
		t.Fatalf("second prompt err = %v, want a rate limit", err)
	}
	// An hour-long wait is past MaxRateWait, so it is reported, not slept on.
	if rl.RetryAfter < time.Minute || rl.Limits.Remaining != 0 {
		t.Fatalf("rate limit = %+v", rl)
	}
}

func TestRequestRateLimit(t *testing.T) {
	c := newCore(t, stub.Options{RequestsPerSecond: 2})
	ctx := context.Background()
	if _, err := c.Login(ctx, "archer@nsemble.dev", "password123"); err != nil {
		t.Fatal(err)
	}
	var limited bool
	for i := 0; i < 5; i++ {
		if _, err := c.Sessions(ctx); err != nil {
			if _, ok := api.AsRateLimit(err); !ok {
				t.Fatalf("err = %v, want a rate limit", err)
			}
			limited = true
		}
	}
	if !limited {
		t.Fatal("5 requests at 2/s were never rate limited")
	}
}

func TestPromptSize(t *testing.T) {
	c := newCore(t, stub.Options{MaxPromptChars: 10})
	ready(t, c)
	ctx := context.Background()
	if _, err := c.Usage(ctx); err != nil {
		t.Fatal(err)
	}
	// Caught client-side once the server's limit is known: no request spent.
	if err := c.ValidatePrompt("this is longer than ten"); err == nil {
		t.Fatal("an oversize prompt passed validation")
	}
	if _, err := c.SubmitPrompt(ctx, "this is longer than ten"); err == nil || api.IsStatus(err, 413) {
		t.Fatalf("SubmitPrompt err = %v, want the client-side size error", err)
	}
}

func TestExpiredSignIn(t *testing.T) {
	c := newCore(t, stub.Options{})
	c.Config().Token = "stub_not_a_real_token"
	if _, err := c.Me(context.Background()); !errors.Is(err, core.ErrSessionExpired) {
		t.Fatalf("Me with a dead token = %v, want ErrSessionExpired", err)
	}
	if c.Config().Token != "" {
		t.Fatal("the dead token was kept")
	}
}

func TestUnreachableServer(t *testing.T) {
	t.Setenv("NSEMBLE_CONFIG", filepath.Join(t.TempDir(), "config.json"))
	cfg, _ := config.Load()
	c := core.New(cfg, "http://127.0.0.1:1", "test")
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	var ne *api.NetworkError
	if _, err := c.Health(ctx); !errors.As(err, &ne) {
		t.Fatalf("err = %v, want a NetworkError", err)
	}
}
