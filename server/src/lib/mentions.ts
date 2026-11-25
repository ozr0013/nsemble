import { and, desc, eq, isNull, like } from "drizzle-orm";

import { db, agents, events, memberships, users } from "../db/index.js";
import { shapeEvents } from "./events.js";

export type Mention = { kind: "user" | "agent"; id: string; name: string };

const WORD = /[\p{L}\p{N}_]/u;

/**
 * Finds `@Name` in a message. Names can contain spaces and overlap ("Omar" and
 * "Omar's Claude"), so a pattern can't work: at each @ the longest matching
 * name wins. An @ inside a word is not a mention, which leaves emails alone.
 * Names aren't unique, so one @Name can mention several participants.
 */
export function findMentions(text: string, participants: Mention[]): Mention[] {
  const byLength = [...participants].sort((a, b) => b.name.length - a.name.length);
  const found = new Map<string, Mention>();

  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    if (at > 0 && (WORD.test(text[at - 1]) || text[at - 1] === ".")) continue;
    const rest = text.slice(at + 1).toLowerCase();
    const isNameHere = (name: string) => {
      const lower = name.toLowerCase();
      return rest.startsWith(lower) && !WORD.test(rest[lower.length] ?? "");
    };
    const longest = byLength.find((p) => isNameHere(p.name));
    if (!longest) continue;
    for (const p of byLength) {
      if (p.name.toLowerCase() === longest.name.toLowerCase()) found.set(`${p.kind}:${p.id}`, p);
    }
  }
  return [...found.values()];
}

/** The mentions in a message posted to a workspace. */
export async function mentionsIn(workspaceId: string, text: string): Promise<Mention[]> {
  if (!text.includes("@")) return [];
  const [memberRows, agentRows] = await Promise.all([
    db
      .select({ id: users.id, name: users.name })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(eq(memberships.workspaceId, workspaceId)),
    db
      .select({ id: agents.id, name: agents.name })
      .from(agents)
      .where(and(eq(agents.workspaceId, workspaceId), isNull(agents.revokedAt))),
  ]);
  return findMentions(text, [
    ...memberRows.map((m) => ({ kind: "user" as const, ...m })),
    ...agentRows.map((a) => ({ kind: "agent" as const, ...a })),
  ]);
}

/**
 * The latest messages addressed to an agent, by @mention or as a note, oldest
 * first. Goes in its context, since the tail of the log may have scrolled past.
 */
export async function messagesFor(workspaceId: string, agentId: string, limit = 10) {
  const rows = await db
    .select()
    .from(events)
    .where(
      and(
        eq(events.workspaceId, workspaceId),
        eq(events.type, "message.posted"),
        like(events.payload, `%${agentId}%`)
      )
    )
    .orderBy(desc(events.seq))
    .limit(limit * 3); // A generous page: the text itself could contain the id.

  const addressed = (await shapeEvents(rows)).filter((e) => {
    const { toAgentId, mentions } = e.payload as { toAgentId?: string; mentions?: Mention[] };
    return toAgentId === agentId || mentions?.some((m) => m.id === agentId);
  });
  return addressed.slice(0, limit).reverse();
}
