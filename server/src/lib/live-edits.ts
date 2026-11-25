import { z } from "zod";
import { publish } from "./bus.js";
import { findSecrets } from "./secrets.js";

const key = z.string().regex(/^[a-f0-9]{64}$/);
const file = z.string().min(1).max(500).refine((value) =>
  !/[\\:\x00-\x1f\x7f]/.test(value) &&
  value.split("/").every((part) => part !== "" && part !== ".." && part !== "." && part !== ".git") &&
  findSecrets(value).length === 0,
);

export const liveEditSchema = z.discriminatedUnion("phase", [
  z.object({ phase: z.literal("editing"), session: key, id: key, paths: z.array(file).min(1).max(16) }),
  z.object({ phase: z.literal("approval"), session: key, id: key, paths: z.array(file).min(1).max(16) }),
  z.object({ phase: z.literal("finished"), session: key, id: key }),
  z.object({ phase: z.literal("clear"), session: key }),
]);

export type LiveEdit = {
  id: string;
  agent: { id: string; name: string };
  phase: "editing" | "approval";
  paths: string[];
};

type Entry = { edit: LiveEdit; session: string; timeout: ReturnType<typeof setTimeout> };
// File paths are transient, as with presence, and never enter the replay log.
const workspaces = new Map<string, Map<string, Entry>>();

export function liveEdits(workspaceId: string) {
  return Array.from(workspaces.get(workspaceId)?.values() ?? [], ({ edit }) => edit);
}

export function updateLiveEdit(workspaceId: string, agent: LiveEdit["agent"], update: z.infer<typeof liveEditSchema>) {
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
    publish({ type: "live.edits", workspaceId, edits: liveEdits(workspaceId) });
  }

  if (update.phase === "clear") {
    let changed = false;
    for (const [id, entry] of entries) {
      if (entry.edit.agent.id === agent.id && entry.session === update.session) changed = remove(id) || changed;
    }
    if (changed) broadcast();
    return;
  }

  const id = `${agent.id}:${update.id}`;
  if (update.phase === "finished") {
    if (remove(id)) broadcast();
    return;
  }

  if (!entries.has(id) && entries.size >= 32) return;
  remove(id);
  const edit = { id, agent, phase: update.phase, paths: [...new Set(update.paths)] };
  // Covers a process disappearing before it can send the end notification.
  const timeout = setTimeout(() => { if (remove(id)) broadcast(); }, 90_000).unref();
  entries.set(id, { edit, session: update.session, timeout });
  workspaces.set(workspaceId, entries);
  broadcast();
}
