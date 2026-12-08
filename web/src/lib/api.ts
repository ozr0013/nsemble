import { isUIPreview } from "./preview-mode";

export type User = { id: string; name: string; email: string };
/** `codeHue`: the color they picked for their shared code here, or null for the one their join order gives. */
export type Member = User & { role: string; codeHue?: number | null };
export type AgentInfo = {
  id: string;
  name: string;
  ownerId: string;
  scopes: string[];
  trust?: string;
  /** The token's first few characters, e.g. `wam_ab12`. The token itself can't be read back. */
  tokenPrefix?: string;
  lastSeenAt: string | null;
  /** What a member last told it to do mid-task, and whether it has seen that yet. */
  control?: AgentControl;
};
export type ControlAction = "pause" | "resume" | "cancel" | "redirect";
export type CoordinatorProviderId = "anthropic" | "openai" | "xai" | "ollama";
/** The workspace's master agent as the server shows it. The API key never comes back; `keyHint` is its last four characters. */
export type CoordinatorInfo = {
  configured: boolean;
  providers: { id: CoordinatorProviderId; label: string; defaultModel: string; needsKey: boolean }[];
  provider?: CoordinatorProviderId;
  providerLabel?: string;
  model?: string;
  keyHint?: string;
  agentId?: string;
  setBy?: { id: string; name: string };
  status?: "starting" | "running" | "paused" | "error";
  statusMessage?: string;
  statusAt?: string | null;
  updatedAt?: string;
};
export type AgentControl = {
  state: "running" | "paused" | "cancelled";
  action: ControlAction;
  instruction: string | null;
  acknowledged: boolean;
};
export type Actor = { kind: "user" | "agent" | "system"; id: string; name: string };
export type Invite = { id: string; role: string; tokenPrefix: string; expiresAt: string; createdAt: string };
/** Someone who can be @mentioned in a workspace. */
export type Participant = { kind: "user" | "agent"; id: string; name: string };
export type WamEvent = {
  id: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
  actor: Actor;
};
export type Proposal = {
  id: string;
  title: string;
  rationale: string;
  action: { kind: string; docKey?: string; content: string };
  status: "pending" | "approved" | "rejected";
  /** What kinds of credential it seems to contain. Empty once decided. */
  secrets?: string[];
  createdAt: string;
  decidedAt: string | null;
  decidedBy: { id: string; name: string } | null;
  agent: { id: string; name: string; owner: { id: string; name: string } } | null;
};
export type WorkspaceSummary = {
  id: string;
  name: string;
  goal: string;
  role: string;
  counts: { members: number; agents: number; events: number };
};
export type WorkspaceDetail = {
  id: string;
  name: string;
  goal: string;
  plan: string;
  /** The repo whose code members may share, normalized ("host/group/name"); "" when none is linked. */
  repoUrl?: string;
  /** What shared changes are compared with, usually main. */
  baseBranch?: string;
  /** In join order, which is what gives each person their color. */
  members: Member[];
  agents: AgentInfo[];
};

/** One person's or agent's shared work session: counts only, never code. */
export type ChangeSummary = {
  id: string;
  person: { id: string; name: string };
  /** Set when an agent shared it; `person` is then the agent's owner. */
  agent: { id: string; name: string } | null;
  cloneId: string;
  via: string;
  branch: string;
  baseCommit: string;
  headCommit: string;
  fileCount: number;
  added: number;
  removed: number;
  truncated: boolean;
  eventId: string | null;
  createdAt: string;
  updatedAt: string;
  /** When you last opened it, or null if you never have. */
  seenAt: string | null;
  /** Files changed since you last opened it. */
  newFiles: number;
};
/** `full`: the patch holds the whole file, so it can be read in context; otherwise just the changed parts. */
export type ChangedFile = { path: string; added: number; removed: number; tooLarge?: boolean; full?: boolean; changedAt?: string; new: boolean };
export type ChangeDetail = ChangeSummary & { files: ChangedFile[]; patch: string };

export type LiveEdit = {
  id: string;
  runId?: string;
  agent: { id: string; name: string };
  phase: "editing" | "approval";
  paths: string[];
};

export type LiveRun = {
  id: string;
  agent: LiveEdit["agent"];
  startedAt: number;
  endedAt?: number;
  status: "working" | "finished" | "interrupted" | "failed" | "stale" | "superseded";
  steps: { id: string; phase: LiveEdit["phase"] | "applied" | "unconfirmed"; paths: string[] }[];
};

/**
 * Where the API lives. Empty in dev and in the single-process build, where
 * Vite (or Express) serves /api and /ws from the same origin. Set
 * VITE_API_URL when the UI is hosted apart from the server. The desktop shell
 * (or a `wam.apiBase` localStorage entry) can override it at runtime.
 */
const runtimeBase =
  (globalThis as { nsemble?: { apiBase?: string } }).nsemble?.apiBase ??
  (typeof localStorage !== "undefined" ? localStorage.getItem("wam.apiBase") : null);
export const API_BASE = (runtimeBase ?? import.meta.env.VITE_API_URL ?? "").replace(/\/$/, "");

/** Websocket origin matching API_BASE, or the page's own host. */
export function wsBase(): string {
  if (API_BASE) return API_BASE.replace(/^http/, "ws");
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}`;
}

/**
 * Subprotocols that sign a websocket in. The credential travels in a header
 * this way, never in the URL. Pass to `new WebSocket(url, wsProtocols())`.
 */
export const wsProtocols = () => {
  const token = getToken();
  // An empty subprotocol makes the browser throw, not just fail to connect.
  return token ? ["wam.auth", token] : [];
};

const TOKEN_KEY = isUIPreview ? "wam.preview.token" : "wam.token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

/** The token in a pasted invite link, or in a bare token. */
export const inviteToken = (pasted: string) => pasted.trim().split("/invite/").pop()!.split(/[?#]/)[0];

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (isUIPreview) {
    const { previewRequest } = await import("./preview");
    return await previewRequest(path, init) as T;
  }
  const token = getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `request failed (${res.status})`);
  return body as T;
}

export const api = {
  me: () => request<{ user: User }>("/api/auth/me"),
  login: (email: string, password: string) =>
    request<{ user: User; token: string }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  register: (email: string, password: string, name: string) =>
    request<{ user: User; token: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password, name }),
    }),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  /** Needs the password again. Signs the account out everywhere. */
  deleteAccount: (password: string) =>
    request<{ ok: true; deletedWorkspaces: number; leftWorkspaces: number }>("/api/auth/me", {
      method: "DELETE",
      body: JSON.stringify({ password }),
    }),

  workspaces: () => request<{ workspaces: WorkspaceSummary[] }>("/api/workspaces"),
  createWorkspace: (name: string, goal: string) =>
    request<{ workspace: { id: string } }>("/api/workspaces", {
      method: "POST",
      body: JSON.stringify({ name, goal }),
    }),
  acceptInvite: (token: string) =>
    request<{ ok: true; workspaceId: string }>("/api/workspaces/join", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  workspace: (id: string) =>
    request<{ workspace: WorkspaceDetail; doc: string }>(`/api/workspaces/${id}`),
  setGoal: (id: string, goal: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ goal }) }),
  setPlan: (id: string, plan: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ plan }) }),
  /** Everything in the workspace as one object. The server logs that you took a copy. */
  exportWorkspace: (id: string) => request<Record<string, unknown>>(`/api/workspaces/${id}/export`),
  /** Owner only. Removes the workspace for every member. */
  deleteWorkspace: (id: string) => request<{ ok: true }>(`/api/workspaces/${id}`, { method: "DELETE" }),

  /** Owner only, like every invite and member call below. */
  invites: (id: string) => request<{ invites: Invite[] }>(`/api/workspaces/${id}/invites`),
  createInvite: (id: string, role: string, expiresInHours: number) =>
    request<{ invite: Invite; token: string }>(`/api/workspaces/${id}/invites`, {
      method: "POST",
      body: JSON.stringify({ role, expiresInHours }),
    }),
  revokeInvite: (id: string, inviteId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/invites/${inviteId}`, { method: "DELETE" }),
  setMemberRole: (id: string, userId: string, role: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    }),
  removeMember: (id: string, userId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/members/${userId}`, { method: "DELETE" }),
  /** Your color for shared code in this workspace; null goes back to the join-order one. */
  setCodeColor: (id: string, hue: number | null) =>
    request<{ ok: true }>(`/api/workspaces/${id}/code-color`, { method: "PUT", body: JSON.stringify({ hue }) }),

  events: (id: string) => request<{ events: WamEvent[] }>(`/api/workspaces/${id}/events`),
  postMessage: (id: string, text: string, toAgentId?: string) =>
    request<{ event: WamEvent }>(`/api/workspaces/${id}/messages`, {
      method: "POST",
      body: JSON.stringify(toAgentId ? { text, toAgentId } : { text }),
    }),

  proposals: (id: string) => request<{ proposals: Proposal[] }>(`/api/workspaces/${id}/proposals`),
  approve: (id: string, proposalId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/proposals/${proposalId}/approve`, { method: "POST" }),
  reject: (id: string, proposalId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/proposals/${proposalId}/reject`, { method: "POST" }),

  /** Decides several at once. Each result stands alone, so some can fail. */
  decideProposals: (id: string, ids: string[], decision: "approve" | "reject") =>
    request<{ results: { id: string; ok: boolean; error?: string }[] }>(`/api/workspaces/${id}/proposals/decide`, {
      method: "POST",
      body: JSON.stringify({ ids, decision }),
    }),

  setAgentTrust: (id: string, agentId: string, trust: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/agents/${agentId}`, {
      method: "PATCH",
      body: JSON.stringify({ trust }),
    }),
  createAgent: (id: string, name: string, scopes: string[]) =>
    request<{ agent: AgentInfo; token: string }>(`/api/workspaces/${id}/agents`, {
      method: "POST",
      body: JSON.stringify({ name, scopes }),
    }),
  /** The workspace's master agent: which model it runs on and whether it is running. */
  coordinator: (id: string) => request<CoordinatorInfo>(`/api/workspaces/${id}/coordinator`),
  /** Adds or replaces the master agent's model and key. Leave `apiKey` out to keep the saved key and change only the model. */
  setCoordinator: (id: string, settings: { provider: CoordinatorProviderId; model?: string; apiKey?: string }) =>
    request<CoordinatorInfo>(`/api/workspaces/${id}/coordinator`, { method: "PUT", body: JSON.stringify(settings) }),
  /** Turns the master agent off and deletes its key. */
  removeCoordinator: (id: string) =>
    request<CoordinatorInfo>(`/api/workspaces/${id}/coordinator`, { method: "DELETE" }),
  revokeAgent: (id: string, agentId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/agents/${agentId}`, { method: "DELETE" }),
  /** Pause, cancel, resume or redirect an agent mid-task. It hears on its next call. */
  controlAgent: (id: string, agentId: string, action: ControlAction, instruction?: string) =>
    request<{ ok: true; state?: string }>(`/api/workspaces/${id}/agents/${agentId}/control`, {
      method: "POST",
      body: JSON.stringify(instruction ? { action, instruction } : { action }),
    }),

  /** The log after `since`, oldest first, up to 500 events a page. */
  eventsSince: (id: string, since: number) =>
    request<{ events: WamEvent[] }>(`/api/workspaces/${id}/events?since=${since}`),
  /** A recorded session up to `until`, optionally one actor's events (`kind:id`). Logged like an export. */
  exportSession: (id: string, until?: number, actor?: string) => {
    const query = new URLSearchParams();
    if (until !== undefined) query.set("until", String(until));
    if (actor) query.set("actor", actor);
    return request<Record<string, unknown>>(`/api/workspaces/${id}/session-export?${query}`);
  },

  /** Owner only. "" unlinks the repo. */
  linkRepo: (id: string, repoUrl: string, baseBranch: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}`, { method: "PATCH", body: JSON.stringify({ repoUrl, baseBranch }) }),
  changes: (id: string) => request<{ changes: ChangeSummary[] }>(`/api/workspaces/${id}/changes`),
  change: (id: string, snapshotId: string) => request<{ change: ChangeDetail }>(`/api/workspaces/${id}/changes/${snapshotId}`),
  /** Clears the NEW markers on a session, for you only. */
  markChangeSeen: (id: string, snapshotId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/changes/${snapshotId}/seen`, { method: "POST" }),
  /** Deletes shared changes now: one clone's, or one of your agents'. */
  removeChanges: (id: string, from: { clone: string } | { agent: string }) =>
    request<{ ok: true; removed: number }>(
      `/api/workspaces/${id}/changes?${"clone" in from ? `clone=${encodeURIComponent(from.clone)}` : `agent=${encodeURIComponent(from.agent)}`}`,
      { method: "DELETE" },
    ),
};
