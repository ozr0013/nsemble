import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, RequestHandler, Response } from "express";
import { and, eq } from "drizzle-orm";

import { db, now, agents, memberships, users } from "../db/index.js";
import { readToken, type SessionUser } from "./tokens.js";
import { appendEvent } from "./events.js";
import { publish } from "./bus.js";
import { AGENT_IDLE_MS, touchAgentSession } from "./sessions.js";

export const COOKIE = "wam_session";

// Token, password and secret helpers live in tokens.ts (database-free, unit tested).
export { hashPassword, jwtSecret, readToken, signToken, verifyPassword, type SessionUser } from "./tokens.js";

/** Passes an async handler's failure to the error handler; Express 4 won't catch it on its own. */
export const guarded = (handler: RequestHandler): RequestHandler => (req, res, next) => {
  Promise.resolve(handler(req, res, next)).catch(next);
};

export type SessionAgent = {
  id: string;
  name: string;
  ownerId: string;
  workspaceId: string;
  scopes: string[];
  trust: string;
  /** Set by members mid-task; see lib/control.ts. */
  control: "running" | "paused" | "cancelled";
  controlNote: string | null;
  controlSeq: number | null;
  controlAckSeq: number | null;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: SessionUser;
      agent?: SessionAgent;
    }
  }
}

function tokenFromRequest(req: Request): string | null {
  const cookie = (req as Request & { cookies?: Record<string, string> }).cookies?.[COOKIE];
  if (cookie) return cookie;
  const header = req.headers.authorization;
  return header?.startsWith("Bearer ") ? header.slice(7) : null;
}

/**
 * Requires a signed-in human whose account still exists. The JWT alone can't
 * tell: it stays valid for 30 days whether or not the account is deleted, so
 * each request also looks the user up (one primary-key read).
 */
export const requireUser = guarded(async (req, res, next) => {
  const token = tokenFromRequest(req);
  const claims = token ? readToken(token) : null;
  if (!claims) return void res.status(401).json({ error: "not signed in" });

  const rows = await db
    .select({ id: users.id, email: users.email, name: users.name })
    .from(users)
    .where(eq(users.id, claims.id))
    .limit(1);
  if (!rows[0]) return void res.status(401).json({ error: "not signed in" });

  req.user = rows[0];
  next();
});

export async function isMember(userId: string, workspaceId: string) {
  const rows = await db
    .select({ role: memberships.role })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.workspaceId, workspaceId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Requires the signed-in human to be a member of the workspace in the path. */
export async function requireMember(req: Request, res: Response, next: NextFunction) {
  const workspaceId = req.params.workspaceId ?? req.params.id;
  if (!req.user) return res.status(401).json({ error: "not signed in" });
  if (!(await isMember(req.user.id, workspaceId))) {
    return res.status(403).json({ error: "not a member of this workspace" });
  }
  next();
}

/** Requires the signed-in human to own the workspace in the path. Use in place of requireMember. */
/** Viewers can read everything in a workspace and change nothing. */
export const canEdit = (role: string) => role !== "viewer";

/** Requires a member who can change the workspace in the path, so not a viewer. */
export const requireEditor = guarded(async (req, res, next) => {
  const workspaceId = req.params.workspaceId ?? req.params.id;
  if (!req.user) return void res.status(401).json({ error: "not signed in" });
  const membership = await isMember(req.user.id, workspaceId);
  if (!membership) return void res.status(403).json({ error: "not a member of this workspace" });
  if (!canEdit(membership.role)) {
    return void res.status(403).json({ error: "viewers can't change this workspace" });
  }
  next();
});

export const requireOwner = guarded(async (req, res, next) => {
  const workspaceId = req.params.workspaceId ?? req.params.id;
  if (!req.user) return void res.status(401).json({ error: "not signed in" });
  const membership = await isMember(req.user.id, workspaceId);
  if (!membership) return void res.status(403).json({ error: "not a member of this workspace" });
  if (membership.role !== "owner") {
    return void res.status(403).json({ error: "only the workspace owner can do that" });
  }
  next();
});

/**
 * The stored form of an agent token. A plain SHA-256 is enough here: unlike a
 * password, the token is 192 random bits, so there is nothing to brute-force
 * or look up, and it has to be checked on every call an agent makes.
 */
export const hashAgentToken = (token: string) => createHash("sha256").update(token).digest("hex");

/** A new agent token, and the columns to store for it. Show `token` once; it can't be recovered. */
export function issueAgentToken() {
  const token = `wam_${randomBytes(24).toString("hex")}`;
  return { token, tokenHash: hashAgentToken(token), tokenPrefix: token.slice(0, 8) };
}

/** A new invite token, stored the same way as an agent token and for the same reasons. */
export function issueInviteToken() {
  const token = `inv_${randomBytes(24).toString("hex")}`;
  return { token, tokenHash: hashAgentToken(token), tokenPrefix: token.slice(0, 8) };
}

export async function agentFromToken(token: string): Promise<SessionAgent | null> {
  const rows = await db.select().from(agents).where(eq(agents.tokenHash, hashAgentToken(token))).limit(1);
  const agent = rows[0];
  if (!agent || agent.revokedAt) return null;
  return {
    id: agent.id,
    name: agent.name,
    ownerId: agent.ownerId,
    workspaceId: agent.workspaceId,
    scopes: agent.scopes.split(",").map((s) => s.trim()).filter(Boolean),
    trust: agent.trust,
    control: agent.control === "paused" || agent.control === "cancelled" ? agent.control : "running",
    controlNote: agent.controlNote,
    controlSeq: agent.controlSeq,
    controlAckSeq: agent.controlAckSeq,
  };
}

/** Requires a valid agent token, presented by the MCP server on a member's behalf. */
async function authenticateAgent(req: Request, res: Response, next: NextFunction, recordPresence: boolean) {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "missing agent token" });

  const agent = await agentFromToken(token);
  if (!agent) return res.status(401).json({ error: "invalid or revoked agent token" });

  if (recordPresence) await noteAgentSeen(agent);
  req.agent = agent;
  next();
}

export const requireAgent = (req: Request, res: Response, next: NextFunction) => authenticateAgent(req, res, next, true);
/** An idle reply poll should not masquerade as active workspace tool use. */
export const requireReplyAgent = (req: Request, res: Response, next: NextFunction) => authenticateAgent(req, res, next, false);

/**
 * Records that an agent is active right now so clients can show it as live,
 * and writes an `agent.connected` event the first time it shows up after a
 * gap of `AGENT_IDLE_MS`. That keeps "connected" to one event per working
 * session, not one per tool call. The assistant never announces itself; the
 * server does, from the fact that it called.
 */
async function noteAgentSeen(agent: SessionAgent) {
  const rows = await db
    .select({ lastSeenAt: agents.lastSeenAt })
    .from(agents)
    .where(eq(agents.id, agent.id))
    .limit(1);
  const last = rows[0]?.lastSeenAt ? Date.parse(rows[0].lastSeenAt) : NaN;
  const stamp = now();
  await db.update(agents).set({ lastSeenAt: stamp }).where(eq(agents.id, agent.id));

  const isNewConnection = Number.isNaN(last) || Date.now() - last > AGENT_IDLE_MS;
  await touchAgentSession(agent, isNewConnection);

  if (isNewConnection) {
    await appendEvent(
      agent.workspaceId,
      "agent.connected",
      { agentName: agent.name, scopes: agent.scopes },
      { agentId: agent.id, userId: agent.ownerId }
    );
  }
  // Cheap "still here" signal; clients refresh last-seen without a log entry.
  publish({ type: "agents", workspaceId: agent.workspaceId });
}

export function requireScope(scope: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.agent?.scopes.includes(scope)) {
      return res.status(403).json({ error: `agent token lacks the "${scope}" scope` });
    }
    next();
  };
}
