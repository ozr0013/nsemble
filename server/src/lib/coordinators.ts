import { and, eq, isNull } from "drizzle-orm";

import { db, id as newId, now, agents, coordinators, users } from "../db/index.js";
import { issueAgentToken } from "./auth.js";
import { publish } from "./bus.js";
import { appendEvent } from "./events.js";
import { open, seal, keyHint } from "./vault.js";
import {
  availableProviders,
  COORDINATOR_PROVIDERS,
  type CoordinatorProvider,
} from "./coordinator-config.js";

/**
 * A workspace's master agent (the coordinator), set up from the workspace
 * itself: a member picks a model and pastes an API key, and the coordinator
 * runner (coordinator/src/runner.ts) starts it. The server stores the key
 * sealed and only ever hands it to the runner. It never calls the model.
 *
 * The coordinator joins as an ordinary agent named "Coordinator" with read +
 * propose, created here, so it sits behind the approval gate like any other.
 */

export const COORDINATOR_NAME = "Coordinator";

/** Where a sealed value belongs. A sealed key copied to another workspace's row won't open. */
const keyContext = (workspaceId: string) => `coordinator-key:${workspaceId}`;
const tokenContext = (workspaceId: string) => `coordinator-token:${workspaceId}`;

export type CoordinatorStatus = "starting" | "running" | "paused" | "error";

/** What a member's browser sees. Never the key. */
export type CoordinatorView = {
  configured: boolean;
  providers: { id: CoordinatorProvider; label: string; defaultModel: string; needsKey: boolean }[];
  provider?: CoordinatorProvider;
  providerLabel?: string;
  model?: string;
  keyHint?: string;
  agentId?: string;
  setBy?: { id: string; name: string };
  status?: CoordinatorStatus;
  statusMessage?: string;
  statusAt?: string | null;
  updatedAt?: string;
};

const providerList = () =>
  availableProviders().map((id) => {
    const { label, defaultModel, needsKey } = COORDINATOR_PROVIDERS[id];
    return { id, label, defaultModel, needsKey };
  });

/**
 * The workspace's coordinator row, if its agent is still live. A Coordinator
 * agent revoked some other way (its owner revoked it, or left) takes the key
 * with it, so nothing keeps spending on it.
 */
async function liveRow(workspaceId: string) {
  const [row] = await db.select().from(coordinators).where(eq(coordinators.workspaceId, workspaceId)).limit(1);
  if (!row) return null;
  const [agent] = await db
    .select({ id: agents.id })
    .from(agents)
    .where(and(eq(agents.id, row.agentId), isNull(agents.revokedAt)))
    .limit(1);
  if (!agent) {
    await db.delete(coordinators).where(eq(coordinators.workspaceId, workspaceId));
    return null;
  }
  return row;
}

export async function coordinatorView(workspaceId: string): Promise<CoordinatorView> {
  const row = await liveRow(workspaceId);
  if (!row) return { configured: false, providers: providerList() };
  const [setter] = await db.select({ id: users.id, name: users.name }).from(users).where(eq(users.id, row.setById)).limit(1);
  const provider = row.provider as CoordinatorProvider;
  return {
    configured: true,
    providers: providerList(),
    provider,
    providerLabel: COORDINATOR_PROVIDERS[provider]?.label ?? provider,
    model: row.model,
    keyHint: row.keyHint,
    agentId: row.agentId,
    setBy: setter ?? { id: row.setById, name: "Deleted user" },
    status: row.status as CoordinatorStatus,
    statusMessage: row.statusMessage,
    statusAt: row.statusAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Adds or replaces the workspace's master agent. The first time, this attaches
 * a Coordinator agent (read + propose) owned by the member who added the key.
 * Replacing the key keeps the same agent, so its notes and place in the log
 * carry over, and it now runs on the new member's key and answers to them.
 * `key` is null for a provider that needs none (Ollama on the server's GPU).
 */
export async function configureCoordinator(
  workspaceId: string,
  userId: string,
  cfg: { provider: CoordinatorProvider; model: string; key: string | null | undefined }
) {
  const existing = await liveRow(workspaceId);
  // No key given: keep the saved one (changing only the model). The key stays
  // its adder's, and so does the agent.
  const keep = cfg.key === undefined && existing?.provider === cfg.provider;
  if (cfg.key === undefined && !keep && COORDINATOR_PROVIDERS[cfg.provider].needsKey) {
    throw new Error(`paste a ${COORDINATOR_PROVIDERS[cfg.provider].label} API key`);
  }
  const stamp = now();
  const keySealed = keep ? existing!.keySealed : cfg.key ? seal(cfg.key, keyContext(workspaceId)) : null;
  const hint = keep ? existing!.keyHint : cfg.key ? keyHint(cfg.key) : "";
  const setById = keep ? existing!.setById : userId;

  if (existing) {
    await db.update(agents).set({ ownerId: setById }).where(eq(agents.id, existing.agentId));
    await db
      .update(coordinators)
      .set({
        provider: cfg.provider,
        model: cfg.model,
        keySealed,
        keyHint: hint,
        setById,
        status: "starting",
        statusMessage: "",
        statusAt: stamp,
        updatedAt: stamp,
      })
      .where(eq(coordinators.workspaceId, workspaceId));
  } else {
    const { token, ...stored } = issueAgentToken();
    const agentId = newId();
    await db.insert(agents).values({
      id: agentId,
      name: COORDINATOR_NAME,
      ...stored,
      ownerId: userId,
      workspaceId,
      scopes: "read,propose",
      lastSeenAt: null,
      revokedAt: null,
      createdAt: stamp,
    });
    await appendEvent(workspaceId, "agent.attached", { agentName: COORDINATOR_NAME, scopes: ["read", "propose"] }, { userId });
    await db
      .insert(coordinators)
      .values({
        workspaceId,
        provider: cfg.provider,
        model: cfg.model,
        keySealed,
        keyHint: hint,
        agentId,
        agentTokenSealed: seal(token, tokenContext(workspaceId)),
        setById: userId,
        status: "starting",
        statusMessage: "",
        statusAt: stamp,
        createdAt: stamp,
        updatedAt: stamp,
      })
      // Two members saving at once: the later one wins and the earlier agent is revoked below.
      .onConflictDoNothing();
    const [winner] = await db.select({ agentId: coordinators.agentId }).from(coordinators).where(eq(coordinators.workspaceId, workspaceId));
    if (winner?.agentId !== agentId) {
      await db.update(agents).set({ revokedAt: now() }).where(eq(agents.id, agentId));
      return configureCoordinator(workspaceId, userId, cfg);
    }
  }

  await appendEvent(
    workspaceId,
    "coordinator.configured",
    {
      provider: cfg.provider,
      providerLabel: COORDINATOR_PROVIDERS[cfg.provider].label,
      model: cfg.model,
      replaced: Boolean(existing),
      newKey: !keep && Boolean(cfg.key),
    },
    { userId }
  );
  publish({ type: "agents", workspaceId });
}

/**
 * Turns the master agent off: deletes the key and revokes the Coordinator
 * agent, which stops the runner's loop on its next call. `userId` is who did
 * it, or null when it is a side effect (the person who added the key left).
 */
export async function removeCoordinator(workspaceId: string, userId: string | null) {
  const [row] = await db
    .delete(coordinators)
    .where(eq(coordinators.workspaceId, workspaceId))
    .returning({ agentId: coordinators.agentId });
  if (!row) return false;
  await db.update(agents).set({ revokedAt: now() }).where(and(eq(agents.id, row.agentId), isNull(agents.revokedAt)));
  publish({ type: "access.revoked", workspaceId, userId: "", agentIds: [row.agentId] });
  if (userId) await appendEvent(workspaceId, "coordinator.removed", {}, { userId });
  publish({ type: "agents", workspaceId });
  return true;
}

/** Removes the master agent a member set up, when they leave or lose edit rights: it ran on their key. */
export async function removeCoordinatorSetBy(workspaceId: string, userId: string) {
  const [row] = await db
    .select({ setById: coordinators.setById })
    .from(coordinators)
    .where(eq(coordinators.workspaceId, workspaceId))
    .limit(1);
  if (row?.setById === userId) await removeCoordinator(workspaceId, null);
}

/* --------------------------------- runner --------------------------------- */

/** One master agent for the runner to keep running. `version` changes whenever its settings do. */
export type RunnerAssignment = {
  workspaceId: string;
  agentId: string;
  agentToken: string;
  provider: CoordinatorProvider;
  model: string;
  apiKey: string | null;
  version: string;
};

/** Every master agent that should be running, with its secrets opened. Only the runner gets this. */
export async function runnerAssignments(): Promise<RunnerAssignment[]> {
  const rows = await db
    .select({ row: coordinators })
    .from(coordinators)
    .innerJoin(agents, and(eq(agents.id, coordinators.agentId), isNull(agents.revokedAt)));
  const out: RunnerAssignment[] = [];
  for (const { row } of rows) {
    const agentToken = open(row.agentTokenSealed, tokenContext(row.workspaceId));
    const apiKey = row.keySealed ? open(row.keySealed, keyContext(row.workspaceId)) : null;
    if (!agentToken || (row.keySealed && !apiKey)) {
      // The server's secret changed since this was saved.
      if (row.status !== "error") {
        await reportStatus(row.workspaceId, row.updatedAt, "error", "The saved key can't be read on this server any more. Add it again.");
      }
      continue;
    }
    if (row.provider === "ollama" && !availableProviders().includes("ollama")) continue;
    out.push({
      workspaceId: row.workspaceId,
      agentId: row.agentId,
      agentToken,
      provider: row.provider as CoordinatorProvider,
      model: row.model,
      apiKey,
      version: row.updatedAt,
    });
  }
  return out;
}

/**
 * Records what the runner says about a master agent. Ignored if the settings
 * changed since (`version` is stale), so a loop that is shutting down can't
 * overwrite the status of the one replacing it.
 */
export async function reportStatus(workspaceId: string, version: string, status: CoordinatorStatus, message: string) {
  const updated = await db
    .update(coordinators)
    .set({ status, statusMessage: message, statusAt: now() })
    .where(and(eq(coordinators.workspaceId, workspaceId), eq(coordinators.updatedAt, version)))
    .returning({ workspaceId: coordinators.workspaceId });
  if (updated.length) publish({ type: "agents", workspaceId });
  return updated.length > 0;
}
