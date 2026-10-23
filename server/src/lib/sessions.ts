import type { IncomingMessage } from "node:http";
import { and, eq, inArray, isNull, lt } from "drizzle-orm";

import { db, id as newId, now, activity, sessions } from "../db/index.js";

/**
 * Who was here, from what, and for how long. Two tables back this:
 * `activity` for account events (sign-up, sign-in, sign-out) and `sessions`
 * for presence. Logging is best-effort: a failed write is reported and never
 * takes down the request that triggered it.
 */

export type Client = "web" | "desktop" | "mac" | "mcp" | "unknown";

/** How long an agent can be quiet before its session counts as ended. */
export const AGENT_IDLE_MS = 10 * 60 * 1000;
const HEARTBEAT_MS = 60 * 1000;

/**
 * Names the app on the other end. Clients that can't set a recognisable
 * user agent (the desktop tray's node websocket) pass `?client=` instead.
 */
export function clientFrom(userAgent: string | undefined, explicit?: string | null): Client {
  if (explicit === "web" || explicit === "desktop" || explicit === "mac" || explicit === "mcp") {
    return explicit;
  }
  const ua = userAgent ?? "";
  if (/Electron/i.test(ua)) return "desktop";
  if (/CFNetwork|Darwin/i.test(ua)) return "mac";
  if (/Mozilla/i.test(ua)) return "web";
  return "unknown";
}

function ipFrom(req: IncomingMessage) {
  const fwd = req.headers["x-forwarded-for"];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
  return first || req.socket.remoteAddress || null;
}

type ActivityType = "user.registered" | "user.login" | "user.login_failed" | "user.logout";

export async function logActivity(
  type: ActivityType,
  req: IncomingMessage,
  who: { userId?: string | null; email?: string | null } = {}
) {
  try {
    const userAgent = req.headers["user-agent"] ?? null;
    await db.insert(activity).values({
      id: newId(),
      type,
      userId: who.userId ?? null,
      email: who.email ?? null,
      client: clientFrom(userAgent ?? undefined),
      ip: ipFrom(req),
      userAgent,
      createdAt: now(),
    });
  } catch (err) {
    console.error("[wam] activity log failed", err);
  }
}

/* ----------------------------- human sessions ----------------------------- */

/** Sessions this process holds open, kept fresh by the heartbeat below. */
const liveUserSessions = new Set<string>();

export async function openUserSession(userId: string, workspaceId: string, client: Client) {
  const stamp = now();
  const sessionId = newId();
  try {
    await db.insert(sessions).values({
      id: sessionId,
      kind: "user",
      userId,
      workspaceId,
      client,
      startedAt: stamp,
      lastSeenAt: stamp,
    });
    liveUserSessions.add(sessionId);
    return sessionId;
  } catch (err) {
    console.error("[wam] session open failed", err);
    return null;
  }
}

export async function closeUserSession(sessionId: string | null) {
  if (!sessionId) return;
  liveUserSessions.delete(sessionId);
  const stamp = now();
  try {
    await db
      .update(sessions)
      .set({ lastSeenAt: stamp, endedAt: stamp })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.endedAt)));
  } catch (err) {
    console.error("[wam] session close failed", err);
  }
}

/* ----------------------------- agent sessions ----------------------------- */

/**
 * Agents talk over plain HTTP, so there is no socket to close. Each call
 * extends the agent's open session; the first call after `AGENT_IDLE_MS` of
 * quiet closes the old one at its last call and opens a new one.
 */
export async function touchAgentSession(
  agent: { id: string; ownerId: string; workspaceId: string },
  isNewConnection: boolean
) {
  const stamp = now();
  try {
    const open = await db
      .select({ id: sessions.id, lastSeenAt: sessions.lastSeenAt })
      .from(sessions)
      .where(and(eq(sessions.agentId, agent.id), isNull(sessions.endedAt)))
      .limit(1);

    if (open[0] && !isNewConnection) {
      await db.update(sessions).set({ lastSeenAt: stamp }).where(eq(sessions.id, open[0].id));
      return;
    }
    if (open[0]) {
      await db
        .update(sessions)
        .set({ endedAt: open[0].lastSeenAt })
        .where(eq(sessions.id, open[0].id));
    }
    await db.insert(sessions).values({
      id: newId(),
      kind: "agent",
      userId: agent.ownerId,
      agentId: agent.id,
      workspaceId: agent.workspaceId,
      client: "mcp",
      startedAt: stamp,
      lastSeenAt: stamp,
    });
  } catch (err) {
    console.error("[wam] agent session update failed", err);
  }
}

/* -------------------------------- upkeep --------------------------------- */

/**
 * Keeps `sessions` honest across restarts and idle agents. On boot, any human
 * session still open belonged to a previous process that died without closing
 * it, so it ends at its last heartbeat. This assumes one server process.
 */
export async function startSessionUpkeep() {
  await db
    .update(sessions)
    .set({ endedAt: sessions.lastSeenAt })
    .where(and(eq(sessions.kind, "user"), isNull(sessions.endedAt)));

  const tick = async () => {
    const stamp = now();
    if (liveUserSessions.size > 0) {
      await db
        .update(sessions)
        .set({ lastSeenAt: stamp })
        .where(inArray(sessions.id, [...liveUserSessions]));
    }
    const idleBefore = new Date(Date.now() - AGENT_IDLE_MS).toISOString();
    await db
      .update(sessions)
      .set({ endedAt: sessions.lastSeenAt })
      .where(
        and(eq(sessions.kind, "agent"), isNull(sessions.endedAt), lt(sessions.lastSeenAt, idleBefore))
      );
  };

  setInterval(() => void tick().catch((e) => console.error("[wam] session upkeep failed", e)), HEARTBEAT_MS).unref();
}
