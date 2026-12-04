import { and, desc, eq, gt, inArray, max, sql } from "drizzle-orm";
import { db, id as newId, now, agents, events, users } from "../db/index.js";
import { publish } from "./bus.js";
import { actorOf } from "./anonymize.js";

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
  /** A member added or replaced the master agent's model and API key. The key is never in the payload. */
  | "coordinator.configured"
  /** A member turned the master agent off, which deletes its key. */
  | "coordinator.removed"
  | "goal.set"
  | "plan.set"
  | "message.posted"
  | "proposal.created"
  | "proposal.approved"
  | "proposal.auto_approved"
  | "proposal.rejected"
  | "doc.updated"
  | "workspace.exported"
  | "repo.linked"
  | "code.changed";

type Actor = { userId?: string | null; agentId?: string | null };
type EventTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

// Re-exported so routes keep importing them from here; they live in
// anonymize.ts with the rest of the deleted-account rules.
export { DELETED_AGENT, DELETED_USER } from "./anonymize.js";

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
  return (await appendEventIf(workspaceId, type, payload, actor, async () => true))!;
}

/** Commits the caller's claim and the event together, or publishes neither. */
export async function appendEventIf(
  workspaceId: string,
  type: EventType,
  payload: Record<string, unknown>,
  actor: Actor,
  commit: (tx: EventTransaction) => Promise<boolean>,
): Promise<ShapedEvent | null> {
  const row = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${workspaceId}))`);
    if (!(await commit(tx))) return null;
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

  if (!row) return null;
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
