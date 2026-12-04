/**
 * End-to-end checks for shared code changes, over HTTP plus direct database
 * reads. Uses made-up patches; the real git capture is tested in
 * mcp/src/changes.test.ts. `npm run check` runs it in the e2e stage, with the
 * server's timings shortened (CODE_SHARE_MIN_INTERVAL_MS, CODE_SESSION_GAP_MS)
 * so it doesn't wait for real minutes.
 *
 *   WAM_URL=… DATABASE_URL=… CODE_SHARE_MIN_INTERVAL_MS=1000 CODE_SESSION_GAP_MS=3000 node scripts/changes-check.mjs
 *
 * Point it at a throwaway database: it creates and deletes users and a workspace.
 */
import pg from "pg";

const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const MIN = Number(process.env.CODE_SHARE_MIN_INTERVAL_MS ?? 20_000);
const GAP = Number(process.env.CODE_SESSION_GAP_MS ?? 600_000);
if (!process.env.DATABASE_URL || MIN > 5000 || GAP > 10_000) {
  console.error("changes-check needs DATABASE_URL and short timings; run it through `npm run check`.");
  process.exit(2);
}
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const count = async (sql, params) => Number((await db.query(sql, params)).rows[0].n);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures++;
}

async function call(path, { token, method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/** Joins through an invite link from the owner, the only way into a workspace. */
async function join(workspaceId, ownerToken, guestToken) {
  const { json } = await call(`/api/workspaces/${workspaceId}/invites`, { token: ownerToken, method: "POST", body: {} });
  await call("/api/workspaces/join", { token: guestToken, method: "POST", body: { token: json.token } });
}

const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
async function register(name) {
  const { json } = await call("/api/auth/register", {
    method: "POST",
    body: { email: `${name.toLowerCase()}+${stamp}@wam.test`, password: "password123", name },
  });
  return { token: json.token, id: json.user.id };
}

const CODE = `SECRET-CODE-${stamp}`; // must never reach the event log or the export
let hashes = 0;
const share = (extra = {}) => ({
  cloneId: "clone-0000-mate",
  via: "cli",
  repoUrl: "https://capstone.cs.utah.edu/ensemble/ensembleai.git",
  branch: "feature/parser",
  baseCommit: "a".repeat(40),
  headCommit: "b".repeat(40),
  diffHash: `hash-${++hashes}`,
  files: [{ path: "src/a.ts", added: 2, removed: 1, hash: "a-1" }],
  patch: `diff --git a/src/a.ts b/src/a.ts\n--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1,2 @@\n-old\n+new\n+${CODE}\n`,
  truncated: false,
  ...extra,
});

console.log(`\nShared code changes against ${BASE}\n`);

/* 1. Linking the repo. */
const owner = await register("Owner");
const mate = await register("Mate");
const third = await register("Third");
const wsId = (await call("/api/workspaces", { token: owner.token, method: "POST", body: { name: "Code" } })).json.workspace.id;
await join(wsId, owner.token, mate.token);
await join(wsId, owner.token, third.token);
const changes = `/api/workspaces/${wsId}/changes`;

check("sharing before a repo is linked is refused", (await call(changes, { token: mate.token, method: "POST", body: share() })).status === 409);
const notOwner = await call(`/api/workspaces/${wsId}`, { token: mate.token, method: "PATCH", body: { repoUrl: "git@x:y/z.git" } });
check("only the owner can link the repo", notOwner.status === 403);
await call(`/api/workspaces/${wsId}`, {
  token: owner.token,
  method: "PATCH",
  body: { repoUrl: "https://someone:hunter2@capstone.cs.utah.edu/ensemble/ensembleai.git", baseBranch: "main" },
});
const linked = (await call(`/api/workspaces/${wsId}`, { token: owner.token })).json.workspace;
check(
  "the link is stored normalized, without the credentials in a pasted URL",
  linked.repoUrl === "capstone.cs.utah.edu/ensemble/ensembleai" && linked.baseBranch === "main",
  JSON.stringify({ repoUrl: linked.repoUrl, baseBranch: linked.baseBranch })
);
const events = async () => (await call(`/api/workspaces/${wsId}/events`, { token: owner.token })).json.events;
check("linking is logged in Activity", (await events()).some((e) => e.type === "repo.linked" && !JSON.stringify(e).includes("hunter2")));

/* 2. A work session: created once, then updated in place. */
const first = await call(changes, { token: mate.token, method: "POST", body: share() });
check("a first share starts a work session (201)", first.status === 201 && first.json.status === "created", JSON.stringify(first.json));
const sessionId = first.json.snapshotId;
const sameHash = `hash-${hashes}`;
const again = await call(changes, { token: mate.token, method: "POST", body: share({ diffHash: sameHash }) });
check("the same diff again writes nothing", again.status === 200 && again.json.status === "unchanged");
const tooSoon = await call(changes, { token: mate.token, method: "POST", body: share() });
check("a new diff too soon is rate limited (429), with when to retry", tooSoon.status === 429 && tooSoon.json.retryAfterMs > 0);
const wrongRepo = await call(changes, { token: mate.token, method: "POST", body: share({ repoUrl: "git@github.com:someone/else.git" }) });
check("a clone of another repo is refused", wrongRepo.status === 409);
const big = await call(changes, { token: mate.token, method: "POST", body: share({ patch: "x".repeat(1024 * 1024 + 1) }) });
check("a diff over 1 MB is refused (413)", big.status === 413);
const huge = await call(changes, { token: mate.token, method: "POST", body: JSON.stringify(share({ patch: "x".repeat(2_500_000) })) });
check("a body over the server's 2 MB limit is a 413, not a 500", huge.status === 413, `status ${huge.status}`);

await wait(MIN + 200);
const twoFiles = [
  { path: "src/a.ts", added: 2, removed: 1, hash: "a-1", full: true },
  { path: "src/b.ts", added: 5, removed: 0, hash: "b-1" },
];
const update = await call(changes, { token: mate.token, method: "POST", body: share({ files: twoFiles }) });
check(
  "a change within the session updates the same row",
  update.status === 200 && update.json.status === "updated" && update.json.snapshotId === sessionId,
  JSON.stringify(update.json)
);
const changeEvents = async () => (await events()).filter((e) => e.type === "code.changed");
check("the session has exactly one Activity entry", (await changeEvents()).length === 1);

/* 3. NEW markers: per viewer, per session. */
const list = async (token = owner.token) => (await call(changes, { token })).json.changes;
let mine = (await list()).filter((c) => c.person.id === mate.id);
check(
  "the list shows the session, its sharer and counts, all files NEW to someone who hasn't looked",
  mine.length === 1 && mine[0].person.name === "Mate" && mine[0].agent === null && mine[0].fileCount === 2 && mine[0].added === 7 && mine[0].newFiles === 2,
  JSON.stringify(mine[0])
);
check("the list carries no code", !JSON.stringify(await list()).includes(CODE));
const opened = (await call(`${changes}/${sessionId}`, { token: owner.token })).json.change;
check("opening a session returns its patch and files", opened?.patch.includes(CODE) && opened.files.every((f) => f.new === true));
check(
  "it keeps which files were shared whole, so the page can offer the whole file",
  opened?.files.find((f) => f.path === "src/a.ts")?.full === true && opened?.files.find((f) => f.path === "src/b.ts")?.full === undefined
);
await call(`${changes}/${sessionId}/seen`, { token: owner.token, method: "POST" });
check("after looking, nothing is NEW for that viewer", (await list()).find((c) => c.id === sessionId)?.newFiles === 0);
check("but it is still all NEW for someone who hasn't looked", (await list(third.token)).find((c) => c.id === sessionId)?.newFiles === 2);
check(
  "your own work is never NEW to you",
  (await list(mate.token)).find((c) => c.id === sessionId)?.newFiles === 0 &&
    (await call(`${changes}/${sessionId}`, { token: mate.token })).json.change.files.every((f) => f.new === false)
);

await wait(MIN + 200);
const bChanged = [twoFiles[0], { ...twoFiles[1], added: 6, hash: "b-2" }];
await call(changes, { token: mate.token, method: "POST", body: share({ files: bChanged }) });
check("only the file that changed since is NEW again", (await list()).find((c) => c.id === sessionId)?.newFiles === 1);

/* 4. After a quiet gap, a new session and a second Activity entry. */
await wait(GAP + 300);
const second = await call(changes, { token: mate.token, method: "POST", body: share() });
check("a change after the quiet gap starts a new session", second.status === 201 && second.json.snapshotId !== sessionId);
check("which adds a second Activity entry", (await changeEvents()).length === 2);
const logged = JSON.stringify(await changeEvents());
check("Activity entries hold counts only: no code and no file paths", !logged.includes(CODE) && !logged.includes("src/a.ts"));

/* 5. An agent's share is credited to the agent and its owner. */
const agentToken = (
  await call(`/api/workspaces/${wsId}/agents`, { token: owner.token, method: "POST", body: { name: "Owner's Claude", scopes: ["read", "propose"] } })
).json.token;
const agentShare = await call("/api/agent/changes", { token: agentToken, method: "POST", body: share({ cloneId: "clone-0000-agent", via: "mcp" }) });
check("an agent can share through the agent API", agentShare.status === 201, JSON.stringify(agentShare.json));
const agentSession = (await list()).find((c) => c.id === agentShare.json.snapshotId);
check("its session names the agent and its owner", agentSession?.agent?.name === "Owner's Claude" && agentSession?.person.id === owner.id);
check("its Activity entry is attributed to the agent", (await changeEvents()).some((e) => e.actor.kind === "agent" && e.actor.name === "Owner's Claude"));

/* 6. The export has a summary, never code. */
const exported = JSON.stringify((await call(`/api/workspaces/${wsId}/export`, { token: mate.token })).json);
check("the export summarizes who changed which files", exported.includes('"codeChanges"') && exported.includes("src/b.ts"));
check("the export contains no code", !exported.includes(CODE));

/* 6b. Each member can pick the color their shared code shows in. */
const color = (token, hue) => call(`/api/workspaces/${wsId}/code-color`, { token, method: "PUT", body: { hue } });
const hueOf = async (userId) => (await call(`/api/workspaces/${wsId}`, { token: owner.token })).json.workspace.members.find((m) => m.id === userId)?.codeHue;
check("a member can pick a color", (await color(mate.token, 260)).status === 200 && (await hueOf(mate.id)) === 260);
check("nobody else in the workspace can pick the same one (409)", (await color(third.token, 260)).status === 409 && (await hueOf(third.id)) === null);
check("a hue off the wheel is refused (400)", (await color(third.token, 400)).status === 400);
check("picking null goes back to the join-order color", (await color(mate.token, null)).status === 200 && (await hueOf(mate.id)) === null);
check("and frees the color for someone else", (await color(third.token, 260)).status === 200 && (await hueOf(third.id)) === 260);

/* 7. Stopping sharing deletes immediately. */
const stopped = await call(changes, { token: mate.token, method: "DELETE" });
check("stopping sharing deletes that person's sessions", stopped.json.removed === 2, JSON.stringify(stopped.json));
check("they're gone from the list", !(await list()).some((c) => c.person.id === mate.id));
check("and can't be opened", (await call(`${changes}/${sessionId}`, { token: owner.token })).status === 404);
check(
  "and are gone from the database, with their seen marks",
  (await count("SELECT count(*) AS n FROM code_snapshots WHERE user_id = $1", [mate.id])) === 0 &&
    (await count("SELECT count(*) AS n FROM code_views WHERE snapshot_id = $1", [sessionId])) === 0
);

/* 8. Revoking the agent removes what it shared. */
const agentId = agentSession?.agent?.id;
await call(`/api/workspaces/${wsId}/agents/${agentId}`, { token: owner.token, method: "DELETE" });
check("revoking an agent deletes its shared code", (await count("SELECT count(*) AS n FROM code_snapshots WHERE agent_id = $1", [agentId])) === 0);

/* 8b. Viewers can't share; a member who is removed takes their shared code with them. */
const thirdShare = (extra = {}) => ({ token: third.token, method: "POST", body: share({ cloneId: "clone-0000-third", ...extra }) });
check("a member can share", (await call(changes, thirdShare())).status === 201);
const members = `/api/workspaces/${wsId}/members/${third.id}`;
await call(members, { token: owner.token, method: "PATCH", body: { role: "viewer" } });
await wait(MIN + 200);
check("a viewer can't share", (await call(changes, thirdShare({ diffHash: "viewer-try" }))).status === 403);
check("but can still read what's shared", (await call(changes, { token: third.token })).status === 200);
check("a viewer has no code to color, so can't pick one", (await color(third.token, 50)).status === 403);
await call(members, { token: owner.token, method: "DELETE" });
check(
  "removing a member deletes what they shared, and their seen marks",
  (await count("SELECT count(*) AS n FROM code_snapshots WHERE user_id = $1", [third.id])) === 0 &&
    (await count("SELECT count(*) AS n FROM code_views WHERE user_id = $1", [third.id])) === 0
);

/* 9. Deleting an account or the workspace removes the rest. */
await wait(MIN + 200);
await call(changes, { token: mate.token, method: "POST", body: share() });
await call("/api/auth/me", { token: mate.token, method: "DELETE", body: { password: "password123" } });
check("deleting an account deletes its shared code", (await count("SELECT count(*) AS n FROM code_snapshots WHERE user_id = $1", [mate.id])) === 0);

await call(changes, { token: owner.token, method: "POST", body: share({ cloneId: "clone-0000-owner" }) });
await call(`${changes}/${(await list())[0]?.id}/seen`, { token: owner.token, method: "POST" });
await call(`/api/workspaces/${wsId}`, { token: owner.token, method: "DELETE" });
check(
  "deleting the workspace deletes all of its shared code and seen marks",
  (await count("SELECT count(*) AS n FROM code_snapshots WHERE workspace_id = $1", [wsId])) === 0 &&
    (await count("SELECT count(*) AS n FROM code_views WHERE workspace_id = $1", [wsId])) === 0
);

await db.end();
console.log(`\n${failures === 0 ? "All shared-code checks passed." : `${failures} shared-code check(s) FAILED.`}\n`);
process.exit(failures ? 1 : 0);
