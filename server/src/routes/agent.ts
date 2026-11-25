import { Router } from "express";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import { db, id as newId, now, agents, memberships, proposals, users, workspaces } from "../db/index.js";
import { requireAgent, requireScope } from "../lib/auth.js";
import { appendEvent, DELETED_AGENT, DELETED_USER, listEvents, recentEvents } from "../lib/events.js";
import { publish } from "../lib/bus.js";
import { applyAction, readDoc, type DocAction } from "../lib/ydocs.js";
import { recordShare, stopSharing } from "../lib/code-changes.js";
import { shareSchema, wrap } from "./changes.js";

/**
 * The surface an outside assistant sees, authenticated by agent token. The MCP
 * server is the only intended client. With the default scopes an agent can
 * read and propose but never apply: writes go through the approval gate.
 */
export const agentRouter = Router();
agentRouter.use(requireAgent);

/** Compact orientation payload — deliberately small to stay context-cheap. */
agentRouter.get("/context", requireScope("read"), async (req, res) => {
  const { workspaceId } = req.agent!;
  const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const workspace = rows[0];
  if (!workspace) return res.status(404).json({ error: "workspace is gone" });

  const [memberRows, agentRows, pending, recent] = await Promise.all([
    db
      .select({ name: users.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId)),
    db
      .select({ name: agents.name })
      .from(agents)
      .where(and(eq(agents.workspaceId, workspaceId), isNull(agents.revokedAt))),
    db
      .select({ n: sql<number>`count(*)` })
      .from(proposals)
      .where(and(eq(proposals.workspaceId, workspaceId), eq(proposals.status, "pending"))),
    recentEvents(workspaceId, 25),
  ]);

  res.json({
    workspace: { id: workspace.id, name: workspace.name, goal: workspace.goal, plan: workspace.plan },
    // The repo whose changes may be shared, so the MCP bridge knows what to compare against.
    repo: workspace.repoUrl ? { url: workspace.repoUrl, baseBranch: workspace.baseBranch } : null,
    you: { agentId: req.agent!.id, name: req.agent!.name, scopes: req.agent!.scopes },
    members: memberRows.map((m) => m.name),
    agents: agentRows.map((a) => a.name),
    pendingProposals: Number(pending[0]?.n ?? 0),
    recentEvents: recent.map((e) => ({
      seq: e.seq,
      type: e.type,
      actor: e.actor.name,
      payload: e.payload,
    })),
  });
});

/**
 * Code changes from the clone the agent works in, shared by the MCP bridge
 * when that clone opted in. Credited to the agent and its owner. Sharing
 * changes no shared state, so the read scope is enough, as with messages.
 */
agentRouter.post(
  "/changes",
  requireScope("read"),
  wrap(async (req, res) => {
    const parsed = shareSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { workspaceId, id: agentId, ownerId } = req.agent!;
    const out = await recordShare(workspaceId, { userId: ownerId, agentId }, parsed.data);
    res.status(out.status).json(out.body);
  })
);

/** Stop sharing: deletes this agent's shared changes now, from one clone (?clone=) or all. */
agentRouter.delete(
  "/changes",
  requireScope("read"),
  wrap(async (req, res) => {
    const { workspaceId, id: agentId, ownerId } = req.agent!;
    const clone = typeof req.query.clone === "string" ? req.query.clone : undefined;
    res.json({ ok: true, removed: await stopSharing(workspaceId, { userId: ownerId, agentId }, clone) });
  })
);

agentRouter.get("/doc", requireScope("read"), async (req, res) => {
  const key = String(req.query.key ?? "notes");
  res.json({ key, text: await readDoc(req.agent!.workspaceId, key) });
});

agentRouter.get("/events", requireScope("read"), async (req, res) => {
  const events = await listEvents(req.agent!.workspaceId, Number(req.query.since ?? -1), 200);
  res.json({ events });
});

agentRouter.post("/messages", requireScope("read"), async (req, res) => {
  const parsed = z.object({ text: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "text is required" });

  const event = await appendEvent(
    req.agent!.workspaceId,
    "message.posted",
    { text: parsed.data.text },
    { agentId: req.agent!.id, userId: req.agent!.ownerId }
  );
  res.json({ event });
});

const actionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("doc.append"), docKey: z.string().default("notes"), content: z.string() }),
  z.object({ kind: z.literal("doc.replace"), docKey: z.string().default("notes"), content: z.string() }),
]);

agentRouter.post("/proposals", requireScope("propose"), async (req, res) => {
  const parsed = z
    .object({ title: z.string().min(1), rationale: z.string().default(""), action: actionSchema })
    .safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join("; ") });
  }

  const { workspaceId, id: agentId, ownerId } = req.agent!;
  const proposal = {
    id: newId(),
    workspaceId,
    agentId,
    title: parsed.data.title,
    rationale: parsed.data.rationale,
    action: JSON.stringify(parsed.data.action),
    status: "pending",
    decidedById: null,
    decidedAt: null,
    createdAt: now(),
  };
  await db.insert(proposals).values(proposal);

  await appendEvent(
    workspaceId,
    "proposal.created",
    { proposalId: proposal.id, title: proposal.title, action: parsed.data.action },
    { agentId, userId: ownerId }
  );
  publish({ type: "proposals", workspaceId });

  res.json({
    proposal: { id: proposal.id, status: proposal.status },
    note: "Queued for human approval. Nothing has been written to shared state yet.",
  });
});

agentRouter.get("/proposals", requireScope("read"), async (req, res) => {
  const rows = await db
    .select()
    .from(proposals)
    .where(eq(proposals.workspaceId, req.agent!.workspaceId))
    .orderBy(desc(proposals.createdAt))
    .limit(50);

  // A coordinating agent needs to read what its peers proposed, not just the
  // titles, so the full action rides along. Names resolve in two queries.
  const agentIds = [...new Set(rows.map((p) => p.agentId).filter(Boolean))] as string[];
  const deciderIds = [...new Set(rows.map((p) => p.decidedById).filter(Boolean))] as string[];
  const agentRows = agentIds.length ? await db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds)) : [];
  const userRows = deciderIds.length ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, deciderIds)) : [];
  const agentName = new Map(agentRows.map((a) => [a.id, a.name]));
  const userName = new Map(userRows.map((u) => [u.id, u.name]));

  res.json({
    proposals: rows.map((p) => ({
      id: p.id,
      title: p.title,
      rationale: p.rationale,
      action: JSON.parse(p.action),
      status: p.status,
      mine: p.agentId === req.agent!.id,
      agent: p.agentId ? (agentName.get(p.agentId) ?? DELETED_AGENT) : null,
      decidedBy: p.decidedById ? (userName.get(p.decidedById) ?? DELETED_USER) : null,
      createdAt: p.createdAt,
      decidedAt: p.decidedAt,
    })),
  });
});

/** Direct write, only for an agent a member explicitly granted the write scope. */
agentRouter.post("/doc", requireScope("write"), async (req, res) => {
  const parsed = actionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid action" });

  const text = await applyAction(req.agent!.workspaceId, parsed.data as DocAction);
  await appendEvent(
    req.agent!.workspaceId,
    "doc.updated",
    { docKey: parsed.data.docKey, via: "direct-write" },
    { agentId: req.agent!.id, userId: req.agent!.ownerId }
  );
  res.json({ ok: true, text });
});
