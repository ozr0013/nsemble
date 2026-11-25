import { Router } from "express";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { randomBytes } from "node:crypto";

import {
  db,
  id as newId,
  now,
  agents,
  docs,
  events,
  memberships,
  proposals,
  users,
  workspaces,
} from "../db/index.js";
import { isMember, requireMember, requireOwner, requireUser } from "../lib/auth.js";
import { deleteWorkspace } from "../lib/deletion.js";
import { changesSummary, stopSharing } from "../lib/code-changes.js";
import { normalizeRepoUrl } from "../lib/code-sessions.js";
import { changesRouter } from "./changes.js";
import { allEvents, appendEvent, DELETED_AGENT, DELETED_USER, listEvents } from "../lib/events.js";
import { publish } from "../lib/bus.js";
import { applyAction, readDoc, type DocAction } from "../lib/ydocs.js";

export const workspacesRouter = Router();
workspacesRouter.use(requireUser);

// Shared code changes (routes/changes.ts), for members of the workspace.
workspacesRouter.use("/:workspaceId/changes", requireMember, changesRouter);

/* ------------------------------- workspaces ------------------------------- */

workspacesRouter.get("/", async (req, res) => {
  const mine = await db
    .select({ workspaceId: memberships.workspaceId, role: memberships.role })
    .from(memberships)
    .where(eq(memberships.userId, req.user!.id));

  if (mine.length === 0) return res.json({ workspaces: [] });
  const ids = mine.map((m) => m.workspaceId);

  const rows = await db.select().from(workspaces).where(inArray(workspaces.id, ids));
  const toMap = (list: { workspaceId: string; n: number }[]) =>
    new Map(list.map((r) => [r.workspaceId, Number(r.n)]));

  const [memberCounts, agentCounts, eventCounts] = await Promise.all([
    db
      .select({ workspaceId: memberships.workspaceId, n: sql<number>`count(*)` })
      .from(memberships)
      .where(inArray(memberships.workspaceId, ids))
      .groupBy(memberships.workspaceId)
      .then(toMap),
    db
      .select({ workspaceId: agents.workspaceId, n: sql<number>`count(*)` })
      .from(agents)
      .where(and(inArray(agents.workspaceId, ids), isNull(agents.revokedAt)))
      .groupBy(agents.workspaceId)
      .then(toMap),
    db
      .select({ workspaceId: events.workspaceId, n: sql<number>`count(*)` })
      .from(events)
      .where(inArray(events.workspaceId, ids))
      .groupBy(events.workspaceId)
      .then(toMap),
  ]);

  const roleById = new Map(mine.map((m) => [m.workspaceId, m.role]));
  res.json({
    workspaces: rows
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((w) => ({
        id: w.id,
        name: w.name,
        goal: w.goal,
        role: roleById.get(w.id) ?? "member",
        createdAt: w.createdAt,
        counts: {
          members: memberCounts.get(w.id) ?? 0,
          agents: agentCounts.get(w.id) ?? 0,
          events: eventCounts.get(w.id) ?? 0,
        },
      })),
  });
});

workspacesRouter.post("/", async (req, res) => {
  const parsed = z
    .object({ name: z.string().min(1), goal: z.string().default("") })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "name is required" });

  const workspace = { id: newId(), name: parsed.data.name, goal: parsed.data.goal, createdAt: now() };
  await db.insert(workspaces).values(workspace);
  await db.insert(memberships).values({
    id: newId(),
    userId: req.user!.id,
    workspaceId: workspace.id,
    role: "owner",
    createdAt: now(),
  });
  await db
    .insert(docs)
    .values({ id: newId(), workspaceId: workspace.id, key: "notes", text: "", updatedAt: now() });

  await appendEvent(workspace.id, "session.created", { name: workspace.name }, { userId: req.user!.id });
  if (workspace.goal) {
    await appendEvent(workspace.id, "goal.set", { goal: workspace.goal }, { userId: req.user!.id });
  }
  res.json({ workspace });
});

/** Join by workspace id — the MVP stand-in for invite links. */
workspacesRouter.post("/:workspaceId/join", async (req, res) => {
  const { workspaceId } = req.params;
  const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!rows.length) return res.status(404).json({ error: "no such workspace" });

  if (!(await isMember(req.user!.id, workspaceId))) {
    await db
      .insert(memberships)
      .values({ id: newId(), userId: req.user!.id, workspaceId, role: "member", createdAt: now() });
    await appendEvent(workspaceId, "member.joined", { name: req.user!.name }, { userId: req.user!.id });
  }
  res.json({ ok: true, workspace: rows[0] });
});

workspacesRouter.get("/:workspaceId", requireMember, async (req, res) => {
  const { workspaceId } = req.params;
  const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const workspace = rows[0];
  if (!workspace) return res.status(404).json({ error: "no such workspace" });

  const memberRows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, workspaceId))
    // Join order, ties broken by id: the web app colors each person by their place in it.
    .orderBy(asc(memberships.createdAt), asc(users.id));

  const agentRows = await db
    .select()
    .from(agents)
    .where(and(eq(agents.workspaceId, workspaceId), isNull(agents.revokedAt)));

  res.json({
    workspace: {
      id: workspace.id,
      name: workspace.name,
      goal: workspace.goal,
      plan: workspace.plan,
      repoUrl: workspace.repoUrl,
      baseBranch: workspace.baseBranch,
      members: memberRows,
      agents: agentRows.map((a) => ({
        id: a.id,
        name: a.name,
        ownerId: a.ownerId,
        scopes: a.scopes.split(","),
        lastSeenAt: a.lastSeenAt,
      })),
    },
    doc: await readDoc(workspaceId, "notes"),
  });
});

workspacesRouter.patch("/:workspaceId", requireMember, async (req, res) => {
  const parsed = z
    .object({
      goal: z.string().optional(),
      plan: z.string().optional(),
      // The repo whose code members may share; "" unlinks it.
      repoUrl: z.string().max(500).optional(),
      baseBranch: z
        .string()
        .regex(/^[A-Za-z0-9._/-]{1,100}$/, "baseBranch must be a branch name like main")
        .optional(),
    })
    .refine((v) => Object.values(v).some((x) => x !== undefined), "goal, plan, repoUrl or baseBranch is required")
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });

  const { workspaceId } = req.params;
  const { repoUrl, baseBranch } = parsed.data;
  if (repoUrl !== undefined || baseBranch !== undefined) {
    // Which repo gets shared into the workspace is the owner's call.
    if ((await isMember(req.user!.id, workspaceId))?.role !== "owner") {
      return res.status(403).json({ error: "only the workspace owner can link its repo" });
    }
    // Stored normalized, which also strips any credentials in a pasted https URL.
    const link = {
      ...(repoUrl !== undefined ? { repoUrl: repoUrl.trim() ? normalizeRepoUrl(repoUrl) : "" } : {}),
      ...(baseBranch !== undefined ? { baseBranch } : {}),
    };
    await db.update(workspaces).set(link).where(eq(workspaces.id, workspaceId));
    const [linked] = await db
      .select({ repoUrl: workspaces.repoUrl, baseBranch: workspaces.baseBranch })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId));
    await appendEvent(workspaceId, "repo.linked", { repoUrl: linked.repoUrl, baseBranch: linked.baseBranch }, { userId: req.user!.id });
  }
  if (parsed.data.goal !== undefined) {
    await db.update(workspaces).set({ goal: parsed.data.goal }).where(eq(workspaces.id, workspaceId));
    await appendEvent(workspaceId, "goal.set", { goal: parsed.data.goal }, { userId: req.user!.id });
  }
  if (parsed.data.plan !== undefined) {
    await db.update(workspaces).set({ plan: parsed.data.plan }).where(eq(workspaces.id, workspaceId));
    await appendEvent(workspaceId, "plan.set", { plan: parsed.data.plan }, { userId: req.user!.id });
  }
  res.json({ ok: true });
});

/**
 * Deletes the workspace and everything in it for every member: timeline,
 * proposals, the shared doc, and its agents' tokens. Owner only, since it
 * destroys other people's work too.
 */
workspacesRouter.delete("/:workspaceId", requireOwner, async (req, res, next) => {
  try {
    await deleteWorkspace(req.params.workspaceId);
    res.json({ ok: true });
  } catch (err) {
    next(err); // Express 4 doesn't catch async errors on its own
  }
});

/* ---------------------------------- doc ----------------------------------- */

const humanActionSchema = z.object({
  kind: z.enum(["doc.append", "doc.replace"]),
  docKey: z.string().default("notes"),
  content: z.string(),
});

workspacesRouter.get("/:workspaceId/doc", requireMember, async (req, res) => {
  const key = String(req.query.key ?? "notes");
  res.json({ key, text: await readDoc(req.params.workspaceId, key) });
});

/**
 * A member's edit from a client that does not speak Yjs (the native Mac app).
 * It lands through the same server-side Y.Doc as approved proposals, so
 * browser clients watch it arrive instead of discovering it on refresh.
 */
workspacesRouter.post("/:workspaceId/doc", requireMember, async (req, res) => {
  const parsed = humanActionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "kind and content are required" });

  const { workspaceId } = req.params;
  const text = await applyAction(workspaceId, parsed.data as DocAction);
  await appendEvent(
    workspaceId,
    "doc.updated",
    { docKey: parsed.data.docKey, via: "human" },
    { userId: req.user!.id }
  );
  res.json({ ok: true, text });
});

/* ---------------------------------- log ----------------------------------- */

workspacesRouter.get("/:workspaceId/events", requireMember, async (req, res) => {
  res.json({ events: await listEvents(req.params.workspaceId, Number(req.query.since ?? -1)) });
});

workspacesRouter.post("/:workspaceId/messages", requireMember, async (req, res) => {
  const parsed = z
    .object({ text: z.string().min(1), toAgentId: z.string().optional() })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "text is required" });

  const { workspaceId } = req.params;
  const payload: Record<string, unknown> = { text: parsed.data.text };

  // A note addressed to one specific agent, not the whole timeline. Resolve
  // and denormalize the name now so the client never has to look it up.
  if (parsed.data.toAgentId) {
    const rows = await db
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(
        and(eq(agents.id, parsed.data.toAgentId), eq(agents.workspaceId, workspaceId), isNull(agents.revokedAt))
      )
      .limit(1);
    if (!rows.length) return res.status(404).json({ error: "no such agent" });
    payload.toAgentId = rows[0].id;
    payload.toAgentName = rows[0].name;
  }

  const event = await appendEvent(workspaceId, "message.posted", payload, { userId: req.user!.id });
  res.json({ event });
});

/* --------------------------------- export --------------------------------- */

/**
 * Everything in a workspace as one JSON file: the workspace, its members, its
 * agents, the whole log, the proposals and the docs. Any member may take a
 * copy, since members can already read all of it; the copy is logged so the
 * team can see who took one. Columns are named, not `select()`ed, so agent
 * tokens and password hashes can't ride along if the schema grows.
 */
workspacesRouter.get("/:workspaceId/export", requireMember, async (req, res) => {
  const { workspaceId } = req.params;
  const rows = await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  const workspace = rows[0];
  if (!workspace) return res.status(404).json({ error: "no such workspace" });

  const [memberRows, agentRows, log, proposalList, docRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: memberships.role,
        joinedAt: memberships.createdAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId)),
    db
      .select({
        id: agents.id,
        name: agents.name,
        ownerId: agents.ownerId,
        scopes: agents.scopes,
        createdAt: agents.createdAt,
        lastSeenAt: agents.lastSeenAt,
        revokedAt: agents.revokedAt,
      })
      .from(agents)
      .where(eq(agents.workspaceId, workspaceId)),
    allEvents(workspaceId),
    shapedProposals(workspaceId),
    db.select({ key: docs.key }).from(docs).where(eq(docs.workspaceId, workspaceId)),
  ]);
  // From the live doc, so edits still waiting to be saved are included.
  const docTexts = await Promise.all(docRows.map(async ({ key }) => ({ key, text: await readDoc(workspaceId, key) })));

  const exportedAt = now();
  const bundle = {
    format: "nsemble.workspace-export",
    version: 1,
    exportedAt,
    exportedBy: { id: req.user!.id, name: req.user!.name },
    workspace: {
      id: workspace.id,
      name: workspace.name,
      goal: workspace.goal,
      plan: workspace.plan,
      createdAt: workspace.createdAt,
    },
    members: memberRows,
    agents: agentRows.map((a) => ({ ...a, scopes: a.scopes.split(",") })),
    events: log,
    proposals: proposalList,
    docs: docTexts,
    // Who changed which files and by how much; never the code, which stays
    // under each sharer's control (they can stop sharing and delete it).
    codeChanges: await changesSummary(workspaceId),
  };

  await appendEvent(workspaceId, "workspace.exported", {}, { userId: req.user!.id });

  const slug = workspace.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workspace";
  res.setHeader("Content-Disposition", `attachment; filename="nsemble-${slug}-${exportedAt.slice(0, 10)}.json"`);
  res.type("json").send(JSON.stringify(bundle, null, 2));
});

/* --------------------------------- agents --------------------------------- */

workspacesRouter.post("/:workspaceId/agents", requireMember, async (req, res) => {
  const parsed = z
    .object({
      name: z.string().min(1),
      scopes: z.array(z.enum(["read", "propose", "write"])).default(["read", "propose"]),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "name is required" });

  const agent = {
    id: newId(),
    name: parsed.data.name,
    token: `wam_${randomBytes(24).toString("hex")}`,
    ownerId: req.user!.id,
    workspaceId: req.params.workspaceId,
    scopes: parsed.data.scopes.join(","),
    lastSeenAt: null,
    revokedAt: null,
    createdAt: now(),
  };
  await db.insert(agents).values(agent);

  await appendEvent(
    req.params.workspaceId,
    "agent.attached",
    { agentName: agent.name, scopes: parsed.data.scopes },
    // Attributed to the human: a person attached this agent, the agent did not
    // announce itself.
    { userId: req.user!.id }
  );

  // The token is returned exactly once, at creation.
  res.json({
    agent: { id: agent.id, name: agent.name, ownerId: agent.ownerId, scopes: parsed.data.scopes },
    token: agent.token,
  });
});

workspacesRouter.delete("/:workspaceId/agents/:agentId", requireMember, async (req, res) => {
  const rows = await db.select().from(agents).where(eq(agents.id, req.params.agentId)).limit(1);
  const agent = rows[0];
  if (!agent || agent.workspaceId !== req.params.workspaceId) {
    return res.status(404).json({ error: "no such agent" });
  }
  if (agent.ownerId !== req.user!.id) {
    return res.status(403).json({ error: "only the agent's owner can revoke it" });
  }
  await db.update(agents).set({ revokedAt: now() }).where(eq(agents.id, agent.id));
  // A revoked agent is no longer trusted, so the code it shared goes too.
  await stopSharing(agent.workspaceId, { userId: agent.ownerId, agentId: agent.id });
  res.json({ ok: true });
});

/* ------------------------------- proposals -------------------------------- */

workspacesRouter.get("/:workspaceId/proposals", requireMember, async (req, res) => {
  res.json({ proposals: await shapedProposals(req.params.workspaceId) });
});

/** A workspace's proposals, newest first, with agent, owner and decider names resolved. */
async function shapedProposals(workspaceId: string) {
  const rows = await db
    .select()
    .from(proposals)
    .where(eq(proposals.workspaceId, workspaceId))
    .orderBy(desc(proposals.createdAt));

  const agentIds = [...new Set(rows.map((p) => p.agentId).filter(Boolean))] as string[];
  const deciderIds = [...new Set(rows.map((p) => p.decidedById).filter(Boolean))] as string[];

  // Named columns, so agent tokens are never loaded; this feeds the export too.
  const agentRows = agentIds.length
    ? await db
        .select({ id: agents.id, name: agents.name, ownerId: agents.ownerId })
        .from(agents)
        .where(inArray(agents.id, agentIds))
    : [];
  const ownerIds = [...new Set(agentRows.map((a) => a.ownerId))];
  const peopleIds = [...new Set([...deciderIds, ...ownerIds])];
  const peopleRows = peopleIds.length
    ? await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, peopleIds))
    : [];

  const agentById = new Map(agentRows.map((a) => [a.id, a]));
  const personById = new Map(peopleRows.map((u) => [u.id, u]));

  return rows.map((p) => {
    const agent = p.agentId ? agentById.get(p.agentId) : undefined;
    return {
      id: p.id,
      title: p.title,
      rationale: p.rationale,
      action: JSON.parse(p.action),
      status: p.status,
      createdAt: p.createdAt,
      decidedAt: p.decidedAt,
      decidedBy: p.decidedById ? (personById.get(p.decidedById) ?? { id: p.decidedById, name: DELETED_USER }) : null,
      agent: agent
        ? {
            id: agent.id,
            name: agent.name,
            owner: personById.get(agent.ownerId) ?? { id: agent.ownerId, name: "unknown" },
          }
        : p.agentId
          ? { id: p.agentId, name: DELETED_AGENT, owner: { id: "", name: DELETED_USER } }
          : null,
    };
  });
}

async function decide(
  proposalId: string,
  workspaceId: string,
  decider: { id: string; name: string },
  decision: "approved" | "rejected"
): Promise<{ ok: true } | { error: string; code: number }> {
  const rows = await db.select().from(proposals).where(eq(proposals.id, proposalId)).limit(1);
  const proposal = rows[0];
  if (!proposal || proposal.workspaceId !== workspaceId) return { error: "no such proposal", code: 404 };
  if (proposal.status !== "pending") return { error: `already ${proposal.status}`, code: 409 };

  await db
    .update(proposals)
    .set({ status: decision, decidedById: decider.id, decidedAt: now() })
    .where(eq(proposals.id, proposalId));

  if (decision === "approved") {
    const action = JSON.parse(proposal.action) as DocAction;
    await applyAction(workspaceId, action);
    await appendEvent(
      workspaceId,
      "proposal.approved",
      { proposalId, title: proposal.title, decidedBy: decider.name },
      { userId: decider.id, agentId: proposal.agentId }
    );
    await appendEvent(
      workspaceId,
      "doc.updated",
      { docKey: action.docKey || "notes", via: "proposal", proposalId },
      { userId: decider.id, agentId: proposal.agentId }
    );
  } else {
    await appendEvent(
      workspaceId,
      "proposal.rejected",
      { proposalId, title: proposal.title, decidedBy: decider.name },
      { userId: decider.id, agentId: proposal.agentId }
    );
  }

  publish({ type: "proposals", workspaceId });
  return { ok: true as const };
}

workspacesRouter.post("/:workspaceId/proposals/:id/approve", requireMember, async (req, res) => {
  const result = await decide(req.params.id, req.params.workspaceId, req.user!, "approved");
  if ("error" in result) return res.status(result.code).json({ error: result.error });
  res.json({ ok: true, doc: await readDoc(req.params.workspaceId, "notes") });
});

workspacesRouter.post("/:workspaceId/proposals/:id/reject", requireMember, async (req, res) => {
  const result = await decide(req.params.id, req.params.workspaceId, req.user!, "rejected");
  if ("error" in result) return res.status(result.code).json({ error: result.error });
  res.json({ ok: true });
});
