import { createHash, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";

import { guarded, requireEditor } from "../lib/auth.js";
import {
  availableProviders,
  cleanKey,
  cleanModel,
  cleanStatusMessage,
  COORDINATOR_PROVIDERS,
  PROVIDER_IDS,
  type CoordinatorProvider,
} from "../lib/coordinator-config.js";
import {
  configureCoordinator,
  coordinatorView,
  removeCoordinator,
  reportStatus,
  runnerAssignments,
} from "../lib/coordinators.js";

/**
 * A workspace's master agent, set up by its members. Mounted at
 * /api/workspaces/:workspaceId/coordinator behind requireUser + requireMember.
 *
 * Any member who can edit may add a key, replace it, or turn the master agent
 * off, the way any of them may pause an agent: it only ever proposes, so
 * adding it opens no new path to shared state. Viewers see whether it runs.
 * The key goes in and never comes back out.
 */
export const coordinatorRouter = Router({ mergeParams: true });

coordinatorRouter.get("/", guarded(async (req, res) => {
  res.json(await coordinatorView(req.params.workspaceId));
}));

coordinatorRouter.put("/", requireEditor, guarded(async (req, res) => {
  const parsed = z
    .object({
      provider: z.enum(PROVIDER_IDS as [CoordinatorProvider, ...CoordinatorProvider[]]),
      model: z.string().max(200).optional(),
      // Omitted: keep the saved key and change only the model.
      apiKey: z.string().max(2000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "choose a provider" });
  const { provider } = parsed.data;
  if (!availableProviders().includes(provider)) {
    return void res.status(400).json({ error: `${COORDINATOR_PROVIDERS[provider].label} isn't set up on this server` });
  }

  const model = cleanModel(provider, parsed.data.model);
  if ("error" in model) return void res.status(400).json({ error: model.error });

  let key: string | null | undefined;
  if (!COORDINATOR_PROVIDERS[provider].needsKey) key = null;
  else if (parsed.data.apiKey === undefined || parsed.data.apiKey.trim() === "") key = undefined;
  else {
    const cleaned = cleanKey(provider, parsed.data.apiKey);
    if ("error" in cleaned) return void res.status(400).json({ error: cleaned.error });
    key = cleaned.key;
  }

  const { workspaceId } = req.params;
  try {
    await configureCoordinator(workspaceId, req.user!.id, { provider, model: model.model, key });
  } catch (e) {
    return void res.status(400).json({ error: (e as Error).message });
  }
  res.json(await coordinatorView(workspaceId));
}));

coordinatorRouter.delete("/", requireEditor, guarded(async (req, res) => {
  const { workspaceId } = req.params;
  await removeCoordinator(workspaceId, req.user!.id);
  res.json(await coordinatorView(workspaceId));
}));

/* --------------------------------- runner --------------------------------- */

/**
 * The coordinator runner's own endpoint: the master agents to run, keys
 * included. Authenticated by WAM_RUNNER_SECRET, which the server makes up at
 * boot and passes to the runner it starts (lib/runner-process.ts), or which an
 * operator sets on both sides to run the runner on another machine. With no
 * secret set the endpoint does not exist.
 */
export const runnerRouter = Router();

const digest = (s: string) => createHash("sha256").update(s).digest();

function requireRunner(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.WAM_RUNNER_SECRET;
  if (!secret) return void res.status(404).json({ error: "not found" });
  const header = req.headers.authorization ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  // Compare digests so the comparison takes the same time whatever the length.
  if (!given || !timingSafeEqual(digest(given), digest(secret))) {
    return void res.status(401).json({ error: "bad runner secret" });
  }
  // Never cache a response that carries keys.
  res.setHeader("cache-control", "no-store");
  next();
}

runnerRouter.use(requireRunner);

runnerRouter.get("/coordinators", guarded(async (_req, res) => {
  res.json({ coordinators: await runnerAssignments() });
}));

runnerRouter.post("/coordinators/:workspaceId/status", guarded(async (req, res) => {
  const parsed = z
    .object({
      version: z.string().min(1),
      status: z.enum(["starting", "running", "paused", "error"]),
      message: z.string().max(4000).default(""),
    })
    .safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "bad status" });
  const { version, status, message } = parsed.data;
  const current = await reportStatus(req.params.workspaceId, version, status, cleanStatusMessage(message));
  res.json({ ok: true, current });
}));
