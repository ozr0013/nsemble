import { and, eq, gt, isNull, max, sql } from "drizzle-orm";
import { agents, db, events, memberships } from "../db/index.js";
import type { SessionAgent } from "./auth.js";
import { appendEventIf } from "./events.js";
import { liveFeedback } from "./live-edits.js";
import { findSecrets } from "./secrets.js";

const LEASE_MS = 180_000;

/** A locked per-agent cursor keeps two clients from starting the same turn. */
export function claimChatReply(agent: SessionAgent) {
  const { id, workspaceId, ownerId } = agent;
  return db.transaction(async (tx) => {
    const [current] = await tx.select({
      seq: agents.chatReplySeq, until: agents.chatReplyUntil, control: agents.control,
    }).from(agents).where(and(eq(agents.id, id), isNull(agents.revokedAt))).for("update");
    if (!current) return null;

    const [member] = await tx.select({ role: memberships.role }).from(memberships)
      .where(and(eq(memberships.userId, ownerId), eq(memberships.workspaceId, workspaceId)));
    if (!member || member.role === "viewer") return null;
    if (current.seq === null) {
      // Connecting a responder gives no permission to replay older requests.
      const [tail] = await tx.select({ seq: max(events.seq) }).from(events).where(eq(events.workspaceId, workspaceId));
      await tx.update(agents).set({ chatReplySeq: tail?.seq ?? -1 }).where(eq(agents.id, id));
      return null;
    }
    if (current.control !== "running" || (current.until && Date.parse(current.until) > Date.now())) return null;
    if (liveFeedback(workspaceId).runs.some((run) => run.agent.id === id && run.status === "working")) return null;

    const target = JSON.stringify([{ kind: "agent", id }]);
    const [message] = await tx.select({ seq: events.seq, payload: events.payload }).from(events).where(and(
      eq(events.workspaceId, workspaceId),
      eq(events.type, "message.posted"),
      eq(events.actorUserId, ownerId),
      isNull(events.actorAgentId),
      gt(events.seq, current.seq),
      sql`(${events.payload}::jsonb -> 'mentions') @> ${target}::jsonb`,
    )).orderBy(events.seq).limit(1);
    if (!message) return null;
    const payload = JSON.parse(message.payload) as { text?: string };
    await tx.update(agents).set({
      chatReplySeq: message.seq,
      chatReplyUntil: new Date(Date.now() + LEASE_MS).toISOString(),
    }).where(eq(agents.id, id));
    return { seq: message.seq, text: payload.text ?? "" };
  });
}

export async function finishChatReply(agent: SessionAgent, seq: number, text?: string) {
  const pending = and(
    eq(agents.id, agent.id),
    isNull(agents.revokedAt),
    eq(agents.chatReplySeq, seq),
    gt(agents.chatReplyUntil, new Date().toISOString()),
  );
  if (!text || findSecrets(text).length) {
    await db.update(agents).set({ chatReplyUntil: null }).where(pending);
    return false;
  }
  const reply = await appendEventIf(agent.workspaceId, "message.posted", { text, replyToSeq: seq }, {
    agentId: agent.id,
    userId: agent.ownerId,
  }, async (tx) => {
    const [released] = await tx.update(agents).set({ chatReplyUntil: null })
      .where(and(pending, eq(agents.control, "running"), sql`EXISTS (
        SELECT 1 FROM ${memberships}
        WHERE ${memberships.userId} = ${agent.ownerId}
          AND ${memberships.workspaceId} = ${agent.workspaceId}
          AND ${memberships.role} <> 'viewer'
      )`)).returning({ id: agents.id });
    return Boolean(released);
  });
  return Boolean(reply);
}
