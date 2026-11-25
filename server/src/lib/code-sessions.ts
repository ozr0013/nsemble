/**
 * The rules for shared code changes: when a share starts a new work session,
 * when it only updates the current one, how fast a sharer may send, what to
 * prune, and which files count as NEW for a viewer. No database imports, so
 * the rules are unit tested on their own (code-sessions.test.ts);
 * lib/code-changes.ts applies them.
 *
 * The aim is a light database: one row per work session, updated in place,
 * one Activity event per session, and old sessions pruned as new ones arrive.
 */

/** One changed file in a share. `changedAt` is when its diff last changed. */
export type FileEntry = {
  path: string;
  added: number;
  removed: number;
  hash: string;
  tooLarge?: boolean;
  /** The patch holds this whole file (every line as context), not just the changed parts. */
  full?: boolean;
  changedAt?: string;
};

export type Limits = {
  /** A change after this much quiet starts a new work session (a new Activity entry). */
  sessionGapMs: number;
  /** The fastest one sharer may send an update. */
  minIntervalMs: number;
  maxSessionsPerSharer: number;
  retentionMs: number;
  maxPatchBytes: number;
};

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/**
 * Production limits. The two timings can be shortened with
 * CODE_SESSION_GAP_MS and CODE_SHARE_MIN_INTERVAL_MS, which the e2e tests do
 * so they don't wait for real minutes.
 */
export function limitsFromEnv(env: Record<string, string | undefined> = process.env): Limits {
  const ms = (name: string, fallback: number) => {
    const n = Number(env[name]);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    sessionGapMs: ms("CODE_SESSION_GAP_MS", 10 * MINUTE),
    minIntervalMs: ms("CODE_SHARE_MIN_INTERVAL_MS", 20_000),
    maxSessionsPerSharer: 20,
    retentionMs: 30 * DAY,
    maxPatchBytes: 1024 * 1024,
  };
}

/** The sharer's most recent session from this clone, if any. */
export type Latest = { id: string; updatedAt: string; diffHash: string; files: FileEntry[] } | null;

export type SharePlan =
  /** Same diff as last time: nothing to write. */
  | { kind: "unchanged"; id: string }
  /** Faster than the sharer may send; try again later. */
  | { kind: "too-soon"; retryAfterMs: number }
  /** Still the same work session: update that row in place. */
  | { kind: "update"; id: string; files: FileEntry[] }
  /** A new work session: a new row and one new Activity entry. */
  | { kind: "new"; files: FileEntry[] };

export function planShare(
  latest: Latest,
  incoming: { diffHash: string; files: FileEntry[] },
  now: Date,
  limits: Limits
): SharePlan {
  if (latest && latest.diffHash === incoming.diffHash) return { kind: "unchanged", id: latest.id };

  const since = latest ? now.getTime() - Date.parse(latest.updatedAt) : Infinity;
  if (latest && since < limits.minIntervalMs) {
    return { kind: "too-soon", retryAfterMs: limits.minIntervalMs - since };
  }
  const stamp = now.toISOString();
  if (latest && since <= limits.sessionGapMs) {
    return { kind: "update", id: latest.id, files: stampFiles(incoming.files, latest.files, stamp) };
  }
  return { kind: "new", files: stampFiles(incoming.files, [], stamp) };
}

/** Carries over `changedAt` for files whose diff didn't change; stamps the rest. */
export function stampFiles(incoming: FileEntry[], previous: FileEntry[], stamp: string): FileEntry[] {
  const before = new Map(previous.map((f) => [f.path, f]));
  return incoming.map((f) => {
    const prev = before.get(f.path);
    return { ...f, changedAt: prev && prev.hash === f.hash ? (prev.changedAt ?? stamp) : stamp };
  });
}

/**
 * Which of a sharer's existing sessions to delete when a new one is added:
 * anything past the retention period, and the oldest beyond the cap (leaving
 * room for the one being added). `sessions` may be in any order.
 */
export function toPrune(sessions: { id: string; createdAt: string }[], now: Date, limits: Limits): string[] {
  const newestFirst = [...sessions].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const cutoff = now.getTime() - limits.retentionMs;
  return newestFirst
    .filter((s, i) => i >= limits.maxSessionsPerSharer - 1 || Date.parse(s.createdAt) < cutoff)
    .map((s) => s.id);
}

/** True for each file that changed since the viewer last looked at this session. */
export function isNew(file: FileEntry, seenAt: string | null): boolean {
  if (!seenAt) return true; // never looked at this session: all of it is new to them
  return (file.changedAt ?? "") > seenAt;
}

export function totals(files: FileEntry[]) {
  return {
    fileCount: files.length,
    added: files.reduce((n, f) => n + f.added, 0),
    removed: files.reduce((n, f) => n + f.removed, 0),
  };
}

/**
 * One spelling for every way a remote can be written, so a clone of the
 * linked repo is recognised however it was cloned: scp-style SSH, ssh://,
 * https with or without credentials, with or without `.git`. Keep in step with
 * the copy in mcp/src/changes.ts (coordinator/src/contracts.test.ts checks).
 */
export function normalizeRepoUrl(raw: string): string {
  let s = raw.trim();
  const scp = s.match(/^[^@/\s]+@([^:/\s]+):(?!\/)(.+)$/); // git@host:team/repo
  if (scp) s = `${scp[1]}/${scp[2]}`;
  else s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]+@/, ""); // scheme, then user:pass@
  s = s.replace(/^([^/]+):\d+(?=\/)/, "$1"); // a port
  s = s.replace(/\.git\/?$/i, "").replace(/\/+$/, "");
  return s.toLowerCase();
}
