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
    role: text("role").notNull().default("member"), // owner | member | viewer
    /**
     * The hue (0-359) this person picked for their shared code here, and their
     * agents' lighter shade of it. Null keeps the one their join order gives.
     */
    codeHue: integer("code_hue"),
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
  chatReplySeq: integer("chat_reply_seq"),
  chatReplyUntil: text("chat_reply_until"),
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

/**
 * A workspace's master agent (the coordinator), as a member set it up: which
 * model it thinks with and whose API key pays for it. One per workspace.
 *
 * The key and the Coordinator agent's token are sealed (lib/vault.ts), bound
 * to the workspace id. The server never reads them except to hand them to the
 * coordinator runner, and never returns them to a browser. `keyHint` is the
 * last four characters, for the UI. `status*` is what the runner last
 * reported: starting | running | paused | error.
 */
export const coordinators = pgTable("coordinators", {
  workspaceId: text("workspace_id").primaryKey(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  keySealed: text("key_sealed"),
  keyHint: text("key_hint").notNull().default(""),
  agentId: text("agent_id").notNull(),
  agentTokenSealed: text("agent_token_sealed").notNull(),
  setById: text("set_by_id").notNull(),
  status: text("status").notNull().default("starting"),
  statusMessage: text("status_message").notNull().default(""),
  statusAt: text("status_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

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
ALTER TABLE agents ADD COLUMN IF NOT EXISTS chat_reply_seq INTEGER;
ALTER TABLE agents ADD COLUMN IF NOT EXISTS chat_reply_until TEXT;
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
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS repo_url TEXT NOT NULL DEFAULT '';
ALTER TABLE workspaces ADD COLUMN IF NOT EXISTS base_branch TEXT NOT NULL DEFAULT 'main';
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS code_hue INTEGER;
-- Two people with one color would make their shared code indistinguishable.
CREATE UNIQUE INDEX IF NOT EXISTS memberships_workspace_hue ON memberships(workspace_id, code_hue) WHERE code_hue IS NOT NULL;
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
CREATE TABLE IF NOT EXISTS coordinators (
  workspace_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  key_sealed TEXT,
  key_hint TEXT NOT NULL DEFAULT '',
  agent_id TEXT NOT NULL,
  agent_token_sealed TEXT NOT NULL,
  set_by_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'starting',
  status_message TEXT NOT NULL DEFAULT '',
  status_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS coordinators_set_by ON coordinators(set_by_id);
`;
