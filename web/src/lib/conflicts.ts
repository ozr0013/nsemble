import type { Proposal } from "./api";

/**
 * Two different agents with a pending proposal touching the same doc key.
 * Approving one doesn't invalidate the other in this MVP's model, so a human
 * could approve both back to back and have the second clobber the first's
 * intent without ever seeing that coming.
 */
export type Conflict = {
  docKey: string;
  proposals: Proposal[];
};

export function detectConflicts(proposals: Proposal[]): Conflict[] {
  const pending = proposals.filter((p) => p.status === "pending" && p.agent);

  const byDocKey = new Map<string, Proposal[]>();
  for (const p of pending) {
    const key = p.action.docKey ?? "notes";
    const list = byDocKey.get(key);
    if (list) list.push(p);
    else byDocKey.set(key, [p]);
  }

  const conflicts: Conflict[] = [];
  for (const [docKey, list] of byDocKey) {
    const distinctAgents = new Set(list.map((p) => p.agent!.id));
    if (distinctAgents.size > 1) conflicts.push({ docKey, proposals: list });
  }
  return conflicts;
}
