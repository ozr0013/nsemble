import { and, eq, inArray, ne, or, sql } from "drizzle-orm";

import { db, activity, agents, codeSnapshots, codeViews, coordinators, events, invites, memberships, sessions, users } from "../db/index.js";
import { publish } from "./bus.js";
import { appendEvent } from "./events.js";
import { NAME_COPYING_TYPES, scrubbed } from "./anonymize.js";
import { dropRooms } from "./ydocs.js";

/**
 * Removing data. Everything that deletes a workspace's or a user's data goes
 * through here, so there is one place to check when a table or an event type
 * is added. Each deletion is one transaction: a failure leaves things as they
 * were, never half deleted.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Every table with a `workspace_id` column. The schema declares no foreign
 * keys, so nothing cascades: a table missing from this list keeps its rows
 * after the workspace is deleted. Add new tables here.
 */
const WORKSPACE_TABLES = [
  "events",
  "proposals",
  "docs",
  "agents",
  "memberships",
  "sessions",
  "invites",
  "code_snapshots",
  "code_views",
  "coordinators",
] as const;

/**
 * Holds the workspace's log lock until the transaction ends. `appendEvent`
 * takes the same lock, so an event being written at this moment finishes
 * first and is then deleted or scrubbed with the rest.
 */
const lockLog = (tx: Tx, workspaceId: string) =>
  tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${workspaceId}))`);

/**
 * Deletes one workspace's rows. Call inside a transaction. The workspace row
 * goes first: that takes its row lock, which a concurrent doc save waits on
 * (see `flush` in ydocs.ts) before finding the workspace gone.
 */
async function deleteWorkspaceRows(tx: Tx, workspaceId: string) {
  await lockLog(tx, workspaceId);
  await tx.execute(sql`DELETE FROM workspaces WHERE id = ${workspaceId}`);
  for (const table of WORKSPACE_TABLES) {
    await tx.execute(sql`DELETE FROM ${sql.identifier(table)} WHERE workspace_id = ${workspaceId}`);
  }
}

/** After the commit: forget the live doc and hang up everyone in the workspace. */
function releaseWorkspace(workspaceId: string) {
  dropRooms(workspaceId);
  publish({ type: "workspace.deleted", workspaceId });
}

/**
 * Deletes a workspace and everything in it, then hangs up its sockets. No
 * event is logged: the log is part of what is deleted.
 */
export async function deleteWorkspace(workspaceId: string) {
  await db.transaction((tx) => deleteWorkspaceRows(tx, workspaceId));
  releaseWorkspace(workspaceId);
}

/* ------------------------------ accounts ---------------------------------- */

// Which event types name people, and how each is rewritten, live in
// anonymize.ts (NAME_COPYING_TYPES, scrubbed) so they can be unit tested.

/**
 * Rewrites names in the given workspaces' logs. Call inside a transaction.
 * The one sanctioned write to an existing event: a redaction. Rows are
 * rewritten in place, never removed, so the log stays gapless.
 */
async function scrubNames(tx: Tx, userId: string, agentIds: Set<string>, workspaceIds: string[]) {
  if (workspaceIds.length === 0) return;
  const rows = await tx
    .select({ id: events.id, type: events.type, payload: events.payload, actorUserId: events.actorUserId })
    .from(events)
    .where(and(inArray(events.workspaceId, workspaceIds), inArray(events.type, NAME_COPYING_TYPES)));

  for (const row of rows) {
    const next = scrubbed(row.type, JSON.parse(row.payload) as Record<string, unknown>, {
      theirs: row.actorUserId === userId,
      userId,
      agentIds,
    });
    if (next) await tx.update(events).set({ payload: JSON.stringify(next) }).where(eq(events.id, row.id));
  }
}

/**
 * Deletes an account. What it leaves behind follows two team decisions:
 *
 * - A workspace only this user is in is deleted outright.
 * - In a shared workspace their activity stays, anonymized. The rows keep
 *   their actor ids, which now point at nothing and read as "Deleted user",
 *   and names copied into payloads are rewritten. Message text stays as part
 *   of the team's history.
 * - A shared workspace they own passes to its longest-standing other member.
 *
 * Their agents are deleted everywhere, which kills the tokens; their presence
 * sessions and sign-in records go too; and their open sockets in shared
 * workspaces are hung up. Their session tokens stop working because
 * `requireUser` no longer finds the user.
 */
export async function deleteAccount(userId: string) {
  const outcome = await db.transaction(async (tx) => {
    // Row lock: two delete requests for one account run one after the other.
    const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).for("update");
    if (!user) return null;

    const mine = await tx
      .select({ workspaceId: memberships.workspaceId, role: memberships.role })
      .from(memberships)
      .where(eq(memberships.userId, userId))
      .orderBy(memberships.workspaceId); // one lock order everywhere, so two deletions can't deadlock
    const agentIds = (await tx.select({ id: agents.id }).from(agents).where(eq(agents.ownerId, userId))).map((a) => a.id);

    const deleted: string[] = [];
    const left: { workspaceId: string; newOwner: { id: string; name: string } | null }[] = [];
    for (const m of mine) {
      await lockLog(tx, m.workspaceId);
      const others = await tx
        .select({ id: memberships.id, userId: memberships.userId, name: users.name })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.workspaceId, m.workspaceId), ne(memberships.userId, userId)))
        .orderBy(memberships.createdAt, memberships.id);
      if (others.length === 0) {
        await deleteWorkspaceRows(tx, m.workspaceId);
        deleted.push(m.workspaceId);
        continue;
      }
      let newOwner = null;
      if (m.role === "owner") {
        const heir = others[0]; // longest-standing: earliest membership
        await tx.update(memberships).set({ role: "owner" }).where(eq(memberships.id, heir.id));
        newOwner = { id: heir.userId, name: heir.name };
      }
      left.push({ workspaceId: m.workspaceId, newOwner });
    }

    // Every log that can still name them: the shared workspaces, and any they
    // were removed from, which they would have joined with a logged event.
    const gone = new Set(deleted);
    const everIn = await tx
      .selectDistinct({ workspaceId: events.workspaceId })
      .from(events)
      .where(eq(events.actorUserId, userId));
    const logs = new Set([...left.map((l) => l.workspaceId), ...everIn.map((e) => e.workspaceId)]);
    await scrubNames(tx, userId, new Set(agentIds), [...logs].filter((w) => !gone.has(w)));
    // Code they or their agents shared (agent shares carry the owner's userId),
    // and their own "seen" marks plus everyone's marks on those sessions.
    const shared = tx.select({ id: codeSnapshots.id }).from(codeSnapshots).where(eq(codeSnapshots.userId, userId));
    await tx.delete(codeViews).where(or(eq(codeViews.userId, userId), inArray(codeViews.snapshotId, shared)));
    await tx.delete(codeSnapshots).where(eq(codeSnapshots.userId, userId));
    await tx.delete(agents).where(eq(agents.ownerId, userId));
    // Master-agent keys they added are theirs, so they go with them; the
    // Coordinator agent each one ran as is among the agents just deleted.
    await tx.delete(coordinators).where(eq(coordinators.setById, userId));
    await tx.delete(memberships).where(eq(memberships.userId, userId));
    await tx.delete(invites).where(eq(invites.createdById, userId));
    // Agent sessions carry the owner's userId, so this covers their agents too.
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    // By address as well: a failed sign-in to their email may have no userId.
    await tx
      .delete(activity)
      .where(or(eq(activity.userId, userId), sql`lower(${activity.email}) = lower(${user.email})`));
    await tx.delete(users).where(eq(users.id, userId));
    return { deleted, left, agentIds };
  });

  if (!outcome) return { deletedWorkspaces: 0, leftWorkspaces: 0 };

  for (const workspaceId of outcome.deleted) releaseWorkspace(workspaceId);
  for (const { workspaceId } of outcome.left) {
    publish({ type: "access.revoked", workspaceId, userId, agentIds: outcome.agentIds });
  }

  // Tell each team why a member vanished, and who owns the workspace now.
  for (const { workspaceId, newOwner } of outcome.left) {
    await appendEvent(
      workspaceId,
      "member.left",
      newOwner
        ? { reason: "account deleted", newOwnerId: newOwner.id, newOwnerName: newOwner.name }
        : { reason: "account deleted" },
      { userId }
    );
    publish({ type: "proposals", workspaceId }); // their agents' proposals now read "Deleted agent"
  }

  return { deletedWorkspaces: outcome.deleted.length, leftWorkspaces: outcome.left.length };
}
