// Package api is the contract between the nsemble CLI and an nsemble server.
//
// Every request the CLI sends and every response it reads is defined here,
// and the placeholder server (internal/stub) serves exactly these shapes, so
// moving from the stub to the real server is a base-URL change. Endpoints that
// already exist on the Node server (server/src/routes) keep its paths and
// field names. The prompt pipeline and usage endpoints are new: only the stub
// serves them today, and the Node server should adopt them as written here.
//
// The server calls a team's shared space a "workspace"; the CLI shows it to
// people as a "session". Types here use the server's name.
package api

import "time"

// Endpoints. Paths with {id} segments are built by the client methods.
const (
	PathHealth       = "/api/health"
	PathLogin        = "/api/auth/login"
	PathMe           = "/api/auth/me"
	PathUsage        = "/api/usage" // new
	PathWorkspaces   = "/api/workspaces"
	PathAgentContext = "/api/agent/context"

	// Under PathWorkspaces/{id}:
	//   POST /join                    join a session
	//   POST /agents                  attach an agent, returns its token once
	//   POST /prompts                 queue a prompt for an agent (new)
	//   GET  /prompts/{pid}           follow a prompt (new)
	//   POST /prompts/{pid}/cancel    interrupt a prompt (new)
	//
	// WIRE: the Node server needs the four "new" routes (usage and the three
	// prompt routes), the rate-limit headers below, and a prompts table. The
	// shapes to return are the types in this file; internal/stub/server.go is
	// a working reference for every status code and header.
)

// Rate-limit headers. The server sends them on every response that counts
// against a quota; the client records the latest values.
const (
	HeaderLimit      = "X-RateLimit-Limit"
	HeaderRemaining  = "X-RateLimit-Remaining"
	HeaderReset      = "X-RateLimit-Reset" // unix seconds
	HeaderRetryAfter = "Retry-After"       // seconds
	HeaderStub       = "X-Nsemble-Stub"
)

type Health struct {
	OK      bool   `json:"ok"`
	Service string `json:"service"`
	Version string `json:"version"`
}

type User struct {
	ID    string `json:"id"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type AuthResponse struct {
	User  User   `json:"user"`
	Token string `json:"token"`
}

type MeResponse struct {
	User User `json:"user"`
}

type WorkspaceCounts struct {
	Members int `json:"members"`
	Agents  int `json:"agents"`
	Events  int `json:"events"`
}

type Workspace struct {
	ID        string           `json:"id"`
	Name      string           `json:"name"`
	Goal      string           `json:"goal"`
	Role      string           `json:"role,omitempty"`
	CreatedAt string           `json:"createdAt,omitempty"`
	Counts    *WorkspaceCounts `json:"counts,omitempty"`
}

type ListWorkspacesResponse struct {
	Workspaces []Workspace `json:"workspaces"`
}

type JoinResponse struct {
	OK        bool      `json:"ok"`
	Workspace Workspace `json:"workspace"`
}

// Scopes an agent token can carry. The default is read + propose: the agent
// can look and suggest, and a human approves every write.
const (
	ScopeRead    = "read"
	ScopePropose = "propose"
	ScopeWrite   = "write"
)

type CreateAgentRequest struct {
	Name   string   `json:"name"`
	Scopes []string `json:"scopes,omitempty"`
}

type Agent struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	OwnerID string   `json:"ownerId"`
	Scopes  []string `json:"scopes"`
}

type CreateAgentResponse struct {
	Agent Agent  `json:"agent"`
	Token string `json:"token"`
}

// AgentContext is what an agent sees when it orients itself (wam_context).
type AgentContext struct {
	Workspace struct {
		ID   string `json:"id"`
		Name string `json:"name"`
		Goal string `json:"goal"`
		Plan string `json:"plan"`
	} `json:"workspace"`
	You struct {
		AgentID string   `json:"agentId"`
		Name    string   `json:"name"`
		Scopes  []string `json:"scopes"`
	} `json:"you"`
	Members          []string `json:"members"`
	Agents           []string `json:"agents"`
	PendingProposals int      `json:"pendingProposals"`
}

type PromptStatus string

const (
	PromptQueued    PromptStatus = "queued"
	PromptRunning   PromptStatus = "running"
	PromptDone      PromptStatus = "done"
	PromptFailed    PromptStatus = "failed"
	PromptCancelled PromptStatus = "cancelled"
)

// Terminal reports whether a prompt in this status will change again.
func (s PromptStatus) Terminal() bool {
	return s == PromptDone || s == PromptFailed || s == PromptCancelled
}

// PromptStep is one thing the agent did while working on a prompt: a tool
// call ("tool") or a line of narration ("note"). Steps only grow, so a client
// that has shown n of them prints from index n on its next poll.
type PromptStep struct {
	Kind   string `json:"kind"`
	Title  string `json:"title"`
	Detail string `json:"detail,omitempty"`
}

// Prompt is one entry in a session's prompt pipeline: text a member typed,
// handed to one of their agents, followed until it finishes.
type Prompt struct {
	ID          string       `json:"id"`
	WorkspaceID string       `json:"workspaceId"`
	AgentID     string       `json:"agentId"`
	Text        string       `json:"text"`
	Status      PromptStatus `json:"status"`
	Steps       []PromptStep `json:"steps"`
	Output      string       `json:"output,omitempty"`
	Error       string       `json:"error,omitempty"`
	CreatedAt   time.Time    `json:"createdAt"`
	UpdatedAt   time.Time    `json:"updatedAt"`
}

type SubmitPromptRequest struct {
	Text    string `json:"text"`
	AgentID string `json:"agentId"`
}

type PromptResponse struct {
	Prompt Prompt `json:"prompt"`
}

// Usage is the caller's prompt quota for the current window.
type Usage struct {
	PromptsLimit   int       `json:"promptsLimit"`
	PromptsUsed    int       `json:"promptsUsed"`
	Window         string    `json:"window"` // e.g. "1h"
	ResetsAt       time.Time `json:"resetsAt"`
	MaxPromptChars int       `json:"maxPromptChars"`
}

type UsageResponse struct {
	Usage Usage `json:"usage"`
}

type ErrorResponse struct {
	Error string `json:"error"`
}
