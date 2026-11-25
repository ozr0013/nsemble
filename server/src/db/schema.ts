import { boolean, customType, index, integer, pgTable, primaryKey, text, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * WAM data model.
 *
 * Postgres (Neon in production). Timestamps stay ISO-8601 text so the API keeps
 * returning the exact strings the web, desktop, and Mac clients already parse.
 */

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

export const workspaces = pgTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  goal: text("goal").notNull().default(""),
  /** The master agent's plan: a short, human-edited list of steps for the session. */
  plan: text("plan").notNull().default(""),
  /** The one git repo whose code changes members may share, and the branch they're compared with. */
  repoUrl: text("repo_url").notNull().default(""),
  baseBranch: text("base_branch").notNull().default("main"),
  createdAt: text("created_at").notNull(),
});

export const memberships = pgTable(
  "memberships",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    role: text("role").notNull().default("member"), // owner | member
    createdAt: text("created_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("memberships_user_workspace").on(t.userId, t.workspaceId) })
);

/**
 * An outside assistant a member attached over MCP. `token` is what the MCP
 * server presents; `scopes` bounds what it may do (read | propose | write).
 */
export const agents = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  token: text("token").notNull().unique(),
  ownerId: text("owner_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
  scopes: text("scopes").notNull().default("read,propose"),
  lastSeenAt: text("last_seen_at"),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at").notNull(),
});

/**
 * Append-only, ordered, attributed log. `seq` is gapless per workspace, so any
 * participant can replay how the workspace reached its current state.
 */
export const events = pgTable(
  "events",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    seq: integer("seq").notNull(),
    type: text("type").notNull(),
    payload: text("payload").notNull().default("{}"),
    actorUserId: text("actor_user_id"),
    actorAgentId: text("actor_agent_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({
    uniq: uniqueIndex("events_workspace_seq").on(t.workspaceId, t.seq),
    byWorkspace: index("events_workspace").on(t.workspaceId),
  })
);

/** The approval gate: an agent's intended write, held until a human decides. */
export const proposals = pgTable(
  "proposals",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    agentId: text("agent_id"),
    title: text("title").notNull(),
    rationale: text("rationale").notNull().default(""),
    /** JSON: { kind: "doc.append" | "doc.replace", docKey, content } */
    action: text("action").notNull(),
    status: text("status").notNull().default("pending"), // pending | approved | rejected
    decidedById: text("decided_by_id"),
    decidedAt: text("decided_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({ byStatus: index("proposals_workspace_status").on(t.workspaceId, t.status) })
);

/**
 * Shared document. `text` is the readable projection; `ystate` is the encoded
 * CRDT state so a reconnecting client resumes rather than restarts.
 */
export const docs = pgTable(
  "docs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    key: text("key").notNull().default("notes"),
    text: text("text").notNull().default(""),
    ystate: bytea("ystate"),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("docs_workspace_key").on(t.workspaceId, t.key) })
);

/**
 * One row per stretch of time someone was present. A human session is one
 * live events socket; an agent session runs from its first call after a quiet
 * gap until it goes quiet again. `endedAt` stays null while it is open.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    kind: text("kind").notNull(), // user | agent
    userId: text("user_id"),
    agentId: text("agent_id"),
    workspaceId: text("workspace_id"),
    client: text("client").notNull().default("unknown"), // web | desktop | mac | mcp | unknown
    startedAt: text("started_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    endedAt: text("ended_at"),
  },
  (t) => ({
    open: index("sessions_open").on(t.endedAt),
    byUser: index("sessions_user").on(t.userId),
  })
);

/**
 * Account-level audit trail that does not belong to any one workspace:
 * sign-ups, sign-ins (including failed ones), and sign-outs.
 */
export const activity = pgTable(
  "activity",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(), // user.registered | user.login | user.login_failed | user.logout
    userId: text("user_id"),
    email: text("email"),
    client: text("client").notNull().default("unknown"),
    ip: text("ip"),
    userAgent: text("user_agent"),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({ byCreated: index("activity_created").on(t.createdAt) })
);

/**
 * Shared code changes: one row per work session of one sharer (a person, or
 * one of their agents) from one local clone. A share within the session
 * updates the row in place; only a new session inserts one, so the table
 * grows per session, not per keystroke. The patch is gzip-compressed.
 * Rules (gaps, rate limit, pruning) live in lib/code-sessions.ts.
 */
export const codeSnapshots = pgTable(
  "code_snapshots",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    /** The person: who shared it, or who owns the agent that did. */
    userId: text("user_id").notNull(),
    agentId: text("agent_id"),
    cloneId: text("clone_id").notNull(),
    via: text("via").notNull(), // mcp | desktop | cli | hook
    branch: text("branch").notNull().default(""),
    baseCommit: text("base_commit").notNull().default(""),
    headCommit: text("head_commit").notNull().default(""),
    /** JSON: [{ path, added, removed, hash, changedAt, tooLarge? }] */
    filesJson: text("files_json").notNull().default("[]"),
    fileCount: integer("file_count").notNull().default(0),
    added: integer("added").notNull().default(0),
    removed: integer("removed").notNull().default(0),
    patchGz: bytea("patch_gz"),
    diffHash: text("diff_hash").notNull(),
    truncated: boolean("truncated").notNull().default(false),
    /** The code.changed event that put this session in the Activity tab. */
    eventId: text("event_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({
    byWorkspace: index("code_snapshots_workspace").on(t.workspaceId, t.updatedAt),
    byUser: index("code_snapshots_user").on(t.userId),
  })
);

/** When each member last looked at each shared session; drives the NEW markers. */
export const codeViews = pgTable(
  "code_views",
  {
    snapshotId: text("snapshot_id").notNull(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    seenAt: text("seen_at").notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.snapshotId, t.userId] }) })
);

export const DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  goal TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS memberships_user_workspace ON memberships(user_id, workspace_id);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  owner_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT 'read,propose',
  last_seen_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  actor_user_id TEXT,
  actor_agent_id TEXT,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS events_workspace_seq ON events(workspace_id, seq);
CREATE INDEX IF NOT EXISTS events_workspace ON events(workspace_id);
CREATE TABLE IF NOT EXISTS proposals (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  agent_id TEXT,
  title TEXT NOT NULL,
  rationale TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  decided_by_id TEXT,
  decided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS proposals_workspace_status ON proposals(workspace_id, status);
CREATE TABLE IF NOT EXISTS docs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  key TEXT NOT NULL DEFAULT 'notes',
  text TEXT NOT NULL DEFAULT '',
  ystate BYTEA,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS docs_workspace_key ON docs(workspace_id, key);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id TEXT,
  agent_id TEXT,
  workspace_id TEXT,
  client TEXT NOT NULL DEFAULT 'unknown',
  started_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  ended_at TEXT
);
CREATE INDEX IF NOT EXISTS sessions_open ON sessions(ended_at);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  user_id TEXT,
  email TEXT,
  client TEXT NOT NULL DEFAULT 'unknown',
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_created ON activity(created_at);
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS repo_url TEXT NOT NULL DEFAULT '';
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS base_branch TEXT NOT NULL DEFAULT 'main';
CREATE TABLE IF NOT EXISTS code_snapshots (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  agent_id TEXT,
  clone_id TEXT NOT NULL,
  via TEXT NOT NULL,
  branch TEXT NOT NULL DEFAULT '',
  base_commit TEXT NOT NULL DEFAULT '',
  head_commit TEXT NOT NULL DEFAULT '',
  files_json TEXT NOT NULL DEFAULT '[]',
  file_count INTEGER NOT NULL DEFAULT 0,
  added INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  patch_gz BYTEA,
  diff_hash TEXT NOT NULL,
  truncated BOOLEAN NOT NULL DEFAULT false,
  event_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS code_snapshots_workspace ON code_snapshots(workspace_id, updated_at);
CREATE INDEX IF NOT EXISTS code_snapshots_user ON code_snapshots(user_id);
CREATE TABLE IF NOT EXISTS code_views (
  snapshot_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  PRIMARY KEY (snapshot_id, user_id)
);
`;
