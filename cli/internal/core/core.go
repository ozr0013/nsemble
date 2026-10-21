// Package core is everything the CLI can do, apart from how it is shown. The
// cobra subcommands (internal/cmd) and the interactive session (internal/tui)
// both call it, so each capability is written once and surfaced twice.
package core

import (
	"context"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/config"
)

// HintError is a precondition the person can fix with a command. Slash is
// the in-session command ("/login"), Shell the terminal one ("nsemble login").
type HintError struct {
	Msg   string
	Slash string
	Shell string
}

func (e *HintError) Error() string { return e.Msg }

// NotOnServerError is a feature the connected server does not serve yet:
// the endpoint is in the contract (internal/api) but the server predates it.
type NotOnServerError struct {
	Feature  string
	Endpoint string
}

func (e *NotOnServerError) Error() string {
	return fmt.Sprintf("This server doesn't have %s yet (%s).", e.Feature, e.Endpoint)
}

func notOnServer(err error, feature, endpoint string) error {
	if api.IsMissingEndpoint(err) {
		return &NotOnServerError{Feature: feature, Endpoint: endpoint}
	}
	return err
}

var (
	ErrNotLoggedIn    = &HintError{"You're not signed in.", "/login", "nsemble login"}
	ErrSessionExpired = &HintError{"Your sign-in expired.", "/login", "nsemble login"}
	ErrNoSession      = &HintError{"You're not connected to a session.", "/connect", "nsemble connect"}
	ErrNoAgent        = &HintError{"No agent is set up for this session.", "/agent", "nsemble agent setup"}
)

type Core struct {
	cfg      *config.Config
	override string
	Version  string

	mu        sync.Mutex
	user      *api.Client
	userToken string
	agent     *api.Client
	agentTok  string
	health    *api.Health
	usage     *api.Usage
}

func New(cfg *config.Config, serverOverride, version string) *Core {
	api.UserAgent = "nsemble-cli/" + version
	return &Core{cfg: cfg, override: serverOverride, Version: version}
}

func (c *Core) Config() *config.Config { return c.cfg }

// Server resolves the API base URL: flag, then NSEMBLE_SERVER, then config,
// then the placeholder default.
func (c *Core) Server() string {
	for _, s := range []string{c.override, os.Getenv("NSEMBLE_SERVER"), c.cfg.Server} {
		if s != "" {
			return strings.TrimRight(s, "/")
		}
	}
	return config.DefaultServer
}

// IsPlaceholder reports whether the last health check reached the stub.
func (c *Core) IsPlaceholder() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.health != nil && c.health.Service == "nsemble-stub"
}

func (c *Core) userAPI() *api.Client {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.user == nil || c.userToken != c.cfg.Token || c.user.BaseURL() != c.Server() {
		c.user, c.userToken = api.New(c.Server(), c.cfg.Token), c.cfg.Token
	}
	return c.user
}

func (c *Core) agentAPI() (*api.Client, error) {
	a := c.cfg.AgentForSession()
	if a == nil {
		return nil, ErrNoAgent
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.agent == nil || c.agentTok != a.Token || c.agent.BaseURL() != c.Server() {
		c.agent, c.agentTok = api.New(c.Server(), a.Token), a.Token
	}
	return c.agent, nil
}

// authErr turns a 401 on a member call into "sign in again" and forgets the
// dead token, so the next start does not try it.
func (c *Core) authErr(err error) error {
	if api.IsStatus(err, 401) {
		c.cfg.Token, c.cfg.User = "", nil
		_ = c.cfg.Save()
		return ErrSessionExpired
	}
	return err
}

func (c *Core) requireLogin() error {
	if c.cfg.Token == "" {
		return ErrNotLoggedIn
	}
	return nil
}

func (c *Core) requireSession() error {
	if err := c.requireLogin(); err != nil {
		return err
	}
	if c.cfg.Session == nil {
		return ErrNoSession
	}
	return nil
}

/* ---------------------------------- server ----------------------------------- */

func (c *Core) Health(ctx context.Context) (*api.Health, error) {
	h, err := c.userAPI().Health(ctx)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	c.health = h
	c.mu.Unlock()
	return h, nil
}

/* ----------------------------------- auth ------------------------------------ */

func (c *Core) Login(ctx context.Context, email, password string) (*api.User, error) {
	res, err := api.New(c.Server(), "").Login(ctx, strings.TrimSpace(email), password)
	if err != nil {
		return nil, err
	}
	// A different account cannot use the previous account's session or agent.
	if c.cfg.User != nil && c.cfg.User.ID != res.User.ID {
		c.cfg.Session, c.cfg.Agent = nil, nil
	}
	c.cfg.Token, c.cfg.User = res.Token, &res.User
	return &res.User, c.cfg.Save()
}

func (c *Core) Logout() error {
	c.cfg.Token, c.cfg.User, c.cfg.Session, c.cfg.Agent = "", nil, nil, nil
	return c.cfg.Save()
}

// Me confirms the saved sign-in still works.
func (c *Core) Me(ctx context.Context) (*api.User, error) {
	if err := c.requireLogin(); err != nil {
		return nil, err
	}
	u, err := c.userAPI().Me(ctx)
	if err != nil {
		return nil, c.authErr(err)
	}
	c.cfg.User = u
	return u, nil
}

/* --------------------------------- sessions ---------------------------------- */

func (c *Core) Sessions(ctx context.Context) ([]api.Workspace, error) {
	if err := c.requireLogin(); err != nil {
		return nil, err
	}
	ws, err := c.userAPI().ListWorkspaces(ctx)
	return ws, c.authErr(err)
}

// Connect joins a session and makes it current. It reports whether the agent
// that was set up belongs to a different session and so no longer applies.
func (c *Core) Connect(ctx context.Context, id string) (ws *api.Workspace, agentDropped bool, err error) {
	if err := c.requireLogin(); err != nil {
		return nil, false, err
	}
	ws, err = c.userAPI().JoinWorkspace(ctx, strings.TrimSpace(id))
	if err != nil {
		return nil, false, c.authErr(err)
	}
	agentDropped = c.cfg.Agent != nil && c.cfg.Agent.SessionID != ws.ID
	c.cfg.Session = &config.Session{ID: ws.ID, Name: ws.Name}
	return ws, agentDropped, c.cfg.Save()
}

// Rejoin confirms the saved session still exists and we are still in it.
func (c *Core) Rejoin(ctx context.Context) (*api.Workspace, error) {
	if err := c.requireSession(); err != nil {
		return nil, err
	}
	ws, err := c.userAPI().JoinWorkspace(ctx, c.cfg.Session.ID)
	if err != nil {
		return nil, c.authErr(err)
	}
	c.cfg.Session.Name = ws.Name
	return ws, nil
}

func (c *Core) Disconnect() error {
	c.cfg.Session = nil
	return c.cfg.Save()
}

/* ---------------------------------- agents ----------------------------------- */

type AgentSpec struct {
	Name     string
	Provider string
	Model    string
}

// SetupAgent attaches a new agent to the connected session with read +
// propose, and saves its token. The server shows the token only once.
func (c *Core) SetupAgent(ctx context.Context, spec AgentSpec) (*config.Agent, error) {
	if err := c.requireSession(); err != nil {
		return nil, err
	}
	p, ok := ProviderByID(spec.Provider)
	if !ok {
		return nil, errors.New("unknown provider " + spec.Provider)
	}
	if spec.Model == "" {
		spec.Model = p.DefaultModel
	}
	if strings.TrimSpace(spec.Name) == "" {
		spec.Name = c.DefaultAgentName()
	}
	res, err := c.userAPI().CreateAgent(ctx, c.cfg.Session.ID, api.CreateAgentRequest{
		Name:   strings.TrimSpace(spec.Name),
		Scopes: []string{api.ScopeRead, api.ScopePropose},
	})
	if err != nil {
		return nil, c.authErr(err)
	}
	c.cfg.Agent = &config.Agent{
		ID:        res.Agent.ID,
		Name:      res.Agent.Name,
		Token:     res.Token,
		Scopes:    res.Agent.Scopes,
		Provider:  p.ID,
		Model:     spec.Model,
		SessionID: c.cfg.Session.ID,
	}
	return c.cfg.Agent, c.cfg.Save()
}

func (c *Core) DefaultAgentName() string {
	if c.cfg.User != nil && c.cfg.User.Name != "" {
		return strings.Fields(c.cfg.User.Name)[0] + " (cli)"
	}
	return "cli agent"
}

// AgentContext checks the agent token by asking what the agent can see.
func (c *Core) AgentContext(ctx context.Context) (*api.AgentContext, error) {
	if err := c.requireSession(); err != nil {
		return nil, err
	}
	client, err := c.agentAPI()
	if err != nil {
		return nil, err
	}
	return client.AgentContext(ctx)
}

/* ---------------------------------- limits ----------------------------------- */

// Usage fetches the prompt quota and remembers it for validation.
func (c *Core) Usage(ctx context.Context) (*api.Usage, error) {
	if err := c.requireLogin(); err != nil {
		return nil, err
	}
	u, err := c.userAPI().Usage(ctx)
	if err != nil {
		return nil, notOnServer(c.authErr(err), "prompt limits", "GET "+api.PathUsage)
	}
	c.mu.Lock()
	c.usage = u
	c.mu.Unlock()
	return u, nil
}

// Limits is the latest quota the server reported in response headers, which
// stays current as prompts are sent without another round trip.
func (c *Core) Limits() api.Limits { return c.userAPI().Limits() }

func (c *Core) maxPromptChars() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.usage != nil && c.usage.MaxPromptChars > 0 {
		return c.usage.MaxPromptChars
	}
	return DefaultMaxPromptChars
}

// Ready reports whether a prompt can be sent right now, and if not, what to do.
func (c *Core) Ready() error {
	if err := c.requireSession(); err != nil {
		return err
	}
	if c.cfg.AgentForSession() == nil {
		return ErrNoAgent
	}
	return nil
}
