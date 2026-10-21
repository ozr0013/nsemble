package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	requestTimeout = 20 * time.Second
	maxRetries     = 3
	backoffBase    = 250 * time.Millisecond
	backoffCap     = 4 * time.Second
	// A 429 without Retry-After still deserves a pause before trying again.
	defaultRetryAfter = 5 * time.Second
)

// UserAgent is sent on every request; the CLI sets it to include its version.
var UserAgent = "nsemble-cli"

// Limits is the most recent rate-limit state the server reported.
type Limits struct {
	Known     bool
	Limit     int
	Remaining int
	Reset     time.Time
}

// Error is a non-2xx response that is not a rate limit.
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return e.Message }

// RateLimitError is a 429. RetryAfter is how long the server asked us to wait.
type RateLimitError struct {
	RetryAfter time.Duration
	Message    string
	Limits     Limits
}

func (e *RateLimitError) Error() string { return e.Message }

// NetworkError means the server could not be reached at all.
type NetworkError struct {
	URL string
	Err error
}

func (e *NetworkError) Error() string { return fmt.Sprintf("can't reach nsemble at %s", e.URL) }
func (e *NetworkError) Unwrap() error { return e.Err }

func IsStatus(err error, status int) bool {
	var e *Error
	return errors.As(err, &e) && e.Status == status
}

// IsMissingEndpoint reports a 404 for the route itself, not for something it
// names ("no such workspace"). That is how a server that predates an
// endpoint answers: Express's default 404, or the stub's.
func IsMissingEndpoint(err error) bool {
	var e *Error
	return errors.As(err, &e) && e.Status == http.StatusNotFound &&
		(e.Message == http.StatusText(http.StatusNotFound) || e.Message == "no such endpoint")
}

func AsRateLimit(err error) (*RateLimitError, bool) {
	var e *RateLimitError
	ok := errors.As(err, &e)
	return e, ok
}

// Client talks to one nsemble server with one bearer token: a member's
// session token or an agent token, never both.
type Client struct {
	baseURL string
	token   string
	http    *http.Client

	mu     sync.Mutex
	limits Limits
}

func New(baseURL, token string) *Client {
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		token:   token,
		http:    &http.Client{},
	}
}

func (c *Client) BaseURL() string { return c.baseURL }

func (c *Client) Limits() Limits {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.limits
}

/* --------------------------------- endpoints --------------------------------- */

func (c *Client) Health(ctx context.Context) (*Health, error) {
	var out Health
	return &out, c.do(ctx, http.MethodGet, PathHealth, nil, &out)
}

func (c *Client) Login(ctx context.Context, email, password string) (*AuthResponse, error) {
	var out AuthResponse
	return &out, c.do(ctx, http.MethodPost, PathLogin, LoginRequest{Email: email, Password: password}, &out)
}

func (c *Client) Me(ctx context.Context) (*User, error) {
	var out MeResponse
	if err := c.do(ctx, http.MethodGet, PathMe, nil, &out); err != nil {
		return nil, err
	}
	return &out.User, nil
}

func (c *Client) Usage(ctx context.Context) (*Usage, error) {
	var out UsageResponse
	if err := c.do(ctx, http.MethodGet, PathUsage, nil, &out); err != nil {
		return nil, err
	}
	return &out.Usage, nil
}

func (c *Client) ListWorkspaces(ctx context.Context) ([]Workspace, error) {
	var out ListWorkspacesResponse
	if err := c.do(ctx, http.MethodGet, PathWorkspaces, nil, &out); err != nil {
		return nil, err
	}
	return out.Workspaces, nil
}

func (c *Client) JoinWorkspace(ctx context.Context, id string) (*Workspace, error) {
	var out JoinResponse
	if err := c.do(ctx, http.MethodPost, workspacePath(id, "join"), struct{}{}, &out); err != nil {
		return nil, err
	}
	return &out.Workspace, nil
}

func (c *Client) CreateAgent(ctx context.Context, workspaceID string, req CreateAgentRequest) (*CreateAgentResponse, error) {
	var out CreateAgentResponse
	return &out, c.do(ctx, http.MethodPost, workspacePath(workspaceID, "agents"), req, &out)
}

// AgentContext must be called on a client holding an agent token.
func (c *Client) AgentContext(ctx context.Context) (*AgentContext, error) {
	var out AgentContext
	return &out, c.do(ctx, http.MethodGet, PathAgentContext, nil, &out)
}

func (c *Client) SubmitPrompt(ctx context.Context, workspaceID string, req SubmitPromptRequest) (*Prompt, error) {
	var out PromptResponse
	if err := c.do(ctx, http.MethodPost, workspacePath(workspaceID, "prompts"), req, &out); err != nil {
		return nil, err
	}
	return &out.Prompt, nil
}

func (c *Client) GetPrompt(ctx context.Context, workspaceID, promptID string) (*Prompt, error) {
	var out PromptResponse
	if err := c.do(ctx, http.MethodGet, workspacePath(workspaceID, "prompts", promptID), nil, &out); err != nil {
		return nil, err
	}
	return &out.Prompt, nil
}

func (c *Client) CancelPrompt(ctx context.Context, workspaceID, promptID string) (*Prompt, error) {
	var out PromptResponse
	if err := c.do(ctx, http.MethodPost, workspacePath(workspaceID, "prompts", promptID, "cancel"), struct{}{}, &out); err != nil {
		return nil, err
	}
	return &out.Prompt, nil
}

func workspacePath(id string, rest ...string) string {
	parts := []string{PathWorkspaces, url.PathEscape(id)}
	for _, r := range rest {
		parts = append(parts, url.PathEscape(r))
	}
	return strings.Join(parts, "/")
}

/* --------------------------------- transport --------------------------------- */

// do sends one request. GETs are retried with jittered exponential backoff on
// network errors and 502/503/504; anything that changes state is sent once,
// so a retry can never queue a prompt twice. Rate limits are never retried
// here: the caller decides whether to wait, and shows the wait to the person.
func (c *Client) do(ctx context.Context, method, path string, in, out any) error {
	for attempt := 0; ; attempt++ {
		err := c.once(ctx, method, path, in, out)
		if err == nil || method != http.MethodGet || attempt >= maxRetries || !retryable(err) {
			return err
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(backoff(attempt)):
		}
	}
}

func (c *Client) once(ctx context.Context, method, path string, in, out any) error {
	ctx, cancel := context.WithTimeout(ctx, requestTimeout)
	defer cancel()

	var body io.Reader
	if in != nil {
		buf, err := json.Marshal(in)
		if err != nil {
			return err
		}
		body = bytes.NewReader(buf)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", UserAgent)
	if in != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.token != "" {
		req.Header.Set("Authorization", "Bearer "+c.token)
	}

	res, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil && errors.Is(ctx.Err(), context.Canceled) {
			return context.Canceled
		}
		return &NetworkError{URL: c.baseURL, Err: err}
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	limits := c.recordLimits(res.Header)

	if res.StatusCode == http.StatusTooManyRequests {
		return &RateLimitError{
			RetryAfter: retryAfter(res.Header),
			Message:    messageFrom(raw, "rate limited"),
			Limits:     limits,
		}
	}
	if res.StatusCode < 200 || res.StatusCode > 299 {
		return &Error{Status: res.StatusCode, Message: messageFrom(raw, http.StatusText(res.StatusCode))}
	}
	if out == nil || len(raw) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("unexpected response from %s: %w", path, err)
	}
	return nil
}

func (c *Client) recordLimits(h http.Header) Limits {
	c.mu.Lock()
	defer c.mu.Unlock()
	limit, err1 := strconv.Atoi(h.Get(HeaderLimit))
	remaining, err2 := strconv.Atoi(h.Get(HeaderRemaining))
	if err1 != nil || err2 != nil {
		return c.limits
	}
	c.limits = Limits{Known: true, Limit: limit, Remaining: remaining}
	if reset, err := strconv.ParseInt(h.Get(HeaderReset), 10, 64); err == nil {
		c.limits.Reset = time.Unix(reset, 0)
	}
	return c.limits
}

func retryable(err error) bool {
	var ne *NetworkError
	if errors.As(err, &ne) {
		return true
	}
	var e *Error
	return errors.As(err, &e) && (e.Status == 502 || e.Status == 503 || e.Status == 504)
}

func backoff(attempt int) time.Duration {
	d := backoffBase << attempt
	if d > backoffCap {
		d = backoffCap
	}
	return d/2 + time.Duration(rand.Int63n(int64(d/2)+1))
}

func retryAfter(h http.Header) time.Duration {
	if s, err := strconv.Atoi(strings.TrimSpace(h.Get(HeaderRetryAfter))); err == nil && s >= 0 {
		return time.Duration(s) * time.Second
	}
	if t, err := http.ParseTime(h.Get(HeaderRetryAfter)); err == nil {
		if d := time.Until(t); d > 0 {
			return d
		}
	}
	return defaultRetryAfter
}

func messageFrom(raw []byte, fallback string) string {
	var e ErrorResponse
	if json.Unmarshal(raw, &e) == nil && e.Error != "" {
		return e.Error
	}
	return fallback
}
