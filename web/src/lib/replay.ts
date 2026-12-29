import type { WamEvent } from "./api";

/**
 * Session replay: the workspace as it stood after a given event, rebuilt from
 * the log alone. The log is gapless and every change to shared state is in it
 * (server invariant 2), so folding it from seq 0 gives the doc and the
 * proposals at any point.
 *
 * The doc changes in three ways the log can replay: an approved or
 * auto-approved proposal (its text is on `proposal.created`), and a direct
 * write by a member or an agent with the write scope (its text is on
 * `doc.updated`, since this change). Typing in the live editor is not logged,
 * so a doc edited that way won't match; `untracked` counts direct writes
 * logged before their text was, and the caller compares the end state with
 * the live doc to say so.
 */

type DocAction = { kind: string; docKey?: string; content: string };

export type ReplayProposal = {
  id: string;
  title: string;
  status: "pending" | "approved" | "rejected";
  by: string;
  decidedBy?: string;
  auto?: boolean;
};

export type ReplayState = {
  doc: string;
  /** The span the event at this point wrote, to highlight it. */
  changed: { start: number; end: number } | null;
  proposals: ReplayProposal[];
  /** Direct writes in the log with no text to replay. */
  untracked: number;
};

const isAction = (value: unknown): value is DocAction =>
  !!value && typeof value === "object" && typeof (value as DocAction).content === "string" && typeof (value as DocAction).kind === "string";

/** The same rule as the server's applyAction (server/src/lib/ydocs.ts). */
function apply(doc: string, action: DocAction): { doc: string; start: number } {
  if (action.kind === "doc.replace") return { doc: action.content, start: 0 };
  const sep = doc.length > 0 ? "\n" : "";
  return { doc: doc + sep + action.content, start: doc.length + sep.length };
}

/** The state after the event at `index` (an index into `events`, oldest first), for one doc. */
export function replayTo(events: WamEvent[], index: number, docKey = "notes"): ReplayState {
  let doc = "";
  let changed: ReplayState["changed"] = null;
  let untracked = 0;
  const actions = new Map<string, DocAction>();
  const proposals = new Map<string, ReplayProposal>();

  for (let i = 0; i <= index && i < events.length; i++) {
    const e = events[i];
    const p = e.payload as Record<string, unknown>;
    const proposalId = typeof p.proposalId === "string" ? p.proposalId : undefined;
    let action: DocAction | undefined;

    if (e.type === "proposal.created" && proposalId) {
      if (isAction(p.action)) actions.set(proposalId, p.action);
      proposals.set(proposalId, { id: proposalId, title: String(p.title ?? ""), status: "pending", by: e.actor.name });
    } else if ((e.type === "proposal.approved" || e.type === "proposal.auto_approved") && proposalId) {
      action = actions.get(proposalId);
      const known = proposals.get(proposalId);
      if (known) {
        known.status = "approved";
        known.auto = e.type === "proposal.auto_approved";
        known.decidedBy = typeof p.decidedBy === "string" ? p.decidedBy : undefined;
      }
    } else if (e.type === "proposal.rejected" && proposalId) {
      const known = proposals.get(proposalId);
      if (known) {
        known.status = "rejected";
        known.decidedBy = typeof p.decidedBy === "string" ? p.decidedBy : undefined;
      }
    } else if (e.type === "doc.updated" && (p.via === "human" || p.via === "direct-write")) {
      // Approvals log doc.updated too, but their change was applied above.
      if (isAction(p.action)) action = p.action;
      else if ((p.docKey ?? "notes") === docKey) untracked++;
    }

    if (action && (action.docKey || "notes") === docKey) {
      const next = apply(doc, action);
      doc = next.doc;
      if (i === index) changed = { start: next.start, end: doc.length };
    }
  }

  return { doc, changed, proposals: [...proposals.values()], untracked };
}

/** `kind:id`, the key the actor filter and the session export use. */
/**
 * Who did it, for display. A decision is logged against the agent whose
 * proposal it was, with the person who decided in the payload; that person is
 * who acted, and saying the agent approved its own work would be wrong.
 */
export function actedBy(e: WamEvent): { kind: string; name: string } {
  const decider = (e.payload as { decidedBy?: unknown }).decidedBy;
  if ((e.type === "proposal.approved" || e.type === "proposal.rejected") && typeof decider === "string") return { kind: "user", name: decider };
  return { kind: e.actor.kind, name: e.actor.name };
}

export const actorKey = (e: WamEvent) => `${e.actor.kind}:${e.actor.id}`;
