// Package stub is the placeholder nsemble API the CLI talks to while the
// real endpoints are built. It serves the contract in internal/api with
// canned, in-memory behavior: any email and an 8+ character password sign in,
// two sessions are seeded, and a prompt walks queued → running → done on a
// timer with fake tool steps instead of reaching a model.
//
// It enforces the same limits the real server will, so the CLI's handling of
// them can be built and seen now: a per-token request rate, an hourly prompt
// quota per member, and a maximum prompt length.
//
// Two magic strings in a prompt help exercise the UI: "#slow" triples the
// pace, and "#fail" ends the prompt in a failure.
package stub

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"capstone.cs.utah.edu/ensemble/ensembleai/cli/internal/api"
)

const Service = "nsemble-stub"

type Options struct {
	PromptsPerHour    int           // per member, fixed one-hour window
	RequestsPerSecond int           // per token, token bucket
	StepDelay         time.Duration // pace of a fake prompt run
	MaxPromptChars    int
	Now               func() time.Time
}

func (o Options) withDefaults() Options {
	if o.PromptsPerHour <= 0 {
		o.PromptsPerHour = 30
	}
	if o.RequestsPerSecond <= 0 {
		o.RequestsPerSecond = 20
	}
	if o.StepDelay <= 0 {
		o.StepDelay = 700 * time.Millisecond
	}
	if o.MaxPromptChars <= 0 {
		o.MaxPromptChars = 32_000
	}
	if o.Now == nil {
		o.Now = time.Now
	}
	return o
}

type Server struct {
	opts Options

	mu         sync.Mutex
	sessions   map[string]*api.User // session token → user
	users      map[string]*api.User // email → user
	workspaces []*api.Workspace
	members    map[string]map[string]bool // workspace → user id → member
	agents     map[string]*agentRec       // agent token → agent
	prompts    map[string]*promptRec
	quotas     map[string]*quota  // user id → window
	buckets    map[string]*bucket // token → bucket
	seq        int
}

type agentRec struct {
	api.Agent
	workspaceID string
}

type promptRec struct {
	api.Prompt
	userID      string
	agentName   string
	created     time.Time
	cancelledAt time.Time
	pace        time.Duration
}

type quota struct {
	start time.Time
	used  int
}

type bucket struct {
	tokens float64
	last   time.Time
}

func New(opts Options) *Server {
	s := &Server{
		opts:     opts.withDefaults(),
		sessions: map[string]*api.User{},
		users:    map[string]*api.User{},
		members:  map[string]map[string]bool{},
		agents:   map[string]*agentRec{},
		prompts:  map[string]*promptRec{},
		quotas:   map[string]*quota{},
		buckets:  map[string]*bucket{},
	}
	now := s.opts.Now().UTC().Format(time.RFC3339)
	s.workspaces = []*api.Workspace{
		{ID: "ws_capstone", Name: "capstone", Goal: "Ship the nsemble MVP for CS 4000", CreatedAt: now},
		{ID: "ws_hackathon", Name: "hackathon-brief", Goal: "Write the hackathon brief with three agents", CreatedAt: now},
	}
	for _, w := range s.workspaces {
		s.members[w.ID] = map[string]bool{}
	}
	return s
}

/* ---------------------------------- routing ---------------------------------- */

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set(api.HeaderStub, "1")
	path := strings.TrimRight(r.URL.Path, "/")
	seg := strings.Split(strings.TrimPrefix(path, "/"), "/")

	switch {
	case path == api.PathHealth:
		if !method(w, r, http.MethodGet) {
			return
		}
		writeJSON(w, http.StatusOK, api.Health{OK: true, Service: Service, Version: "0.1.0"})
		return
	case path == api.PathLogin:
		if method(w, r, http.MethodPost) {
			s.login(w, r)
		}
		return
	}

	token := bearer(r)
	if token == "" {
		fail(w, http.StatusUnauthorized, "not signed in")
		return
	}
	if wait, ok := s.allow(token); !ok {
		w.Header().Set(api.HeaderRetryAfter, strconv.Itoa(int(wait.Seconds()+0.999)))
		fail(w, http.StatusTooManyRequests, fmt.Sprintf("slow down: more than %d requests a second", s.opts.RequestsPerSecond))
		return
	}

	if path == api.PathAgentContext {
		if method(w, r, http.MethodGet) {
			s.agentContext(w, token)
		}
		return
	}

	user := s.user(token)
	if user == nil {
		fail(w, http.StatusUnauthorized, "not signed in")
		return
	}

	switch {
	case path == api.PathMe:
		if method(w, r, http.MethodGet) {
			writeJSON(w, http.StatusOK, api.MeResponse{User: *user})
		}
	case path == api.PathUsage:
		if method(w, r, http.MethodGet) {
			s.usage(w, user)
		}
	case path == api.PathWorkspaces:
		if method(w, r, http.MethodGet) {
			s.listWorkspaces(w, user)
		}
	case len(seg) >= 4 && "/"+seg[0]+"/"+seg[1] == api.PathWorkspaces:
		s.workspaceRoute(w, r, user, seg[2], seg[3:])
	default:
		fail(w, http.StatusNotFound, "no such endpoint")
	}
}

func (s *Server) workspaceRoute(w http.ResponseWriter, r *http.Request, user *api.User, wsID string, rest []string) {
	ws := s.workspace(wsID)
	if ws == nil {
		fail(w, http.StatusNotFound, "no such workspace")
		return
	}
	if rest[0] == "join" && len(rest) == 1 {
		if method(w, r, http.MethodPost) {
			s.join(w, user, ws)
		}
		return
	}
	if !s.isMember(user.ID, ws.ID) {
		fail(w, http.StatusForbidden, "not a member of this workspace")
		return
	}
	switch {
	case rest[0] == "agents" && len(rest) == 1:
		if method(w, r, http.MethodPost) {
			s.createAgent(w, r, user, ws)
		}
	case rest[0] == "prompts" && len(rest) == 1:
		if method(w, r, http.MethodPost) {
			s.submitPrompt(w, r, user, ws)
		}
	case rest[0] == "prompts" && len(rest) == 2:
		if method(w, r, http.MethodGet) {
			s.getPrompt(w, user, ws, rest[1])
		}
	case rest[0] == "prompts" && len(rest) == 3 && rest[2] == "cancel":
		if method(w, r, http.MethodPost) {
			s.cancelPrompt(w, user, ws, rest[1])
		}
	default:
		fail(w, http.StatusNotFound, "no such endpoint")
	}
}

/* ---------------------------------- handlers --------------------------------- */

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var req api.LoginRequest
	if json.NewDecoder(r.Body).Decode(&req) != nil || !strings.Contains(req.Email, "@") {
		fail(w, http.StatusBadRequest, "a valid email is required")
		return
	}
	if len(req.Password) < 8 {
		fail(w, http.StatusBadRequest, "password must be at least 8 characters")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	email := strings.ToLower(strings.TrimSpace(req.Email))
	user := s.users[email]
	if user == nil {
		user = &api.User{ID: "u_" + randomHex(6), Email: email, Name: nameFromEmail(email)}
		s.users[email] = user
		// Mirrors the seed: everyone starts as a member of the capstone session.
		s.members["ws_capstone"][user.ID] = true
	}
	token := "stub_" + randomHex(16)
	s.sessions[token] = user
	writeJSON(w, http.StatusOK, api.AuthResponse{User: *user, Token: token})
}

func (s *Server) listWorkspaces(w http.ResponseWriter, user *api.User) {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := []api.Workspace{}
	for _, ws := range s.workspaces {
		if s.members[ws.ID][user.ID] {
			out = append(out, s.shapeWorkspace(ws, user))
		}
	}
	// The hackathon session is listed even before joining, so there is
	// something to connect to; the real server lists memberships only.
	for _, ws := range s.workspaces {
		if !s.members[ws.ID][user.ID] {
			out = append(out, s.shapeWorkspace(ws, user))
		}
	}
	writeJSON(w, http.StatusOK, api.ListWorkspacesResponse{Workspaces: out})
}

func (s *Server) join(w http.ResponseWriter, user *api.User, ws *api.Workspace) {
	s.mu.Lock()
	s.members[ws.ID][user.ID] = true
	shaped := s.shapeWorkspace(ws, user)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, api.JoinResponse{OK: true, Workspace: shaped})
}

func (s *Server) createAgent(w http.ResponseWriter, r *http.Request, user *api.User, ws *api.Workspace) {
	var req api.CreateAgentRequest
	if json.NewDecoder(r.Body).Decode(&req) != nil || strings.TrimSpace(req.Name) == "" {
		fail(w, http.StatusBadRequest, "name is required")
		return
	}
	scopes := req.Scopes
	if len(scopes) == 0 {
		scopes = []string{api.ScopeRead, api.ScopePropose}
	}
	for _, sc := range scopes {
		if sc != api.ScopeRead && sc != api.ScopePropose && sc != api.ScopeWrite {
			fail(w, http.StatusBadRequest, fmt.Sprintf("unknown scope %q", sc))
			return
		}
	}
	rec := &agentRec{
		Agent:       api.Agent{ID: "ag_" + randomHex(6), Name: strings.TrimSpace(req.Name), OwnerID: user.ID, Scopes: scopes},
		workspaceID: ws.ID,
	}
	token := "wam_" + randomHex(24)
	s.mu.Lock()
	s.agents[token] = rec
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, api.CreateAgentResponse{Agent: rec.Agent, Token: token})
}

func (s *Server) agentContext(w http.ResponseWriter, token string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	rec := s.agents[token]
	if rec == nil {
		fail(w, http.StatusUnauthorized, "invalid or revoked agent token")
		return
	}
	var out api.AgentContext
	for _, ws := range s.workspaces {
		if ws.ID == rec.workspaceID {
			out.Workspace.ID, out.Workspace.Name, out.Workspace.Goal = ws.ID, ws.Name, ws.Goal
		}
	}
	out.You.AgentID, out.You.Name, out.You.Scopes = rec.ID, rec.Name, rec.Scopes
	out.Members = []string{}
	for id := range s.members[rec.workspaceID] {
		for _, u := range s.users {
			if u.ID == id {
				out.Members = append(out.Members, u.Name)
			}
		}
	}
	out.Agents = []string{}
	for _, a := range s.agents {
		if a.workspaceID == rec.workspaceID {
			out.Agents = append(out.Agents, a.Name)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) usage(w http.ResponseWriter, user *api.User) {
	s.mu.Lock()
	q := s.quota(user.ID)
	u := api.Usage{
		PromptsLimit:   s.opts.PromptsPerHour,
		PromptsUsed:    q.used,
		Window:         "1h",
		ResetsAt:       q.start.Add(time.Hour).UTC(),
		MaxPromptChars: s.opts.MaxPromptChars,
	}
	s.setLimitHeaders(w, q)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, api.UsageResponse{Usage: u})
}

func (s *Server) submitPrompt(w http.ResponseWriter, r *http.Request, user *api.User, ws *api.Workspace) {
	var req api.SubmitPromptRequest
	if json.NewDecoder(r.Body).Decode(&req) != nil || strings.TrimSpace(req.Text) == "" {
		fail(w, http.StatusBadRequest, "text is required")
		return
	}
	if n := utf8.RuneCountInString(req.Text); n > s.opts.MaxPromptChars {
		fail(w, http.StatusRequestEntityTooLarge, fmt.Sprintf("prompt is %d characters; the limit is %d", n, s.opts.MaxPromptChars))
		return
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	var agent *agentRec
	for _, a := range s.agents {
		if a.ID == req.AgentID && a.workspaceID == ws.ID {
			agent = a
		}
	}
	if agent == nil {
		fail(w, http.StatusBadRequest, "agentId is not an agent in this session")
		return
	}
	if agent.OwnerID != user.ID {
		fail(w, http.StatusForbidden, "you can only prompt your own agents")
		return
	}

	q := s.quota(user.ID)
	if q.used >= s.opts.PromptsPerHour {
		reset := q.start.Add(time.Hour)
		s.setLimitHeaders(w, q)
		w.Header().Set(api.HeaderRetryAfter, strconv.Itoa(int(reset.Sub(s.opts.Now()).Seconds()+0.999)))
		fail(w, http.StatusTooManyRequests, fmt.Sprintf("prompt limit reached: %d an hour", s.opts.PromptsPerHour))
		return
	}
	q.used++
	s.setLimitHeaders(w, q)

	now := s.opts.Now()
	s.seq++
	pace := s.opts.StepDelay
	if strings.Contains(req.Text, "#slow") {
		pace *= 3
	}
	p := &promptRec{
		Prompt: api.Prompt{
			ID:          fmt.Sprintf("pr_%d_%s", s.seq, randomHex(3)),
			WorkspaceID: ws.ID,
			AgentID:     agent.ID,
			Text:        req.Text,
			CreatedAt:   now.UTC(),
		},
		userID:    user.ID,
		agentName: agent.Name,
		created:   now,
		pace:      pace,
	}
	s.prompts[p.ID] = p
	writeJSON(w, http.StatusOK, api.PromptResponse{Prompt: s.progress(p, ws, now)})
}

func (s *Server) getPrompt(w http.ResponseWriter, user *api.User, ws *api.Workspace, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.prompts[id]
	if p == nil || p.WorkspaceID != ws.ID || p.userID != user.ID {
		fail(w, http.StatusNotFound, "no such prompt")
		return
	}
	s.setLimitHeaders(w, s.quota(user.ID))
	writeJSON(w, http.StatusOK, api.PromptResponse{Prompt: s.progress(p, ws, s.opts.Now())})
}

func (s *Server) cancelPrompt(w http.ResponseWriter, user *api.User, ws *api.Workspace, id string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.prompts[id]
	if p == nil || p.WorkspaceID != ws.ID || p.userID != user.ID {
		fail(w, http.StatusNotFound, "no such prompt")
		return
	}
	now := s.opts.Now()
	if cur := s.progress(p, ws, now); !cur.Status.Terminal() {
		p.cancelledAt = now
	}
	writeJSON(w, http.StatusOK, api.PromptResponse{Prompt: s.progress(p, ws, now)})
}

/* ------------------------------ fake prompt run ------------------------------- */

// progress computes where a prompt is from how long ago it was submitted, so
// the stub needs no background goroutines: one pace queued, one pace per
// step, one more pace to finish.
//
// WIRE: this, script, and reply are the fake agent run. On the real server a
// runner executes the prompt and appends real steps (tool calls) and output.
func (s *Server) progress(p *promptRec, ws *api.Workspace, now time.Time) api.Prompt {
	out := p.Prompt
	at := now
	if !p.cancelledAt.IsZero() {
		at = p.cancelledAt
	}
	script := s.script(p, ws)
	elapsed := at.Sub(p.created)
	shown := int(elapsed / p.pace) // steps revealed so far, before clamping

	switch {
	case elapsed < p.pace:
		out.Status = api.PromptQueued
		out.Steps = []api.PromptStep{}
	case shown <= len(script):
		out.Status = api.PromptRunning
		out.Steps = script[:shown]
	default:
		out.Steps = script
		if strings.Contains(p.Text, "#fail") {
			out.Status = api.PromptFailed
			out.Error = "placeholder failure: the prompt contained #fail"
		} else {
			out.Status = api.PromptDone
			out.Output = s.reply(p, ws)
		}
	}
	if !p.cancelledAt.IsZero() && !out.Status.Terminal() {
		out.Status = api.PromptCancelled
	}
	out.UpdatedAt = at.UTC()
	return out
}

func (s *Server) script(p *promptRec, ws *api.Workspace) []api.PromptStep {
	members, agents := len(s.members[ws.ID]), 0
	for _, a := range s.agents {
		if a.workspaceID == ws.ID {
			agents++
		}
	}
	return []api.PromptStep{
		{Kind: "tool", Title: "wam_context", Detail: fmt.Sprintf("goal, plan, %d %s, %d %s", members, plural(members, "member"), agents, plural(agents, "agent"))},
		{Kind: "tool", Title: "wam_read_doc", Detail: "notes · 0 pending proposals"},
		{Kind: "note", Title: "Drafting a reply"},
	}
}

func (s *Server) reply(p *promptRec, ws *api.Workspace) string {
	text := p.Text
	if utf8.RuneCountInString(text) > 160 {
		text = string([]rune(text)[:160]) + "…"
	}
	return fmt.Sprintf(
		"This is a placeholder reply from the nsemble stub API. %s received your prompt in %s:\n\n"+
			"  %q\n\n"+
			"When the agent runtime is connected, its tool calls and answer will stream back here and land in the session's timeline. Nothing was sent to a model.",
		p.agentName, ws.Name, text)
}

/* ---------------------------------- limits ----------------------------------- */

// allow is a token bucket per token: RequestsPerSecond sustained, the same as
// burst. It returns how long to wait when the bucket is empty.
func (s *Server) allow(token string) (time.Duration, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.opts.Now()
	rate := float64(s.opts.RequestsPerSecond)
	b := s.buckets[token]
	if b == nil {
		b = &bucket{tokens: rate, last: now}
		s.buckets[token] = b
	}
	b.tokens = minf(rate, b.tokens+now.Sub(b.last).Seconds()*rate)
	b.last = now
	if b.tokens < 1 {
		return time.Duration((1 - b.tokens) / rate * float64(time.Second)), false
	}
	b.tokens--
	return 0, true
}

// quota returns the member's current one-hour window, starting a new one if
// the last has run out. Callers hold s.mu.
func (s *Server) quota(userID string) *quota {
	now := s.opts.Now()
	q := s.quotas[userID]
	if q == nil || now.Sub(q.start) >= time.Hour {
		q = &quota{start: now}
		s.quotas[userID] = q
	}
	return q
}

func (s *Server) setLimitHeaders(w http.ResponseWriter, q *quota) {
	remaining := s.opts.PromptsPerHour - q.used
	if remaining < 0 {
		remaining = 0
	}
	w.Header().Set(api.HeaderLimit, strconv.Itoa(s.opts.PromptsPerHour))
	w.Header().Set(api.HeaderRemaining, strconv.Itoa(remaining))
	w.Header().Set(api.HeaderReset, strconv.FormatInt(q.start.Add(time.Hour).Unix(), 10))
}

/* ---------------------------------- helpers ---------------------------------- */

func (s *Server) user(token string) *api.User {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.sessions[token]
}

func (s *Server) workspace(id string) *api.Workspace {
	for _, ws := range s.workspaces {
		if ws.ID == id {
			return ws
		}
	}
	return nil
}

func (s *Server) isMember(userID, wsID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.members[wsID][userID]
}

// shapeWorkspace fills role and counts for one viewer. Callers hold s.mu.
func (s *Server) shapeWorkspace(ws *api.Workspace, user *api.User) api.Workspace {
	out := *ws
	if s.members[ws.ID][user.ID] {
		out.Role = "member"
	}
	agents := 0
	for _, a := range s.agents {
		if a.workspaceID == ws.ID {
			agents++
		}
	}
	out.Counts = &api.WorkspaceCounts{Members: len(s.members[ws.ID]), Agents: agents}
	return out
}

func method(w http.ResponseWriter, r *http.Request, want string) bool {
	if r.Method == want {
		return true
	}
	w.Header().Set("Allow", want)
	fail(w, http.StatusMethodNotAllowed, "use "+want)
	return false
}

func bearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if strings.HasPrefix(h, "Bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, api.ErrorResponse{Error: msg})
}

func randomHex(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

func nameFromEmail(email string) string {
	local := strings.Split(email, "@")[0]
	parts := strings.FieldsFunc(local, func(r rune) bool { return r == '.' || r == '_' || r == '+' || r == '-' })
	if len(parts) == 0 {
		return "Member"
	}
	return strings.ToUpper(parts[0][:1]) + parts[0][1:]
}

func plural(n int, word string) string {
	if n == 1 {
		return word
	}
	return word + "s"
}

func minf(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}
