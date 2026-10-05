import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { db, sqlite, transactSync, id as newId, now, agents, events, users } from "../db/index.js";
import { publish } from "./bus.js";

export type EventType =
  | "session.created"
  | "member.joined"
  | "agent.attached"
  | "agent.connected"
  | "goal.set"
  | "plan.set"
  | "message.posted"
  | "proposal.created"
  | "proposal.approved"
  | "proposal.rejected"
  | "doc.updated";

type Actor = { userId?: string | null; agentId?: string | null };

export type ShapedEvent = {
  id: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
  actor: { kind: "user" | "agent" | "system"; id: string; name: string; ownerId?: string };
};

/**
 * Appends one event to a workspace's log.
 *
 * `seq` must be gapless and monotonic per workspace for replay to work, and
 * agents append at machine speed, so the read of the last seq and the insert
 * happen together inside an IMMEDIATE transaction rather than as two steps.
 */
export async function appendEvent(
  workspaceId: string,
  type: EventType,
  payload: Record<string, unknown> = {},
  actor: Actor = {}
): Promise<ShapedEvent> {
  const row = transactSync(() => {
    const last = sqlite
      .prepare("SELECT MAX(seq) AS maxSeq FROM events WHERE workspace_id = ?")
      .get(workspaceId) as { maxSeq: number | null };
    const seq = (last?.maxSeq ?? -1) + 1;
    const record = {
      id: newId(),
      workspaceId,
      seq,
      type,
      payload: JSON.stringify(payload),
      actorUserId: actor.userId ?? null,
      actorAgentId: actor.agentId ?? null,
      createdAt: now(),
    };
    sqlite
      .prepare(
        `INSERT INTO events (id, workspace_id, seq, type, payload, actor_user_id, actor_agent_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        record.id,
        record.workspaceId,
        record.seq,
        record.type,
        record.payload,
        record.actorUserId,
        record.actorAgentId,
        record.createdAt
      );
    return record;
  });

  const shaped = await shapeOne(row);
  publish({ type: "event", workspaceId, event: shaped });
  return shaped;
}

type EventRow = {
  id: string;
  seq: number;
  type: string;
  payload: string;
  createdAt: string;
  actorUserId: string | null;
  actorAgentId: string | null;
};

/** Resolves actor names for a batch of events in two queries, not N. */
export async function shapeEvents(rows: EventRow[]): Promise<ShapedEvent[]> {
  if (rows.length === 0) return [];

  const userIds = [...new Set(rows.map((r) => r.actorUserId).filter(Boolean))] as string[];
  const agentIds = [...new Set(rows.map((r) => r.actorAgentId).filter(Boolean))] as string[];

  const userRows = userIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds))
    : [];
  const agentRows = agentIds.length
    ? await db
        .select({ id: agents.id, name: agents.name, ownerId: agents.ownerId })
        .from(agents)
        .where(inArray(agents.id, agentIds))
    : [];

  const userById = new Map(userRows.map((u) => [u.id, u]));
  const agentById = new Map(agentRows.map((a) => [a.id, a]));

  return rows.map((r) => {
    const agent = r.actorAgentId ? agentById.get(r.actorAgentId) : undefined;
    const user = r.actorUserId ? userById.get(r.actorUserId) : undefined;
    return {
      id: r.id,
      seq: r.seq,
      type: r.type,
      payload: safeParse(r.payload),
      createdAt: r.createdAt,
      actor: agent
        ? { kind: "agent" as const, id: agent.id, name: agent.name, ownerId: agent.ownerId }
        : user
          ? { kind: "user" as const, id: user.id, name: user.name }
          : { kind: "system" as const, id: "system", name: "system" },
    };
  });
}

async function shapeOne(row: EventRow) {
  return (await shapeEvents([row]))[0];
}

/** Events after `since`, oldest first. `since = -1` returns the whole log. */
export async function listEvents(workspaceId: string, since = -1, limit = 500) {
  const rows = await db
    .select()
    .from(events)
    .where(and(eq(events.workspaceId, workspaceId), gt(events.seq, since)))
    .orderBy(events.seq)
    .limit(limit);
  return shapeEvents(rows);
}

/** The most recent `n` events, oldest first — used to seed a joining client. */
export async function recentEvents(workspaceId: string, n = 100) {
  const rows = await db
    .select()
    .from(events)
    .where(eq(events.workspaceId, workspaceId))
    .orderBy(desc(events.seq))
    .limit(n);
  return shapeEvents(rows.reverse());
}

function safeParse(s: string): Record<string, unknown> {
  try {
    return JSON.parse(s) as Record<string, unknown>;
  } catch {
    return {};
  }
}
