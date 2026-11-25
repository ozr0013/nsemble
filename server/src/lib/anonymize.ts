import type { EventType, ShapedEvent } from "./events.js";

/**
 * How a deleted account shows up afterwards, and the rules that remove its
 * names from what is left behind. No database imports here, so the rules can
 * be unit tested on their own (anonymize.test.ts); deletion.ts applies them
 * and events.ts renders with them.
 */

/**
 * What a deleted account, or an agent it owned, is called from then on. Their
 * events keep the old ids, which now point at nothing, so attribution stays
 * structurally intact while the person is no longer identifiable.
 */
export const DELETED_USER = "Deleted user";
export const DELETED_AGENT = "Deleted agent";

/**
 * Event types whose payload copies a person's or an agent's name, and so
 * need rewriting when that account is deleted. If a new event type copies a
 * name into its payload, add it here and give it a rule in `scrubbed`.
 */
export const NAME_COPYING_TYPES: EventType[] = [
  "member.joined",
  "member.left",
  "member.removed",
  "member.role_changed",
  "proposal.approved",
  "proposal.rejected",
  "agent.attached",
  "agent.connected",
  "agent.trust_changed",
  "agent.controlled",
  "message.posted",
];

/**
 * The payload with the deleted account's names replaced, or null if it named
 * neither them nor their agents. One rule per type, not a find-and-replace on
 * the name: a workspace or a message can share someone's name by chance.
 */
export function scrubbed(
  type: string,
  payload: Record<string, unknown>,
  by: { theirs: boolean; userId: string; agentIds: Set<string> }
): Record<string, unknown> | null {
  const next = { ...payload };
  let changed = false;
  const swap = (key: string, value: string) => {
    if (key in next && next[key] !== value) {
      next[key] = value;
      changed = true;
    }
  };

  // Events they or their agents made. Agent actions carry the owner's userId
  // too (attribution invariant), so `theirs` covers both.
  if (by.theirs) {
    if (type === "member.joined") swap("name", DELETED_USER);
    if (type === "proposal.approved" || type === "proposal.rejected") swap("decidedBy", DELETED_USER);
    // Only an agent's owner attaches it, and only its own calls connect it.
    if (type === "agent.attached" || type === "agent.connected") swap("agentName", DELETED_AGENT);
  }
  // Events by others that name them or their agents.
  if ((type === "agent.trust_changed" || type === "agent.controlled") && by.agentIds.has(String(next.agentId))) {
    swap("agentName", DELETED_AGENT);
  }
  if (type === "message.posted" && by.agentIds.has(String(next.toAgentId))) swap("toAgentName", DELETED_AGENT);
  if (type === "member.left" && next.newOwnerId === by.userId) swap("newOwnerName", DELETED_USER);
  if ((type === "member.removed" || type === "member.role_changed") && next.userId === by.userId) {
    swap("name", DELETED_USER);
  }
  if (type === "message.posted" && Array.isArray(next.mentions)) {
    // A mention is structured, so unlike the rest of a message's text this
    // can't be someone else's words that happen to match their name.
    const mentions = next.mentions as { kind: string; id: string; name: string }[];
    const isThem = (m: (typeof mentions)[number]) => (m.kind === "user" ? m.id === by.userId : by.agentIds.has(m.id));
    const replacement = (m: (typeof mentions)[number]) => (m.kind === "user" ? DELETED_USER : DELETED_AGENT);
    if (mentions.some((m) => isThem(m) && m.name !== replacement(m))) {
      // Every mention becomes a placeholder first, longest name first and only
      // where the name ends, so "@Omar" can't match inside "@Omar's Claude",
      // "@Omari" or "@Omar Smith". Then only theirs come back renamed.
      const hits: { mention: number; text: string }[] = [];
      let text = String(next.text);
      const longestFirst = mentions.map((m, i) => ({ m, i })).sort((a, b) => b.m.name.length - a.m.name.length);
      for (const { m, i } of longestFirst) {
        const escaped = m.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const pattern = new RegExp(`@${escaped}(?![\\p{L}\\p{N}_])`, "giu");
        text = text.replace(pattern, (hit) => `\u0000${hits.push({ mention: i, text: hit }) - 1}\u0000`);
      }
      next.text = text.replace(/\u0000(\d+)\u0000/g, (_, h: string) => {
        const hit = hits[Number(h)];
        const m = mentions[hit.mention];
        return isThem(m) ? `@${replacement(m)}` : hit.text;
      });
      next.mentions = mentions.map((m) => (isThem(m) ? { ...m, name: replacement(m) } : m));
      changed = true;
    }
  }

  return changed ? next : null;
}

/** An id with no row behind it belonged to a deleted account; it is not "system". */
export function actorOf(
  r: { actorUserId: string | null; actorAgentId: string | null },
  agentById: Map<string, { id: string; name: string; ownerId: string }>,
  userById: Map<string, { id: string; name: string }>
): ShapedEvent["actor"] {
  if (r.actorAgentId) {
    const agent = agentById.get(r.actorAgentId);
    return agent
      ? { kind: "agent", id: agent.id, name: agent.name, ownerId: agent.ownerId }
      : { kind: "agent", id: r.actorAgentId, name: DELETED_AGENT };
  }
  if (r.actorUserId) {
    const user = userById.get(r.actorUserId);
    return user ? { kind: "user", id: user.id, name: user.name } : { kind: "user", id: r.actorUserId, name: DELETED_USER };
  }
  return { kind: "system", id: "system", name: "system" };
}
