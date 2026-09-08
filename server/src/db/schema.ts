import { blob, index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * WAM data model.
 *
 * SQLite in development. The tables are deliberately plain (text ids, ISO
 * timestamps, no SQLite-only types) so the same Drizzle definitions port to
 * Postgres by swapping the dialect import.
 */

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  createdAt: text("created_at").notNull(),
});

export const workspaces = sqliteTable("workspaces", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  goal: text("goal").notNull().default(""),
  /** The master agent's plan: a short, human-edited list of steps for the session. */
  plan: text("plan").notNull().default(""),
  createdAt: text("created_at").notNull(),
});

export const memberships = sqliteTable(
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
export const agents = sqliteTable("agents", {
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
export const events = sqliteTable(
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
export const proposals = sqliteTable(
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
export const docs = sqliteTable(
  "docs",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    key: text("key").notNull().default("notes"),
    text: text("text").notNull().default(""),
    ystate: blob("ystate", { mode: "buffer" }),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("docs_workspace_key").on(t.workspaceId, t.key) })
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
  ystate BLOB,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS docs_workspace_key ON docs(workspace_id, key);
`;
