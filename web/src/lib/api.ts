import { isUIPreview } from "./preview-mode";

export type User = { id: string; name: string; email: string };
export type Member = User & { role: string };
export type AgentInfo = {
  id: string;
  name: string;
  ownerId: string;
  scopes: string[];
  lastSeenAt: string | null;
};
export type Actor = { kind: "user" | "agent" | "system"; id: string; name: string };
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

const TOKEN_KEY = isUIPreview ? "wam.preview.token" : "wam.token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string) => localStorage.setItem(TOKEN_KEY, t);
export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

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
  joinWorkspace: (id: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/join`, { method: "POST" }),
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

  createAgent: (id: string, name: string, scopes: string[]) =>
    request<{ agent: AgentInfo; token: string }>(`/api/workspaces/${id}/agents`, {
      method: "POST",
      body: JSON.stringify({ name, scopes }),
    }),
  revokeAgent: (id: string, agentId: string) =>
    request<{ ok: true }>(`/api/workspaces/${id}/agents/${agentId}`, { method: "DELETE" }),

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
