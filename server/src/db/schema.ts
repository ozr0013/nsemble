import { customType, index, integer, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";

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
  createdAt: text("created_at").notNull(),
});

export const memberships = pgTable(
  "memberships",
  {
    id: text("id").primaryKey(),
    userId: text("user_id").notNull(),
    workspaceId: text("workspace_id").notNull(),
    role: text("role").notNull().default("member"), // owner | member | viewer
    createdAt: text("created_at").notNull(),
  },
  (t) => ({ uniq: uniqueIndex("memberships_user_workspace").on(t.userId, t.workspaceId) })
);

/**
 * An outside assistant a member attached over MCP. The MCP server presents a
 * token; only its SHA-256 hash is stored, so a database leak hands out no live
 * credentials. `tokenPrefix` is the first few characters, to tell tokens apart
 * in the UI. `scopes` bounds what it may do (read | propose | write).
 */
export const agents = pgTable("agents", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  tokenPrefix: text("token_prefix").notNull().default(""),
  ownerId: text("owner_id").notNull(),
  workspaceId: text("workspace_id").notNull(),
  scopes: text("scopes").notNull().default("read,propose"),
  /** How much of its work needs a person: gated (all of it) | auto-append (replacements only). */
  trust: text("trust").notNull().default("gated"),
  /**
   * What a member last told this agent to do mid-task: running | paused |
   * cancelled. Paused and cancelled agents can read but not change anything.
   */
  control: text("control").notNull().default("running"),
  /** A redirect's new instruction, delivered with the directive. */
  controlNote: text("control_note"),
  /**
   * The log seq of the latest directive, and of the one the agent has been
   * shown. A directive rides along on the agent's next call until it is
   * acknowledged, and the acknowledgment is logged.
   */
  controlSeq: integer("control_seq"),
  controlAckSeq: integer("control_ack_seq"),
  lastSeenAt: text("last_seen_at"),
  revokedAt: text("revoked_at"),
  createdAt: text("created_at").notNull(),
});

/**
 * A link that lets someone join a workspace with a given role. Like agent
 * tokens, only the hash is stored: the link itself is shown once. It works for
 * anyone holding it until it expires or is revoked.
 */
export const invites = pgTable(
  "invites",
  {
    id: text("id").primaryKey(),
    workspaceId: text("workspace_id").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    tokenPrefix: text("token_prefix").notNull().default(""),
    role: text("role").notNull().default("member"), // member | viewer
    createdById: text("created_by_id").notNull(),
    expiresAt: text("expires_at").notNull(),
    revokedAt: text("revoked_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => ({ byWorkspace: index("invites_workspace").on(t.workspaceId) })
);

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
    /** Null on an approved proposal means the agent's trust level approved it. */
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
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL DEFAULT '',
  owner_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  scopes TEXT NOT NULL DEFAULT 'read,propose',
  trust TEXT NOT NULL DEFAULT 'gated',
  control TEXT NOT NULL DEFAULT 'running',
  control_note TEXT,
  control_seq INTEGER,
  control_ack_seq INTEGER,
  last_seen_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
-- Databases from before tokens were hashed: hash what is there, so attached
-- agents keep working, then drop the plaintext column.
ALTER TABLE agents ADD COLUMN IF NOT EXISTS token_hash TEXT;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS token_prefix TEXT NOT NULL DEFAULT '';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS trust TEXT NOT NULL DEFAULT 'gated';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS control TEXT NOT NULL DEFAULT 'running';
ALTER TABLE agents ADD COLUMN IF NOT EXISTS control_note TEXT;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS control_seq INTEGER;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS control_ack_seq INTEGER;
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'agents' AND column_name = 'token'
  ) THEN
    UPDATE agents
      SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex'), token_prefix = left(token, 8)
      WHERE token_hash IS NULL;
    ALTER TABLE agents DROP COLUMN token;
  END IF;
END $$;
ALTER TABLE agents ALTER COLUMN token_hash SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agents_token_hash ON agents(token_hash);
CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member',
  created_by_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invites_workspace ON invites(workspace_id);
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
`;
