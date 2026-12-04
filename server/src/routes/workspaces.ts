import { Router } from "express";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  db,
  id as newId,
  now,
  agents,
  docs,
  events,
  invites,
  memberships,
  proposals,
  users,
  workspaces,
} from "../db/index.js";
import {
  guarded,
  hashAgentToken,
  isMember,
  issueAgentToken,
  issueInviteToken,
  requireEditor,
  requireMember,
  requireOwner,
  requireUser,
} from "../lib/auth.js";
import { STATE_AFTER, isUnacknowledged, lastAction } from "../lib/control.js";
import { deleteWorkspace } from "../lib/deletion.js";
import { changesSummary, forgetMember, stopSharing } from "../lib/code-changes.js";
import { normalizeRepoUrl } from "../lib/code-sessions.js";
import { changesRouter } from "./changes.js";
import { coordinatorRouter } from "./coordinator.js";
import { removeCoordinatorSetBy } from "../lib/coordinators.js";
import { allEvents, appendEvent, DELETED_AGENT, DELETED_USER, listEvents } from "../lib/events.js";
import { publish } from "../lib/bus.js";
import { mentionsIn } from "../lib/mentions.js";
import { findSecrets } from "../lib/secrets.js";
import { decide } from "../lib/proposals.js";
import { applyAction, fitsInDoc, readDoc, type DocAction } from "../lib/ydocs.js";
import { MAX_MESSAGE } from "../lib/limits.js";

export const workspacesRouter = Router();
workspacesRouter.use(requireUser);

// Shared code changes (routes/changes.ts), for members of the workspace.
workspacesRouter.use("/:workspaceId/changes", requireMember, changesRouter);
workspacesRouter.use("/:workspaceId/coordinator", requireMember, coordinatorRouter);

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

/**
 * Accepts an invite link. The token comes in the body, not the URL, so it stays
 * out of the API's access logs. Every way an invite can be unusable gives the
 * same answer, so a guess learns nothing about which tokens have existed.
 */
workspacesRouter.post("/join", guarded(async (req, res) => {
  const parsed = z.object({ token: z.string().min(1) }).safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "an invite is required" });

  const rows = await db
    .select({
      workspaceId: invites.workspaceId,
      role: invites.role,
      expiresAt: invites.expiresAt,
      revokedAt: invites.revokedAt,
    })
    .from(invites)
    .where(eq(invites.tokenHash, hashAgentToken(parsed.data.token)))
    .limit(1);
  const invite = rows[0];
  if (!invite || invite.revokedAt || Date.parse(invite.expiresAt) <= Date.now()) {
    return void res.status(403).json({ error: "that invite link is invalid or has expired" });
  }

  const { workspaceId, role } = invite;
  // The unique index settles a double submit: only the row actually added logs.
  const added = await db
    .insert(memberships)
    .values({ id: newId(), userId: req.user!.id, workspaceId, role, createdAt: now() })
    .onConflictDoNothing()
    .returning({ id: memberships.id });
  if (added.length) {
    await appendEvent(workspaceId, "member.joined", { name: req.user!.name, role }, { userId: req.user!.id });
  }
  res.json({ ok: true, workspaceId });
}));

/** Joining by workspace id is gone: it let anyone who saw an id walk in. */
workspacesRouter.post("/:workspaceId/join", (_req, res) => {
  res.status(403).json({ error: "joining a workspace needs an invite link" });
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
      codeHue: memberships.codeHue,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, workspaceId))
    // Join order, ties broken by id: the web app colors each person who hasn't picked a color by their place in it.
    .orderBy(asc(memberships.createdAt), asc(users.id));

  const agentRows = await db
    .select({
      id: agents.id,
      name: agents.name,
      ownerId: agents.ownerId,
      scopes: agents.scopes,
      trust: agents.trust,
      control: agents.control,
      controlNote: agents.controlNote,
      controlSeq: agents.controlSeq,
      controlAckSeq: agents.controlAckSeq,
      tokenPrefix: agents.tokenPrefix,
      lastSeenAt: agents.lastSeenAt,
    })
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
        trust: a.trust,
        control: {
          state: a.control,
          action: lastAction(a),
          instruction: a.controlNote,
          // Whether the agent has made a call since, and so been told.
          acknowledged: !isUnacknowledged(a),
        },
        tokenPrefix: a.tokenPrefix,
        lastSeenAt: a.lastSeenAt,
      })),
    },
    doc: await readDoc(workspaceId, "notes"),
  });
});

workspacesRouter.patch("/:workspaceId", requireEditor, async (req, res) => {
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
workspacesRouter.post("/:workspaceId/doc", requireEditor, async (req, res) => {
  const parsed = humanActionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "kind and content are required" });

  const { workspaceId } = req.params;
  if (!(await fitsInDoc(workspaceId, parsed.data as DocAction))) {
    return res.status(413).json({ error: "the document would be too large" });
  }
  const text = await applyAction(workspaceId, parsed.data as DocAction, `user:${req.user!.id}`);
  await appendEvent(
    workspaceId,
    "doc.updated",
    // The action rides along so session replay can rebuild the doc from the log.
    { docKey: parsed.data.docKey, via: "human", action: parsed.data },
    { userId: req.user!.id }
  );
  res.json({ ok: true, text });
});

/* ---------------------------------- log ----------------------------------- */

workspacesRouter.get("/:workspaceId/events", requireMember, async (req, res) => {
  res.json({ events: await listEvents(req.params.workspaceId, Number(req.query.since ?? -1)) });
});

workspacesRouter.post("/:workspaceId/messages", requireEditor, async (req, res) => {
  const parsed = z
    .object({ text: z.string().min(1).max(MAX_MESSAGE), toAgentId: z.string().optional() })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: `text is required, up to ${MAX_MESSAGE} characters` });

  const { workspaceId } = req.params;
  const payload: Record<string, unknown> = { text: parsed.data.text };
  const mentions = await mentionsIn(workspaceId, parsed.data.text);
  if (mentions.length) payload.mentions = mentions;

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
        codeHue: memberships.codeHue,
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

/**
 * A recorded session from the replay view: the log from the start up to
 * `until`, optionally only one actor's events. Members can read all of it
 * already; like the full export, taking a copy is logged.
 */
workspacesRouter.get("/:workspaceId/session-export", requireMember, guarded(async (req, res) => {
  const parsed = z
    .object({
      until: z.coerce.number().int().min(0).optional(),
      actor: z.string().regex(/^(user|agent|system):[\w-]+$/, "actor is kind:id").optional(),
    })
    .safeParse(req.query);
  if (!parsed.success) return void res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join("; ") });

  const { workspaceId } = req.params;
  const rows = await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1);
  if (!rows[0]) return void res.status(404).json({ error: "no such workspace" });

  const { until, actor } = parsed.data;
  const log = (await allEvents(workspaceId)).filter(
    (e) => (until === undefined || e.seq <= until) && (!actor || `${e.actor.kind}:${e.actor.id}` === actor)
  );
  const exportedAt = now();
  await appendEvent(
    workspaceId,
    "workspace.exported",
    { scope: "session", ...(until !== undefined ? { until } : {}), ...(actor ? { actor } : {}) },
    { userId: req.user!.id }
  );
  res.json({
    format: "nsemble.session",
    version: 1,
    exportedAt,
    exportedBy: { id: req.user!.id, name: req.user!.name },
    workspace: { id: workspaceId, name: rows[0].name },
    filter: { until: until ?? null, actor: actor ?? null },
    events: log,
  });
}));

/* --------------------------------- invites -------------------------------- */

/** What an API response may show of an invite. Named, so the hash can't ride along. */
const inviteColumns = {
  id: invites.id,
  role: invites.role,
  tokenPrefix: invites.tokenPrefix,
  expiresAt: invites.expiresAt,
  createdAt: invites.createdAt,
};

workspacesRouter.post("/:workspaceId/invites", requireOwner, guarded(async (req, res) => {
  const parsed = z
    .object({
      role: z.enum(["member", "viewer"]).default("member"),
      expiresInHours: z.number().int().min(1).max(24 * 30).default(24 * 7),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) return void res.status(400).json({ error: "role or expiry is invalid" });

  const { token, ...stored } = issueInviteToken();
  const invite = {
    id: newId(),
    workspaceId: req.params.workspaceId,
    ...stored,
    role: parsed.data.role,
    createdById: req.user!.id,
    expiresAt: new Date(Date.now() + parsed.data.expiresInHours * 3_600_000).toISOString(),
    revokedAt: null,
    createdAt: now(),
  };
  const [created] = await db.insert(invites).values(invite).returning(inviteColumns);
  // The token is returned exactly once. Only its hash is kept.
  res.json({ invite: created, token });
}));

/** Invites that still work, newest first. */
workspacesRouter.get("/:workspaceId/invites", requireOwner, guarded(async (req, res) => {
  const rows = await db
    .select(inviteColumns)
    .from(invites)
    .where(and(eq(invites.workspaceId, req.params.workspaceId), isNull(invites.revokedAt)))
    .orderBy(desc(invites.createdAt));
  res.json({ invites: rows.filter((i) => Date.parse(i.expiresAt) > Date.now()) });
}));

workspacesRouter.delete("/:workspaceId/invites/:inviteId", requireOwner, guarded(async (req, res) => {
  const revoked = await db
    .update(invites)
    .set({ revokedAt: now() })
    .where(and(eq(invites.id, req.params.inviteId), eq(invites.workspaceId, req.params.workspaceId)))
    .returning({ id: invites.id });
  if (!revoked.length) return void res.status(404).json({ error: "no such invite" });
  res.json({ ok: true });
}));

/* --------------------------------- members -------------------------------- */

/**
 * The color you pick for your shared code in this workspace (your agents get a
 * lighter shade of it), or null to go back to the one your join order gives.
 * Viewers can't share code, so they have no color to pick. It's a display
 * preference, not an action on the workspace, so it isn't logged.
 */
workspacesRouter.put("/:workspaceId/code-color", requireEditor, guarded(async (req, res) => {
  const parsed = z.object({ hue: z.number().int().min(0).max(359).nullable() }).safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "hue must be a whole number from 0 to 359, or null" });

  const { workspaceId } = req.params;
  const { hue } = parsed.data;
  try {
    await db
      .update(memberships)
      .set({ codeHue: hue })
      .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, req.user!.id)));
  } catch (err) {
    // memberships_workspace_hue: someone else here picked it first.
    if (isUniqueViolation(err)) return void res.status(409).json({ error: "someone in this workspace already uses that color" });
    throw err;
  }
  publish({ type: "members", workspaceId });
  res.json({ ok: true });
}));

/** Postgres's unique_violation, whether or not the query builder wrapped the driver's error. */
function isUniqueViolation(err: unknown): boolean {
  const code = (e: unknown) => (e && typeof e === "object" && "code" in e ? (e as { code: unknown }).code : undefined);
  return code(err) === "23505" || code((err as { cause?: unknown })?.cause) === "23505";
}

/** A member of this workspace, with what managing them needs. */
async function manageableMember(workspaceId: string, userId: string) {
  const rows = await db
    .select({ id: memberships.id, role: memberships.role, name: users.name })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.userId, userId)))
    .limit(1);
  return rows[0] ?? null;
}

/** Revokes a person's agents in one workspace, returning their ids. */
async function revokeAgentsOf(userId: string, workspaceId: string) {
  const revoked = await db
    .update(agents)
    .set({ revokedAt: now() })
    .where(and(eq(agents.ownerId, userId), eq(agents.workspaceId, workspaceId), isNull(agents.revokedAt)))
    .returning({ id: agents.id });
  return revoked.map((a) => a.id);
}

workspacesRouter.patch("/:workspaceId/members/:userId", requireOwner, guarded(async (req, res) => {
  const parsed = z.object({ role: z.enum(["member", "viewer"]) }).safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "role must be member or viewer" });

  const { workspaceId, userId } = req.params;
  const { role } = parsed.data;
  const member = await manageableMember(workspaceId, userId);
  if (!member) return void res.status(404).json({ error: "no such member" });
  if (member.role === "owner") return void res.status(403).json({ error: "the owner's role can't be changed" });
  if (member.role === role) return void res.json({ ok: true });

  await db.update(memberships).set({ role }).where(eq(memberships.id, member.id));
  // An agent acts with its owner's standing, so a viewer's agents would let
  // them keep changing the workspace.
  const agentIds = role === "viewer" ? await revokeAgentsOf(userId, workspaceId) : [];
  // A viewer's agents stop, and so does a master agent running on their key.
  if (role === "viewer") await removeCoordinatorSetBy(workspaceId, userId);
  if (agentIds.length) publish({ type: "access.revoked", workspaceId, userId: "", agentIds });
  publish({ type: "role.changed", workspaceId, userId });
  await appendEvent(workspaceId, "member.role_changed", { userId, name: member.name, role }, { userId: req.user!.id });
  res.json({ ok: true });
}));

workspacesRouter.delete("/:workspaceId/members/:userId", requireOwner, guarded(async (req, res) => {
  const { workspaceId, userId } = req.params;
  const member = await manageableMember(workspaceId, userId);
  if (!member) return void res.status(404).json({ error: "no such member" });
  if (member.role === "owner") return void res.status(403).json({ error: "the owner can't be removed" });

  await db.delete(memberships).where(eq(memberships.id, member.id));
  const agentIds = await revokeAgentsOf(userId, workspaceId);
  // The master agent ran on their key, which leaves with them.
  await removeCoordinatorSetBy(workspaceId, userId);
  await forgetMember(workspaceId, userId);
  publish({ type: "access.revoked", workspaceId, userId, agentIds });
  await appendEvent(workspaceId, "member.removed", { userId, name: member.name }, { userId: req.user!.id });
  res.json({ ok: true });
}));

/* --------------------------------- agents --------------------------------- */

workspacesRouter.post("/:workspaceId/agents", requireEditor, async (req, res) => {
  const parsed = z
    .object({
      name: z.string().min(1),
      scopes: z.array(z.enum(["read", "propose", "write"])).default(["read", "propose"]),
    })
    .safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "name is required" });

  const { token, ...stored } = issueAgentToken();
  const agent = {
    id: newId(),
    name: parsed.data.name,
    ...stored,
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

  // The token is returned exactly once, at creation. Only its hash is kept.
  res.json({
    agent: {
      id: agent.id,
      name: agent.name,
      ownerId: agent.ownerId,
      scopes: parsed.data.scopes,
      tokenPrefix: agent.tokenPrefix,
    },
    token,
  });
});

/**
 * How much of an agent's work needs a person. Its owner decides, as they do
 * when granting the write scope, which goes further than this; the workspace
 * owner can too, so one member's agent can be reined in.
 */
workspacesRouter.patch("/:workspaceId/agents/:agentId", requireEditor, guarded(async (req, res) => {
  const parsed = z.object({ trust: z.enum(["gated", "auto-append"]) }).safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "trust must be gated or auto-append" });

  const { workspaceId, agentId } = req.params;
  const rows = await db
    .select({ name: agents.name, ownerId: agents.ownerId, workspaceId: agents.workspaceId, revokedAt: agents.revokedAt })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);
  const agent = rows[0];
  if (!agent || agent.workspaceId !== workspaceId || agent.revokedAt) {
    return void res.status(404).json({ error: "no such agent" });
  }
  const me = await isMember(req.user!.id, workspaceId);
  if (agent.ownerId !== req.user!.id && me?.role !== "owner") {
    return void res.status(403).json({ error: "only the agent's owner or the workspace owner can change this" });
  }
  await db.update(agents).set({ trust: parsed.data.trust }).where(eq(agents.id, agentId));
  await appendEvent(
    workspaceId,
    "agent.trust_changed",
    { agentId, agentName: agent.name, trust: parsed.data.trust },
    { userId: req.user!.id }
  );
  res.json({ ok: true });
}));

/**
 * Interrupts or redirects a running agent (lib/control.ts). Stopping is always
 * safe, so any member who can edit may pause or cancel any agent. Starting it
 * again is its owner's call, or the workspace owner's. A redirect is an
 * instruction, and an agent takes instructions only from the person who runs
 * it, so only its owner may redirect it.
 */
workspacesRouter.post("/:workspaceId/agents/:agentId/control", requireEditor, guarded(async (req, res) => {
  const parsed = z
    .object({
      action: z.enum(["pause", "resume", "cancel", "redirect"]),
      instruction: z.string().trim().max(MAX_MESSAGE).optional(),
    })
    .refine((v) => v.action !== "redirect" || Boolean(v.instruction), "a redirect needs an instruction")
    .safeParse(req.body);
  if (!parsed.success) {
    return void res.status(400).json({ error: parsed.error.issues.map((i) => i.message).join("; ") });
  }
  const { action } = parsed.data;
  const instruction = action === "redirect" ? parsed.data.instruction! : null;

  const { workspaceId, agentId } = req.params;
  const rows = await db
    .select({
      name: agents.name,
      ownerId: agents.ownerId,
      workspaceId: agents.workspaceId,
      revokedAt: agents.revokedAt,
      control: agents.control,
    })
    .from(agents)
    .where(eq(agents.id, agentId))
    .limit(1);
  const agent = rows[0];
  if (!agent || agent.workspaceId !== workspaceId || agent.revokedAt) {
    return void res.status(404).json({ error: "no such agent" });
  }
  const isAgentOwner = agent.ownerId === req.user!.id;
  if (action === "redirect" && !isAgentOwner) {
    return void res.status(403).json({ error: "only the agent's owner can give it a new task" });
  }
  if (action === "resume" && !isAgentOwner && (await isMember(req.user!.id, workspaceId))?.role !== "owner") {
    return void res.status(403).json({ error: "only the agent's owner or the workspace owner can resume it" });
  }
  const state = STATE_AFTER[action];
  // Nothing to tell it: resuming a running agent, or pausing a paused one.
  if (action !== "redirect" && state === agent.control) return void res.json({ ok: true, unchanged: true });

  const event = await appendEvent(
    workspaceId,
    "agent.controlled",
    { agentId, agentName: agent.name, action, ...(instruction ? { instruction } : {}) },
    { userId: req.user!.id }
  );
  // The directive is the event: its seq is what the agent acknowledges.
  await db
    .update(agents)
    .set({ control: state, controlNote: instruction, controlSeq: event.seq })
    .where(eq(agents.id, agentId));
  publish({ type: "agents", workspaceId });
  res.json({ ok: true, state, seq: event.seq });
}));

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
  publish({ type: "access.revoked", workspaceId: agent.workspaceId, userId: "", agentIds: [agent.id] });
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
    const action = JSON.parse(p.action) as DocAction;
    return {
      id: p.id,
      title: p.title,
      rationale: p.rationale,
      action,
      status: p.status,
      // Worked out on read, so a pattern added later covers what's already waiting.
      secrets: p.status === "pending" ? findSecrets(`${p.title}\n${p.rationale}\n${action.content}`) : [],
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

/**
 * Decides several proposals in one action, oldest first, the order they would
 * be read in. Each stands alone: one that's already decided or won't fit
 * doesn't stop the rest, and comes back with its error.
 */
workspacesRouter.post("/:workspaceId/proposals/decide", requireEditor, guarded(async (req, res) => {
  const parsed = z
    .object({ ids: z.array(z.string()).min(1).max(100), decision: z.enum(["approve", "reject"]) })
    .safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "ids and decision are required" });

  const { workspaceId } = req.params;
  const rows = await db
    .select({ id: proposals.id })
    .from(proposals)
    .where(and(eq(proposals.workspaceId, workspaceId), inArray(proposals.id, parsed.data.ids)))
    .orderBy(proposals.createdAt);
  const known = new Set(rows.map((r) => r.id));
  const missing = parsed.data.ids.filter((id) => !known.has(id));

  const decision = parsed.data.decision === "approve" ? "approved" : "rejected";
  const results: { id: string; ok: boolean; error?: string }[] = [];
  for (const { id } of rows) {
    const result = await decide(id, workspaceId, req.user!, decision);
    results.push("error" in result ? { id, ok: false, error: result.error } : { id, ok: true });
  }
  for (const id of missing) results.push({ id, ok: false, error: "no such proposal" });
  res.json({ results });
}));

workspacesRouter.post("/:workspaceId/proposals/:id/approve", requireEditor, guarded(async (req, res) => {
  const result = await decide(req.params.id, req.params.workspaceId, req.user!, "approved");
  if ("error" in result) return void res.status(result.code).json({ error: result.error });
  res.json({ ok: true, doc: await readDoc(req.params.workspaceId, "notes") });
}));

workspacesRouter.post("/:workspaceId/proposals/:id/reject", requireEditor, guarded(async (req, res) => {
  const result = await decide(req.params.id, req.params.workspaceId, req.user!, "rejected");
  if ("error" in result) return void res.status(result.code).json({ error: result.error });
  res.json({ ok: true });
}));
