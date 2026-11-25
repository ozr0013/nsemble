import { Router, type NextFunction, type Request, type Response } from "express";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db, agents } from "../db/index.js";
import { getChange, listChanges, markSeen, recordShare, stopSharing } from "../lib/code-changes.js";

/**
 * Shared code changes, for members (the human API). Mounted under
 * /api/workspaces/:workspaceId/changes behind requireUser + requireMember.
 * Agents share through /api/agent/changes (routes/agent.ts) with the same
 * body. What a share contains and why it's shaped this way: lib/code-changes.ts.
 */
export const changesRouter = Router({ mergeParams: true });

const fileSchema = z.object({
  path: z.string().min(1).max(1000),
  added: z.number().int().min(0),
  removed: z.number().int().min(0),
  hash: z.string().min(1).max(128),
  tooLarge: z.boolean().optional(),
  full: z.boolean().optional(),
});

/** One share, from any of the four sharing paths (bridge, desktop, command, hook). */
export const shareSchema = z.object({
  cloneId: z.string().min(8).max(64),
  via: z.enum(["mcp", "desktop", "cli", "hook"]),
  repoUrl: z.string().min(1).max(500),
  branch: z.string().max(255).default(""),
  baseCommit: z.string().max(64).default(""),
  headCommit: z.string().max(64).default(""),
  diffHash: z.string().min(1).max(128),
  files: z.array(fileSchema).max(2000),
  patch: z.string(),
  truncated: z.boolean().default(false),
});

/** Express 4 doesn't catch rejected promises; this passes them to the error handler. */
export const wrap =
  (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) =>
    fn(req, res).catch(next);

const workspaceOf = (req: Request) => (req.params as { workspaceId: string }).workspaceId;

changesRouter.post(
  "/",
  wrap(async (req, res) => {
    const parsed = shareSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const out = await recordShare(workspaceOf(req), { userId: req.user!.id, agentId: null }, parsed.data);
    res.status(out.status).json(out.body);
  })
);

changesRouter.get(
  "/",
  wrap(async (req, res) => {
    res.json({ changes: await listChanges(workspaceOf(req), req.user!.id) });
  })
);

changesRouter.get(
  "/:snapshotId",
  wrap(async (req, res) => {
    const change = await getChange(workspaceOf(req), req.params.snapshotId, req.user!.id);
    if (!change) return res.status(404).json({ error: "those changes are no longer shared" });
    res.json({ change });
  })
);

changesRouter.post(
  "/:snapshotId/seen",
  wrap(async (req, res) => {
    if (!(await markSeen(workspaceOf(req), req.params.snapshotId, req.user!.id))) {
      return res.status(404).json({ error: "those changes are no longer shared" });
    }
    res.json({ ok: true });
  })
);

/**
 * Stop sharing: deletes your shared changes now, from one clone (?clone=) or
 * all of them. With ?agent=<id>, deletes what one of your own agents shared,
 * so you stay in control of it even when its bridge isn't running.
 */
changesRouter.delete(
  "/",
  wrap(async (req, res) => {
    const clone = typeof req.query.clone === "string" ? req.query.clone : undefined;
    const agentId = typeof req.query.agent === "string" ? req.query.agent : null;
    if (agentId) {
      const [agent] = await db
        .select({ ownerId: agents.ownerId })
        .from(agents)
        .where(and(eq(agents.id, agentId), eq(agents.workspaceId, workspaceOf(req))))
        .limit(1);
      if (!agent) return res.status(404).json({ error: "no such agent" });
      if (agent.ownerId !== req.user!.id) return res.status(403).json({ error: "only the agent's owner can stop its sharing" });
    }
    const removed = await stopSharing(workspaceOf(req), { userId: req.user!.id, agentId }, clone);
    res.json({ ok: true, removed });
  })
);
