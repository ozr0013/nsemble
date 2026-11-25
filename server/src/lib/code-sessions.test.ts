import { test } from "node:test";
import assert from "node:assert/strict";

import { isNew, limitsFromEnv, normalizeRepoUrl, planShare, stampFiles, toPrune, totals, type FileEntry } from "./code-sessions.js";

const limits = limitsFromEnv({});
const t0 = new Date("2026-11-23T12:00:00.000Z");
const later = (ms: number) => new Date(t0.getTime() + ms);
const file = (path: string, hash: string, extra: Partial<FileEntry> = {}): FileEntry => ({ path, added: 1, removed: 0, hash, ...extra });

test("the production limits are the planned ones", () => {
  assert.equal(limits.sessionGapMs, 10 * 60_000);
  assert.equal(limits.minIntervalMs, 20_000);
  assert.equal(limits.maxSessionsPerSharer, 20);
  assert.equal(limits.retentionMs, 30 * 24 * 60 * 60_000);
  assert.equal(limits.maxPatchBytes, 1024 * 1024);
});

test("tests can shorten the timings, but not to nonsense", () => {
  const fast = limitsFromEnv({ CODE_SESSION_GAP_MS: "3000", CODE_SHARE_MIN_INTERVAL_MS: "1000" });
  assert.equal(fast.sessionGapMs, 3000);
  assert.equal(fast.minIntervalMs, 1000);
  assert.equal(limitsFromEnv({ CODE_SESSION_GAP_MS: "-5", CODE_SHARE_MIN_INTERVAL_MS: "soon" }).minIntervalMs, 20_000);
});

test("a first share starts a work session", () => {
  const plan = planShare(null, { diffHash: "h1", files: [file("a.ts", "x")] }, t0, limits);
  assert.equal(plan.kind, "new");
});

test("the same diff again writes nothing", () => {
  const latest = { id: "s1", updatedAt: t0.toISOString(), diffHash: "h1", files: [] };
  assert.deepEqual(planShare(latest, { diffHash: "h1", files: [] }, later(1000), limits), { kind: "unchanged", id: "s1" });
});

test("a different diff sooner than the rate limit is refused, with how long to wait", () => {
  const latest = { id: "s1", updatedAt: t0.toISOString(), diffHash: "h1", files: [] };
  assert.deepEqual(planShare(latest, { diffHash: "h2", files: [] }, later(5000), limits), {
    kind: "too-soon",
    retryAfterMs: 15_000,
  });
});

test("a change within the session updates the same row", () => {
  const latest = { id: "s1", updatedAt: t0.toISOString(), diffHash: "h1", files: [] };
  const plan = planShare(latest, { diffHash: "h2", files: [file("a.ts", "x")] }, later(60_000), limits);
  assert.equal(plan.kind, "update");
  assert.equal(plan.kind === "update" && plan.id, "s1");
});

test("a change after 10 quiet minutes starts a new session", () => {
  const latest = { id: "s1", updatedAt: t0.toISOString(), diffHash: "h1", files: [] };
  assert.equal(planShare(latest, { diffHash: "h2", files: [] }, later(10 * 60_000 + 1), limits).kind, "new");
});

test("only files whose diff changed get a new changedAt", () => {
  const previous = [file("same.ts", "x", { changedAt: "2026-11-23T11:00:00.000Z" }), file("edited.ts", "old", { changedAt: "2026-11-23T11:00:00.000Z" })];
  const stamped = stampFiles([file("same.ts", "x"), file("edited.ts", "new"), file("added.ts", "y")], previous, t0.toISOString());
  assert.deepEqual(
    stamped.map((f) => [f.path, f.changedAt]),
    [
      ["same.ts", "2026-11-23T11:00:00.000Z"],
      ["edited.ts", t0.toISOString()],
      ["added.ts", t0.toISOString()],
    ]
  );
});

test("pruning keeps room for the new session under the cap", () => {
  const sessions = Array.from({ length: 22 }, (_, i) => ({ id: `s${i}`, createdAt: later(-i * 60_000).toISOString() }));
  const pruned = toPrune(sessions, t0, limits);
  assert.deepEqual(pruned, ["s19", "s20", "s21"]); // 19 newest stay, plus the one being added = 20
});

test("pruning drops sessions older than 30 days even under the cap", () => {
  const sessions = [
    { id: "fresh", createdAt: later(-60_000).toISOString() },
    { id: "stale", createdAt: later(-31 * 24 * 60 * 60_000).toISOString() },
  ];
  assert.deepEqual(toPrune(sessions, t0, limits), ["stale"]);
});

test("NEW means changed after the viewer last looked; never looked means all of it", () => {
  const f = file("a.ts", "x", { changedAt: "2026-11-23T12:00:00.000Z" });
  assert.equal(isNew(f, null), true);
  assert.equal(isNew(f, "2026-11-23T11:59:59.000Z"), true);
  assert.equal(isNew(f, "2026-11-23T12:00:01.000Z"), false);
});

test("totals add up a share", () => {
  assert.deepEqual(totals([file("a", "1", { added: 3, removed: 1 }), file("b", "2", { added: 2, removed: 4 })]), {
    fileCount: 2,
    added: 5,
    removed: 5,
  });
});

test("every way of writing the same remote normalizes to one form", () => {
  const forms = [
    "git@capstone.cs.utah.edu:ensemble/ensembleai.git",
    "https://capstone.cs.utah.edu/ensemble/ensembleai.git",
    "https://u1459300:secret@capstone.cs.utah.edu/ensemble/ensembleai",
    "ssh://git@capstone.cs.utah.edu:22/ensemble/ensembleai.git",
    "HTTPS://Capstone.cs.utah.edu/Ensemble/EnsembleAI/",
  ];
  for (const form of forms) assert.equal(normalizeRepoUrl(form), "capstone.cs.utah.edu/ensemble/ensembleai", form);
});

test("different repos stay different", () => {
  assert.notEqual(normalizeRepoUrl("git@github.com:ozr0013/WAM.git"), normalizeRepoUrl("git@capstone.cs.utah.edu:ensemble/ensembleai.git"));
  assert.notEqual(normalizeRepoUrl("https://github.com/a/repo"), normalizeRepoUrl("https://github.com/b/repo"));
});

test("credentials in a remote never survive normalization", () => {
  assert.ok(!normalizeRepoUrl("https://user:hunter2@example.com/team/repo.git").includes("hunter2"));
});
