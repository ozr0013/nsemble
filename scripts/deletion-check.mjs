/**
 * Database-level checks for deletion: what the API alone can't show. It makes
 * its own users and workspaces, so it runs against any throwaway database,
 * before or after the smoke test. `npm run check` runs it in the e2e stage.
 *
 *   WAM_URL=http://127.0.0.1:4100 DATABASE_URL=postgres://… JWT_SECRET=… node scripts/deletion-check.mjs
 *
 * JWT_SECRET must be the running server's (it forges a token for a deleted
 * user). Never point DATABASE_URL at a real database: this reads every table.
 */
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import pg from "pg";
import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as encoding from "lib0/encoding";

const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const WS_BASE = BASE.replace(/^http/, "ws");
const { DATABASE_URL, JWT_SECRET } = process.env;
if (!DATABASE_URL || !JWT_SECRET) {
  console.error("deletion-check needs DATABASE_URL and JWT_SECRET (the running server's).");
  process.exit(2);
}

const db = new pg.Pool({ connectionString: DATABASE_URL });
const rows = async (text, params = []) => (await db.query(text, params)).rows;
const count = async (text, params = []) => Number((await rows(text, params))[0].n);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (promise, ms) => Promise.race([promise, wait(ms).then(() => "timeout")]);

let failures = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures++;
}

async function call(path, { token, method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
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
  const email = `${name.toLowerCase()}+${stamp}@wam.test`;
  const { json } = await call("/api/auth/register", { method: "POST", body: { email, password: "password123", name } });
  return { token: json.token, id: json.user.id, email };
}

/**
 * Opens a socket as `token` and resolves once it is open, with a promise of its
 * close code. The token goes as a subprotocol, as browsers send it: the server
 * refuses credentials in the URL.
 */
function openSocket(path, token) {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(`${WS_BASE}${path}`, ["wam.auth", token]);
    const closed = new Promise((r) => sock.addEventListener("close", (e) => r(e.code)));
    sock.addEventListener("open", () => resolve({ sock, closed }));
    sock.addEventListener("error", () => reject(new Error(`could not open ${path}`)));
  });
}

/** One Yjs edit over a doc socket, the way a browser sends a keystroke. */
function sendEdit(sock, text) {
  const local = new Y.Doc();
  local.getText("content").insert(0, text);
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, 0); // MSG_SYNC
  syncProtocol.writeUpdate(enc, Y.encodeStateAsUpdate(local));
  sock.send(encoding.toUint8Array(enc));
}

console.log(`\nDeletion checks against ${BASE} and the database\n`);

/* 1. Deleting an account leaves no trace of it anywhere in the database. */
const marker = `Probe${stamp}`; // the deleted user's name; searched for afterwards
const probe = await register(marker);
const mate = await register("Teammate");
await call("/api/auth/login", { method: "POST", body: { email: probe.email, password: "wrong-password" } });

await call("/api/workspaces", { token: probe.token, method: "POST", body: { name: "Solo" } });
const shared = (await call("/api/workspaces", { token: probe.token, method: "POST", body: { name: "Shared" } })).json.workspace.id;
await join(shared, probe.token, mate.token);
const theirs = (await call("/api/workspaces", { token: mate.token, method: "POST", body: { name: "Theirs" } })).json.workspace.id;
await join(theirs, mate.token, probe.token); // member.joined names the probe

const agent = await call(`/api/workspaces/${shared}/agents`, {
  token: probe.token,
  method: "POST",
  body: { name: `${marker}'s agent`, scopes: ["read", "propose"] },
});
const agentToken = agent.json.token;
const say = (token, text) =>
  fetch(`${BASE}/api/agent/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ text }),
  });
await say(agentToken, "Starting on the parser."); // agent.connected + message.posted
await call(`/api/workspaces/${shared}/messages`, {
  token: mate.token,
  method: "POST",
  body: { text: "Go ahead.", toAgentId: agent.json.agent.id }, // toAgentName copies the agent's name
});
const proposed = await fetch(`${BASE}/api/agent/proposals`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${agentToken}` },
  body: JSON.stringify({ title: "Parser notes", action: { kind: "doc.append", docKey: "notes", content: "Parsed." } }),
}).then((r) => r.json());
await call(`/api/workspaces/${shared}/proposals/${proposed.proposal.id}/approve`, { token: probe.token, method: "POST" });

const events = await openSocket(`/ws/events?workspace=${shared}`, probe.token); // opens a presence session
const docSock = await openSocket(`/ws/doc?workspace=${shared}&doc=notes`, probe.token);
await wait(300);

const gone = await call("/api/auth/me", { token: probe.token, method: "DELETE", body: { password: "password123" } });
check(
  "the account is deleted: one solo workspace removed, two shared ones left",
  gone.status === 200 && gone.json.deletedWorkspaces === 1 && gone.json.leftWorkspaces === 2,
  JSON.stringify(gone.json)
);
check("its open event socket is hung up with 4403", (await within(events.closed, 3000)) === 4403);
check("its open doc socket is hung up with 4403", (await within(docSock.closed, 3000)) === 4403);

const textColumns = await rows(
  "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND data_type = 'text'"
);
const hits = [];
for (const { table_name, column_name } of textColumns) {
  const n = await count(`SELECT count(*) AS n FROM "${table_name}" WHERE lower("${column_name}") LIKE $1`, [
    `%${marker.toLowerCase()}%`,
  ]);
  if (n) hits.push(`${table_name}.${column_name}: ${n}`);
}
check("its name and email appear in no text column of any table", hits.length === 0, hits.join("; "));
for (const [table, column] of [["sessions", "user_id"], ["activity", "user_id"], ["agents", "owner_id"], ["memberships", "user_id"]]) {
  check(`no ${table} rows remain for it`, (await count(`SELECT count(*) AS n FROM ${table} WHERE ${column} = $1`, [probe.id])) === 0);
}
const owners = (await call(`/api/workspaces/${shared}`, { token: mate.token })).json.workspace?.members ?? [];
check("the shared workspace it owned passed to the teammate", owners.length === 1 && owners[0].role === "owner");

/* 2. A doc save already waiting when its workspace is deleted writes nothing back. */
const owner = await register("Owner");
const doomed = (await call("/api/workspaces", { token: owner.token, method: "POST", body: { name: "Doomed" } })).json.workspace.id;
// A doc key with no row yet, so the save takes the guarded insert path.
const editor = await openSocket(`/ws/doc?workspace=${doomed}&doc=scratch`, owner.token);
sendEdit(editor.sock, "SECRET-DRAFT");
await wait(100); // the edit has landed; its 400 ms save is still pending
const deleted = await call(`/api/workspaces/${doomed}`, { token: owner.token, method: "DELETE" });
check("a workspace is deleted while a doc save is pending", deleted.status === 200, JSON.stringify(deleted.json));
check("its editing socket is hung up with 4404", (await within(editor.closed, 3000)) === 4404);
await wait(1200); // past the save timer and the save the socket's close triggers
check("no doc row came back for it", (await count("SELECT count(*) AS n FROM docs WHERE workspace_id = $1", [doomed])) === 0);
check(
  "the unsaved text was never written anywhere",
  (await count("SELECT count(*) AS n FROM docs WHERE text LIKE $1", ["%SECRET-DRAFT%"])) === 0
);

/* 3. A correctly signed session for an account that no longer exists is refused. */
const ghost = jwt.sign({ sub: randomUUID(), email: "ghost@wam.test", name: "Ghost" }, JWT_SECRET, { expiresIn: "1h" });
check("a valid token for a missing user gets 401", (await call("/api/auth/me", { token: ghost })).status === 401);
check("a real user's token still works", (await call("/api/auth/me", { token: owner.token })).status === 200);

/* 4. Across everything this database has seen, nothing points at deleted rows. */
for (const table of ["events", "proposals", "docs", "agents", "memberships", "sessions", "code_snapshots", "code_views"]) {
  const n = await count(
    `SELECT count(*) AS n FROM ${table} WHERE workspace_id IS NOT NULL AND workspace_id NOT IN (SELECT id FROM workspaces)`
  );
  check(`no ${table} rows outlive their workspace`, n === 0, `${n} left`);
}

await db.end();
console.log(`\n${failures === 0 ? "All deletion checks passed." : `${failures} deletion check(s) FAILED.`}\n`);
process.exit(failures ? 1 : 0);
