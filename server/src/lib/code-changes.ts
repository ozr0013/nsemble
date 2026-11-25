import { gunzipSync, gzipSync } from "node:zlib";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";

import { db, id as newId, agents, codeSnapshots, codeViews, users, workspaces } from "../db/index.js";
import { publish } from "./bus.js";
import { appendEvent } from "./events.js";
import { isNew, limitsFromEnv, normalizeRepoUrl, planShare, toPrune, totals, type FileEntry } from "./code-sessions.js";

/**
 * Shared code changes, applied to the database. The rules are in
 * code-sessions.ts; this file does the reads and writes. Every row here is
 * code a person chose to share, so it is personal data: pausing deletes it
 * immediately (`stopSharing`), and lib/deletion.ts removes it with the
 * account or the workspace.
 */

const limits = limitsFromEnv();

/** Who a share comes from: a person, or one of their agents (credited to both). */
export type Sharer = { userId: string; agentId: string | null };

export type ShareBody = {
  cloneId: string;
  via: "mcp" | "desktop" | "cli" | "hook";
  repoUrl: string;
  branch: string;
  baseCommit: string;
  headCommit: string;
  diffHash: string;
  files: FileEntry[];
  patch: string;
  truncated: boolean;
};

type Outcome = { status: number; body: Record<string, unknown> };

const bySharer = (workspaceId: string, s: Sharer) =>
  and(
    eq(codeSnapshots.workspaceId, workspaceId),
    eq(codeSnapshots.userId, s.userId),
    s.agentId ? eq(codeSnapshots.agentId, s.agentId) : isNull(codeSnapshots.agentId)
  );

async function removeSnapshots(ids: string[]) {
  if (!ids.length) return;
  await db.delete(codeViews).where(inArray(codeViews.snapshotId, ids));
  await db.delete(codeSnapshots).where(inArray(codeSnapshots.id, ids));
}

/** Takes one share: rejects it, ignores it, updates the current session, or starts a new one. */
export async function recordShare(workspaceId: string, sharer: Sharer, body: ShareBody): Promise<Outcome> {
  if (Buffer.byteLength(body.patch) > limits.maxPatchBytes) {
    return { status: 413, body: { error: `the diff is over ${limits.maxPatchBytes / 1024} KB; it can't be shared` } };
  }
  const [workspace] = await db
    .select({ repoUrl: workspaces.repoUrl })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  if (!workspace) return { status: 404, body: { error: "no such workspace" } };
  if (!workspace.repoUrl) {
    return { status: 409, body: { error: "this workspace isn't linked to a repo yet; its owner can link one in Team & plan" } };
  }
  if (normalizeRepoUrl(body.repoUrl) !== workspace.repoUrl) {
    return {
      status: 409,
      body: { error: `this clone's remote (${normalizeRepoUrl(body.repoUrl)}) isn't the workspace's repo (${workspace.repoUrl})` },
    };
  }

  const [latest] = await db
    .select({ id: codeSnapshots.id, updatedAt: codeSnapshots.updatedAt, diffHash: codeSnapshots.diffHash, filesJson: codeSnapshots.filesJson })
    .from(codeSnapshots)
    .where(and(bySharer(workspaceId, sharer), eq(codeSnapshots.cloneId, body.cloneId)))
    .orderBy(desc(codeSnapshots.updatedAt))
    .limit(1);

  const stamp = new Date();
  const plan = planShare(
    latest ? { ...latest, files: JSON.parse(latest.filesJson) as FileEntry[] } : null,
    { diffHash: body.diffHash, files: body.files },
    stamp,
    limits
  );
  if (plan.kind === "unchanged") return { status: 200, body: { status: "unchanged", snapshotId: plan.id } };
  if (plan.kind === "too-soon") {
    return { status: 429, body: { error: "sharing too often; try again shortly", retryAfterMs: plan.retryAfterMs } };
  }

  const fields = {
    via: body.via,
    branch: body.branch,
    baseCommit: body.baseCommit,
    headCommit: body.headCommit,
    filesJson: JSON.stringify(plan.files),
    ...totals(plan.files),
    patchGz: gzipSync(body.patch),
    diffHash: body.diffHash,
    truncated: body.truncated,
    updatedAt: stamp.toISOString(),
  };

  if (plan.kind === "update") {
    await db.update(codeSnapshots).set(fields).where(eq(codeSnapshots.id, plan.id));
    publish({ type: "changes", workspaceId });
    return { status: 200, body: { status: "updated", snapshotId: plan.id } };
  }

  // A new work session: make room, add it, and log its one Activity entry.
  const existing = await db
    .select({ id: codeSnapshots.id, createdAt: codeSnapshots.createdAt })
    .from(codeSnapshots)
    .where(bySharer(workspaceId, sharer));
  await removeSnapshots(toPrune(existing, stamp, limits));

  const id = newId();
  await db.insert(codeSnapshots).values({
    id,
    workspaceId,
    userId: sharer.userId,
    agentId: sharer.agentId,
    cloneId: body.cloneId,
    ...fields,
    createdAt: stamp.toISOString(),
  });
  // Counts and the id only: no paths or code in the log, so stopping sharing
  // (which deletes the row) leaves nothing of the code behind.
  const event = await appendEvent(
    workspaceId,
    "code.changed",
    { snapshotId: id, ...totals(plan.files) },
    { userId: sharer.userId, agentId: sharer.agentId }
  );
  await db.update(codeSnapshots).set({ eventId: event.id }).where(eq(codeSnapshots.id, id));
  publish({ type: "changes", workspaceId });
  return { status: 201, body: { status: "created", snapshotId: id } };
}

/** Deletes a sharer's shared changes right away: all of them, or one clone's. */
export async function stopSharing(workspaceId: string, sharer: Sharer, cloneId?: string) {
  const rows = await db
    .select({ id: codeSnapshots.id })
    .from(codeSnapshots)
    .where(cloneId ? and(bySharer(workspaceId, sharer), eq(codeSnapshots.cloneId, cloneId)) : bySharer(workspaceId, sharer));
  await removeSnapshots(rows.map((r) => r.id));
  if (rows.length) publish({ type: "changes", workspaceId });
  return rows.length;
}

/**
 * Someone removed from a workspace: what they and their agents shared there
 * (agent shares carry the owner's userId), and their own seen marks, go too.
 */
export async function forgetMember(workspaceId: string, userId: string) {
  const rows = await db
    .select({ id: codeSnapshots.id })
    .from(codeSnapshots)
    .where(and(eq(codeSnapshots.workspaceId, workspaceId), eq(codeSnapshots.userId, userId)));
  await removeSnapshots(rows.map((r) => r.id));
  await db.delete(codeViews).where(and(eq(codeViews.workspaceId, workspaceId), eq(codeViews.userId, userId)));
  if (rows.length) publish({ type: "changes", workspaceId });
}

/** Names for the people and agents behind a set of sessions, in two queries. */
async function namesFor(rows: { userId: string; agentId: string | null }[]) {
  const userIds = [...new Set(rows.map((r) => r.userId))];
  const agentIds = [...new Set(rows.map((r) => r.agentId).filter(Boolean))] as string[];
  const [people, bots] = await Promise.all([
    userIds.length ? db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, userIds)) : [],
    agentIds.length ? db.select({ id: agents.id, name: agents.name }).from(agents).where(inArray(agents.id, agentIds)) : [],
  ]);
  const person = new Map(people.map((p) => [p.id, p.name]));
  const agent = new Map(bots.map((a) => [a.id, a.name]));
  return (r: { userId: string; agentId: string | null }) => ({
    person: { id: r.userId, name: person.get(r.userId) ?? "Deleted user" },
    agent: r.agentId ? { id: r.agentId, name: agent.get(r.agentId) ?? "Deleted agent" } : null,
  });
}

async function seenBy(viewerId: string, snapshotIds: string[]) {
  if (!snapshotIds.length) return new Map<string, string>();
  const rows = await db
    .select({ snapshotId: codeViews.snapshotId, seenAt: codeViews.seenAt })
    .from(codeViews)
    .where(and(eq(codeViews.userId, viewerId), inArray(codeViews.snapshotId, snapshotIds)));
  return new Map(rows.map((r) => [r.snapshotId, r.seenAt]));
}

const summaryColumns = {
  id: codeSnapshots.id,
  userId: codeSnapshots.userId,
  agentId: codeSnapshots.agentId,
  cloneId: codeSnapshots.cloneId,
  via: codeSnapshots.via,
  branch: codeSnapshots.branch,
  baseCommit: codeSnapshots.baseCommit,
  headCommit: codeSnapshots.headCommit,
  filesJson: codeSnapshots.filesJson,
  fileCount: codeSnapshots.fileCount,
  added: codeSnapshots.added,
  removed: codeSnapshots.removed,
  truncated: codeSnapshots.truncated,
  eventId: codeSnapshots.eventId,
  createdAt: codeSnapshots.createdAt,
  updatedAt: codeSnapshots.updatedAt,
};

/**
 * Which files are NEW to a viewer: changed since they last opened the session.
 * Your own work never is (you wrote it); your agents' work is, since you may
 * not have seen what they did.
 */
const newTo = (viewerId: string, r: { userId: string; agentId: string | null }, seenAt: string | null) => (f: FileEntry) =>
  !(r.userId === viewerId && !r.agentId) && isNew(f, seenAt);

/** Every shared session in a workspace, newest first: summaries only, no code. */
export async function listChanges(workspaceId: string, viewerId: string) {
  const rows = await db
    .select(summaryColumns)
    .from(codeSnapshots)
    .where(eq(codeSnapshots.workspaceId, workspaceId))
    .orderBy(desc(codeSnapshots.updatedAt));
  const [who, seen] = await Promise.all([namesFor(rows), seenBy(viewerId, rows.map((r) => r.id))]);
  return rows.map(({ filesJson, ...r }) => {
    const files = JSON.parse(filesJson) as FileEntry[];
    const seenAt = seen.get(r.id) ?? null;
    return { ...r, ...who(r), seenAt, newFiles: files.filter(newTo(viewerId, r, seenAt)).length };
  });
}

/** One session with its files (NEW marked for this viewer) and the patch. */
export async function getChange(workspaceId: string, snapshotId: string, viewerId: string) {
  const [row] = await db
    .select({ ...summaryColumns, patchGz: codeSnapshots.patchGz })
    .from(codeSnapshots)
    .where(and(eq(codeSnapshots.id, snapshotId), eq(codeSnapshots.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return null;
  const { filesJson, patchGz, ...r } = row;
  const [who, seen] = await Promise.all([namesFor([r]), seenBy(viewerId, [r.id])]);
  const seenAt = seen.get(r.id) ?? null;
  const isNewHere = newTo(viewerId, r, seenAt);
  const files = (JSON.parse(filesJson) as FileEntry[]).map((f) => ({ ...f, new: isNewHere(f) }));
  return { ...r, ...who(r), seenAt, files, patch: patchGz ? gunzipSync(patchGz).toString("utf8") : "" };
}

/** Records that a member has looked at a session, which clears its NEW markers for them. */
export async function markSeen(workspaceId: string, snapshotId: string, viewerId: string) {
  const [row] = await db
    .select({ id: codeSnapshots.id })
    .from(codeSnapshots)
    .where(and(eq(codeSnapshots.id, snapshotId), eq(codeSnapshots.workspaceId, workspaceId)))
    .limit(1);
  if (!row) return false;
  const seenAt = new Date().toISOString();
  await db
    .insert(codeViews)
    .values({ snapshotId, userId: viewerId, workspaceId, seenAt })
    .onConflictDoUpdate({ target: [codeViews.snapshotId, codeViews.userId], set: { seenAt } });
  return true;
}

/** For the workspace export: who changed which files and by how much. Never the code. */
export async function changesSummary(workspaceId: string) {
  const rows = await db
    .select(summaryColumns)
    .from(codeSnapshots)
    .where(eq(codeSnapshots.workspaceId, workspaceId))
    .orderBy(desc(codeSnapshots.updatedAt));
  const who = await namesFor(rows);
  return rows.map((r) => ({
    ...who(r),
    branch: r.branch,
    fileCount: r.fileCount,
    added: r.added,
    removed: r.removed,
    files: (JSON.parse(r.filesJson) as FileEntry[]).map(({ path, added, removed }) => ({ path, added, removed })),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  }));
}
