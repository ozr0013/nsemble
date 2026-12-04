import { z } from "zod";
import { publish } from "./bus.js";
import { findSecrets } from "./secrets.js";

const key = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.string().min(1).max(500).refine((value) =>
  !/[\\:\x00-\x1f\x7f]/.test(value) &&
  value.split("/").every((part) => part !== "" && part !== ".." && part !== "." && part !== ".git") &&
  findSecrets(value).length === 0,
);

const turnScope = { session: key, turn: key.optional(), currentTurn: z.literal(true).optional() };
const operation = { ...turnScope, id: key };
const paths = z.array(file).min(1).max(16);

export const liveEditSchema = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("started"), session: key, turn: key }),
  z.object({ phase: z.literal("heartbeat"), ...turnScope }),
  z.object({ phase: z.literal("editing"), ...operation, paths }),
  z.object({ phase: z.literal("approval"), ...operation, paths }),
  z.object({ phase: z.literal("finished"), ...operation, applied: z.boolean().optional(), paths: paths.optional() }),
  z.object({
    phase: z.literal("clear"),
    ...turnScope,
    outcome: z.enum(["finished", "interrupted", "failed"]).optional(),
  }),
]);

export type LiveEdit = {
  id: string;
  runId?: string;
  agent: { id: string; name: string };
  phase: "editing" | "approval";
  paths: string[];
};

type Step = { id: string; phase: LiveEdit["phase"] | "applied" | "unconfirmed"; paths: string[] };
export type LiveRun = {
  id: string;
  agent: LiveEdit["agent"];
  startedAt: number;
  endedAt?: number;
  status: "working" | "finished" | "interrupted" | "failed" | "stale" | "superseded";
  steps: Step[];
};

type Entry = { edit: LiveEdit; session: string; turn?: string; timeout: ReturnType<typeof setTimeout> };
type RunEntry = { run: LiveRun; session: string; turn: string; timeout?: ReturnType<typeof setTimeout> };
// File paths are transient, as with presence, and never enter the replay log.
const workspaces = new Map<string, Map<string, Entry>>();
const runsByWorkspace = new Map<string, Map<string, RunEntry>>();
const QUIET_AFTER = 10 * 60_000;
const SUMMARY_TTL = 15 * 60_000;
const runId = (agent: string, session: string, turn: string) => `${agent}:${session}:${turn}`;

export function liveFeedback(workspaceId: string) {
  return {
    type: "live.edits" as const,
    workspaceId,
    edits: Array.from(workspaces.get(workspaceId)?.values() ?? [], ({ edit }) => edit),
    runs: Array.from(runsByWorkspace.get(workspaceId)?.values() ?? [], ({ run }) => run),
  };
}

type Update = z.infer<typeof liveEditSchema>;
const activeStep = (step: Step) => step.phase === "editing" || step.phase === "approval";
const unresolved = (run: LiveRun) => run.status === "working" || run.status === "stale";

function updateRun(workspaceId: string, agent: LiveEdit["agent"], update: Update) {
  const entries = runsByWorkspace.get(workspaceId) ?? new Map<string, RunEntry>();
  function end(entry: RunEntry, status: Exclude<LiveRun["status"], "working" | "stale">) {
    clearTimeout(entry.timeout);
    entry.run.status = status;
    entry.run.endedAt = Date.now();
    for (const step of entry.run.steps) if (activeStep(step)) step.phase = "unconfirmed";
    entry.timeout = setTimeout(() => {
      entries.delete(entry.run.id);
      if (!entries.size) runsByWorkspace.delete(workspaceId);
      publish(liveFeedback(workspaceId));
    }, SUMMARY_TTL).unref();
  }

  if (update.phase === "clear") {
    if (!update.outcome) return false;
    let changed = false;
    for (const entry of entries.values()) {
      if (entry.run.agent.id !== agent.id || entry.session !== update.session || (update.turn && entry.turn !== update.turn)) continue;
      if (!unresolved(entry.run)) continue;
      end(entry, update.outcome);
      changed = true;
    }
    return changed;
  }
  if (!update.turn) return false;

  const id = runId(agent.id, update.session, update.turn);
  let entry = entries.get(id);
  if (!entry) {
    if (update.phase === "started") {
      for (const previous of entries.values()) {
        if (previous.session === update.session && previous.run.agent.id === agent.id && unresolved(previous.run)) {
          end(previous, "superseded");
        }
      }
    }
    if (entries.size >= 32) {
      const candidates = [...entries.values()];
      const oldestSummary = candidates.find(({ run }) => !unresolved(run)) ?? candidates.find(({ run }) => run.status === "stale");
      if (!oldestSummary) return false;
      clearTimeout(oldestSummary.timeout);
      entries.delete(oldestSummary.run.id);
    }
    entry = {
      run: { id, agent, startedAt: Date.now(), status: "working", steps: [] },
      session: update.session,
      turn: update.turn,
    };
    entries.set(id, entry);
    runsByWorkspace.set(workspaceId, entries);
  }
  if (!unresolved(entry.run)) return false;
  const showUpdate = entry.run.status !== "working" || update.phase !== "heartbeat" || !entry.timeout;
  if (update.phase !== "started" && update.phase !== "heartbeat") {
    const index = entry.run.steps.findIndex((step) => step.id === update.id);
    const previous = entry.run.steps[index];
    const files = update.paths ?? previous?.paths;
    if (files?.length) {
      const phase = update.phase === "finished" ? update.applied ? "applied" : "unconfirmed" : update.phase;
      const step = { id: update.id, phase, paths: [...new Set(files)] } satisfies Step;
      if (!previous) entry.run.steps = [...entry.run.steps, step].slice(-32);
      else if (previous.phase !== "applied") entry.run.steps[index] = step;
    }
  }
  entry.run.status = "working";
  clearTimeout(entry.timeout);
  const current = entry;
  entry.timeout = setTimeout(() => {
    // A quiet terminal may be running a long command or waiting for approval.
    // Keep the turn visible and let the next event confirm its state.
    current.run.status = "stale";
    publish(liveFeedback(workspaceId));
  }, QUIET_AFTER).unref();
  return showUpdate;
}

export function updateLiveEdit(workspaceId: string, agent: LiveEdit["agent"], report: Update) {
  // Older Claude Code hooks only report the session ID. Resolve those reports
  // against the open turn for this authenticated agent, if one exists.
  const inferTurn = report.phase !== "started" && report.currentTurn && !report.turn;
  const turn = inferTurn
    ? [...(runsByWorkspace.get(workspaceId)?.values() ?? [])].reverse().find((entry) =>
      entry.session === report.session && entry.run.agent.id === agent.id && unresolved(entry.run))?.turn
    : undefined;
  if (inferTurn && !turn) return;
  const update = turn ? { ...report, turn } : report;
  const entries = workspaces.get(workspaceId) ?? new Map<string, Entry>();
  function remove(id: string) {
    const entry = entries.get(id);
    if (!entry) return false;
    clearTimeout(entry.timeout);
    entries.delete(id);
    return true;
  }

  function broadcast() {
    if (entries.size === 0) workspaces.delete(workspaceId);
    publish(liveFeedback(workspaceId));
  }

  const runChanged = updateRun(workspaceId, agent, update);
  if (update.phase === "started" || update.phase === "heartbeat") {
    if (runChanged && update.phase === "started") {
      for (const [id, { edit, session, turn }] of entries) {
        if (edit.agent.id === agent.id && session === update.session && turn && turn !== update.turn) remove(id);
      }
    }
    if (runChanged) broadcast();
    return;
  }
  if (update.phase === "clear") {
    let changed = runChanged;
    for (const [id, entry] of entries) {
      if (entry.edit.agent.id === agent.id && entry.session === update.session && (!update.turn || !entry.turn || entry.turn === update.turn)) {
        changed = remove(id) || changed;
      }
    }
    if (changed) broadcast();
    return;
  }

  const id = `${agent.id}:${update.id}`;
  if (update.phase === "finished") {
    if (remove(id) || runChanged) broadcast();
    return;
  }

  const turnRunId = update.turn && runId(agent.id, update.session, update.turn);
  const run = turnRunId ? runsByWorkspace.get(workspaceId)?.get(turnRunId)?.run : undefined;
  if (run && !unresolved(run)) return;

  if (!entries.has(id) && entries.size >= 32) {
    if (runChanged) broadcast();
    return;
  }
  remove(id);
  const edit = { id, agent, runId: turnRunId, phase: update.phase, paths: [...new Set(update.paths)] };
  // Covers a process disappearing before it can send the end notification.
  const timeout = setTimeout(() => {
    if (!remove(id)) return;
    const step = run?.steps.find((step) => step.id === update.id);
    if (step && activeStep(step)) step.phase = "unconfirmed";
    broadcast();
  }, 90_000).unref();
  entries.set(id, { edit, session: update.session, turn: update.turn, timeout });
  workspaces.set(workspaceId, entries);
  broadcast();
}
