import { and, eq } from "drizzle-orm";

import { db, now, proposals } from "../db/index.js";
import { publish } from "./bus.js";
import { appendEvent } from "./events.js";
import { applyAction, fitsInDoc, type DocAction } from "./ydocs.js";

/** A person's decision on a proposal. Writes the doc on approval. */
export async function decide(
  proposalId: string,
  workspaceId: string,
  decider: { id: string; name: string },
  decision: "approved" | "rejected"
): Promise<{ ok: true } | { error: string; code: number }> {
  const rows = await db.select().from(proposals).where(eq(proposals.id, proposalId)).limit(1);
  const proposal = rows[0];
  if (!proposal || proposal.workspaceId !== workspaceId) return { error: "no such proposal", code: 404 };
  if (proposal.status !== "pending") return { error: `already ${proposal.status}`, code: 409 };
  // Before the status changes, so a write that can't land stays pending.
  if (decision === "approved" && !(await fitsInDoc(workspaceId, JSON.parse(proposal.action) as DocAction))) {
    return { error: "the document would be too large", code: 413 };
  }

  // Conditional, so that two people deciding at once can't both apply it.
  const claimed = await db
    .update(proposals)
    .set({ status: decision, decidedById: decider.id, decidedAt: now() })
    .where(and(eq(proposals.id, proposalId), eq(proposals.status, "pending")))
    .returning({ id: proposals.id });
  if (!claimed.length) return { error: "already decided", code: 409 };

  if (decision === "approved") {
    const action = JSON.parse(proposal.action) as DocAction;
    // The agent wrote it; the person only let it through.
    await applyAction(workspaceId, action, proposal.agentId ? `agent:${proposal.agentId}` : `user:${decider.id}`);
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

/**
 * What each trust level lets through without a person. `gated` lets nothing
 * through, and nothing that looks like a secret skips review at any level.
 */
export const canAutoApprove = (trust: string, action: DocAction, secrets: string[]) =>
  trust === "auto-append" && action.kind === "doc.append" && secrets.length === 0;

/**
 * Applies a proposal under its agent's trust level. It leaves the same audit
 * trail as a person's approval, attributed to the agent and its owner, with no
 * decider: the policy decided, and the event says which. Returns false if it
 * has to wait for a person after all.
 */
export async function autoApprove(
  proposalId: string,
  workspaceId: string,
  agent: { id: string; ownerId: string; trust: string },
  title: string,
  action: DocAction
) {
  if (!(await fitsInDoc(workspaceId, action))) return false;

  // Conditional, in case a person got to it in the moment since it was queued.
  const claimed = await db
    .update(proposals)
    .set({ status: "approved", decidedAt: now() })
    .where(and(eq(proposals.id, proposalId), eq(proposals.status, "pending")))
    .returning({ id: proposals.id });
  if (!claimed.length) return false;
  await applyAction(workspaceId, action, `agent:${agent.id}`);

  const actor = { agentId: agent.id, userId: agent.ownerId };
  await appendEvent(workspaceId, "proposal.auto_approved", { proposalId, title, policy: agent.trust }, actor);
  await appendEvent(
    workspaceId,
    "doc.updated",
    { docKey: action.docKey || "notes", via: "auto-approval", proposalId },
    actor
  );
  publish({ type: "proposals", workspaceId });
  return true;
}
