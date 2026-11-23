import { and, desc, eq, gt, inArray, max, sql } from "drizzle-orm";
import { db, id as newId, now, agents, events, users } from "../db/index.js";
import { publish } from "./bus.js";

export type EventType =
  | "session.created"
  | "member.joined"
  | "member.left"
  | "member.removed"
  | "member.role_changed"
  | "agent.attached"
  | "agent.connected"
  | "agent.trust_changed"
  /** A member paused, resumed, cancelled or redirected an agent (lib/control.ts). */
  | "agent.controlled"
  /** The agent's first call after a directive, which carried it. */
  | "agent.acknowledged"
  | "goal.set"
  | "plan.set"
  | "message.posted"
  | "proposal.created"
  | "proposal.approved"
  | "proposal.auto_approved"
  | "proposal.rejected"
  | "doc.updated"
  | "workspace.exported";

type Actor = { userId?: string | null; agentId?: string | null };

/**
 * What a deleted account, or an agent it owned, is called from then on. Their
 * events keep the old ids, which now point at nothing, so attribution stays
 * structurally intact while the person is no longer identifiable.
 */
export const DELETED_USER = "Deleted user";
export const DELETED_AGENT = "Deleted agent";

export type ShapedEvent = {
  id: string;
  seq: number;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
  actor: { kind: "user" | "agent" | "system"; id: string; name: string; ownerId?: string };
};

/**
 * An event as agents see it, on every path they can read the log. A proposal's
 * text is left out: until a person approves it, it's one agent's unreviewed
 * words, and every other agent reads the log. wam_list_proposals still shows it
 * to anyone who asks to review it. A direct write's text is left out too, for
 * size rather than trust: it is already in the doc, and the log is read in
 * bulk (wam_context carries 25 events).
 */
export function forAgents(event: ShapedEvent): ShapedEvent {
  const action = event.payload.action as { content?: string } | undefined;
  if ((event.type !== "proposal.created" && event.type !== "doc.updated") || !action) return event;
  const { content, ...rest } = action;
  return { ...event, payload: { ...event.payload, action: { ...rest, contentLength: content?.length ?? 0 } } };
}

/**
 * Appends one event to a workspace's log.
 *
 * `seq` must be gapless and monotonic per workspace for replay to work, and
 * agents append at machine speed, so the read of the last seq and the insert
 * happen in one transaction that holds a per-workspace advisory lock. Other
 * workspaces append in parallel.
 */
export async function appendEvent(
  workspaceId: string,
  type: EventType,
  payload: Record<string, unknown> = {},
  actor: Actor = {}
): Promise<ShapedEvent> {
  const row = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${workspaceId}))`);
    const [last] = await tx
      .select({ maxSeq: max(events.seq) })
      .from(events)
      .where(eq(events.workspaceId, workspaceId));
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
    await tx.insert(events).values(record);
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

  return rows.map((r) => ({
    id: r.id,
    seq: r.seq,
    type: r.type,
    payload: safeParse(r.payload),
    createdAt: r.createdAt,
    actor: actorOf(r, agentById, userById),
  }));
}

/** An id with no row behind it belonged to a deleted account; it is not "system". */
function actorOf(
  r: EventRow,
  agentById: Map<string, { id: string; name: string; ownerId: string }>,
  userById: Map<string, { id: string; name: string }>
): ShapedEvent["actor"] {
  if (r.actorAgentId) {
    const agent = agentById.get(r.actorAgentId);
    return agent
      ? { kind: "agent", id: agent.id, name: agent.name, ownerId: agent.ownerId }
      : { kind: "agent", id: r.actorAgentId, name: DELETED_AGENT };
  }
  if (r.actorUserId) {
    const user = userById.get(r.actorUserId);
    return user ? { kind: "user", id: user.id, name: user.name } : { kind: "user", id: r.actorUserId, name: DELETED_USER };
  }
  return { kind: "system", id: "system", name: "system" };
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

/**
 * The whole log, oldest first, read in pages so that no single query is
 * unbounded. For exports and anything else that needs every event.
 */
export async function allEvents(workspaceId: string, pageSize = 500) {
  const all: ShapedEvent[] = [];
  for (let since = -1; ; ) {
    const page = await listEvents(workspaceId, since, pageSize);
    all.push(...page);
    if (page.length < pageSize) return all;
    since = page[page.length - 1].seq;
  }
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
