/**
 * End-to-end smoke test.
 *
 * Drives the product the way a real session goes: two humans open a workspace,
 * one attaches an agent, the agent reads context and proposes a write, the
 * write is confirmed NOT to have landed, a teammate approves it, and the
 * change is confirmed to be in the shared doc and the event log — with the
 * agent's attribution intact. Then a second proposal is rejected and the doc
 * is confirmed unchanged. A member exports the workspace, and the copy is
 * checked for completeness and for secrets. Then the owner deletes it, and its
 * sockets, agent tokens and rows are confirmed gone. Last, a user deletes
 * their account: their solo workspace goes, the shared one passes to a
 * teammate, and their name is confirmed gone from its log.
 *
 *   npm start          # in one shell
 *   npm run smoke      # in another
 */
import { spawnSync } from "node:child_process";
import dotenv from "dotenv";
import pg from "pg";

dotenv.config();
const BASE = process.env.WAM_URL ?? "http://localhost:4000";

let failures = 0;
function check(label, condition, detail = "") {
  const mark = condition ? "  ok  " : " FAIL ";
  if (!condition) failures++;
  console.log(`${mark} ${label}${detail && !condition ? `\n        ${detail}` : ""}`);
}

async function call(path, { token, agentToken, method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(agentToken ? { authorization: `Bearer ${agentToken}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, headers: res.headers };
}

const unique = Date.now();
const omar = { email: `omar+${unique}@wam.test`, password: "password123", name: "Omar" };
const hernan = { email: `hernan+${unique}@wam.test`, password: "password123", name: "Hernan" };

console.log(`\nWAM smoke test against ${BASE}\n`);

/* 1. accounts */
const reg1 = await call("/api/auth/register", { method: "POST", body: omar });
check("register first user", reg1.status === 200 && !!reg1.json.token, JSON.stringify(reg1.json));
const reg2 = await call("/api/auth/register", { method: "POST", body: hernan });
check("register second user", reg2.status === 200);
const omarToken = reg1.json.token;
const hernanToken = reg2.json.token;

const dupe = await call("/api/auth/register", { method: "POST", body: omar });
check("duplicate email is rejected", dupe.status === 409);

const badLogin = await call("/api/auth/login", {
  method: "POST",
  body: { email: omar.email, password: "wrongpassword" },
});
check("wrong password is rejected", badLogin.status === 401);

/* 2. workspace */
const created = await call("/api/workspaces", {
  token: omarToken,
  method: "POST",
  body: { name: "Smoke session", goal: "Prove the approval gate holds." },
});
check("create workspace", created.status === 200, JSON.stringify(created.json));
const wsId = created.json.workspace.id;

const outsider = await call(`/api/workspaces/${wsId}`, { token: hernanToken });
check("non-member cannot read the workspace", outsider.status === 403);

const joined = await call(`/api/workspaces/${wsId}/join`, { token: hernanToken, method: "POST" });
check("teammate joins", joined.status === 200);

const detail = await call(`/api/workspaces/${wsId}`, { token: hernanToken });
check("member can now read the workspace", detail.status === 200);
check("both members are listed", detail.json.workspace?.members?.length === 2);

/* 3. attach an agent */
const agentRes = await call(`/api/workspaces/${wsId}/agents`, {
  token: omarToken,
  method: "POST",
  body: { name: "Omar's Claude", scopes: ["read", "propose"] },
});
check("attach agent", agentRes.status === 200 && !!agentRes.json.token);
const agentToken = agentRes.json.token;

const badAgent = await call("/api/agent/context", { agentToken: "wam_not_a_real_token" });
check("bogus agent token is rejected", badAgent.status === 401);

const listed = await call(`/api/workspaces/${wsId}`, { token: omarToken });
check(
  "the token is never returned again, only its prefix",
  !JSON.stringify(listed.json).includes(agentToken) &&
    listed.json.workspace?.agents?.[0]?.tokenPrefix === agentToken.slice(0, 8)
);

// Reads the database directly, so it needs the same DATABASE_URL as the server.
if (process.env.DATABASE_URL) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  const { rows } = await client.query(
    "SELECT count(*)::int AS n FROM agents WHERE agents::text LIKE '%' || $1 || '%'",
    [agentToken]
  );
  const stored = await client.query("SELECT token_hash FROM agents WHERE token_prefix = $1", [agentToken.slice(0, 8)]);
  await client.end();
  check("the raw token appears nowhere in the agents table", rows[0].n === 0);
  check("the agents table holds a SHA-256 hash of it", /^[0-9a-f]{64}$/.test(stored.rows[0]?.token_hash ?? ""));
} else {
  console.log("  skip  raw token check: set DATABASE_URL to run it");
}

/* 4. the agent orients itself */
const ctx = await call("/api/agent/context", { agentToken });
check("agent reads context", ctx.status === 200, JSON.stringify(ctx.json));
check("context carries the goal", ctx.json.workspace?.goal?.includes("approval gate"));
check("context lists both members", ctx.json.members?.length === 2);

await call("/api/agent/messages", {
  agentToken,
  method: "POST",
  body: { text: "Looking at the revision-3 render path now." },
});

/* 5. propose — and confirm nothing was written */
const docBefore = (await call("/api/agent/doc", { agentToken })).json.text;
const proposal = await call("/api/agent/proposals", {
  agentToken,
  method: "POST",
  body: {
    title: "Add the root-cause note",
    rationale: "Found the null viewport in the third revision.",
    action: { kind: "doc.append", docKey: "notes", content: "Root cause: viewport is null on rev 3." },
  },
});
check("agent can propose", proposal.status === 200);

const docAfterPropose = (await call("/api/agent/doc", { agentToken })).json.text;
check("APPROVAL GATE: proposal did not touch the doc", docAfterPropose === docBefore, {
  before: docBefore,
  after: docAfterPropose,
});

const directWrite = await call("/api/agent/doc", {
  agentToken,
  method: "POST",
  body: { kind: "doc.append", docKey: "notes", content: "sneaking this in" },
});
check("APPROVAL GATE: agent without write scope cannot write directly", directWrite.status === 403);

/* 6. a human approves */
const pending = await call(`/api/workspaces/${wsId}/proposals`, { token: hernanToken });
const target = pending.json.proposals.find((p) => p.status === "pending");
check("proposal is visible to the teammate", !!target);
check("proposal is attributed to the agent", target?.agent?.name === "Omar's Claude");

const approved = await call(`/api/workspaces/${wsId}/proposals/${target.id}/approve`, {
  token: hernanToken,
  method: "POST",
});
check("teammate approves", approved.status === 200);
check(
  "approved write landed in the shared doc",
  approved.json.doc?.includes("Root cause: viewport is null on rev 3."),
  approved.json.doc
);

const reApprove = await call(`/api/workspaces/${wsId}/proposals/${target.id}/approve`, {
  token: hernanToken,
  method: "POST",
});
check("a decided proposal cannot be decided twice", reApprove.status === 409);

/* 7. a human rejects */
const second = await call("/api/agent/proposals", {
  agentToken,
  method: "POST",
  body: {
    title: "Rewrite the whole doc",
    action: { kind: "doc.replace", docKey: "notes", content: "WIPED" },
  },
});
await call(`/api/workspaces/${wsId}/proposals/${second.json.proposal.id}/reject`, {
  token: omarToken,
  method: "POST",
});
const docAfterReject = (await call("/api/agent/doc", { agentToken })).json.text;
check("APPROVAL GATE: rejected proposal left the doc alone", docAfterReject !== "WIPED", docAfterReject);

/* 8. the log */
const log = await call(`/api/workspaces/${wsId}/events`, { token: omarToken });
const evs = log.json.events;
const seqs = evs.map((e) => e.seq);
check("event log is gapless and ordered", seqs.every((s, i) => s === i), seqs.join(","));
check(
  "log records the proposal, the approval, the rejection and the write",
  ["proposal.created", "proposal.approved", "proposal.rejected", "doc.updated"].every((t) =>
    evs.some((e) => e.type === t)
  ),
  evs.map((e) => e.type).join(", ")
);
check(
  "agent actions are attributed to the agent, not the human",
  evs.some((e) => e.type === "proposal.created" && e.actor.kind === "agent")
);
check(
  "human actions are attributed to the human",
  evs.some((e) => e.type === "member.joined" && e.actor.kind === "user")
);

const since = await call(`/api/workspaces/${wsId}/events?since=${seqs[2]}`, { token: omarToken });
check("log can be replayed from a sequence number", since.json.events[0]?.seq === seqs[3]);

/* 9. export */
const exported = await call(`/api/workspaces/${wsId}/export`, { token: hernanToken });
const bundle = exported.json;
check("a member can export the workspace", exported.status === 200 && bundle.format === "nsemble.workspace-export");
check("the export downloads as a file", exported.headers.get("content-disposition")?.startsWith("attachment"));
check(
  "the export holds the whole log",
  bundle.events?.length === evs.length && bundle.events.every((e, i) => e.seq === i),
  `${bundle.events?.length} of ${evs.length}`
);
check(
  "the export holds the doc, proposals, members and agents",
  bundle.docs?.some((d) => d.text.includes("Root cause: viewport is null on rev 3.")) &&
    bundle.proposals?.length === 2 &&
    bundle.members?.length === 2 &&
    bundle.agents?.length === 1
);
const rawExport = JSON.stringify(bundle);
check(
  "the export never contains agent tokens or password hashes",
  !rawExport.includes(agentToken) && !/"token"\s*:/.test(rawExport) && !/\$2[aby]\$/.test(rawExport)
);
const afterExport = await call(`/api/workspaces/${wsId}/events?since=${seqs[seqs.length - 1]}`, { token: omarToken });
check(
  "the export is recorded in the timeline",
  afterExport.json.events?.some((e) => e.type === "workspace.exported" && e.actor.name === hernan.name)
);
const stranger = await call("/api/auth/register", {
  method: "POST",
  body: { email: `stranger+${unique}@wam.test`, password: "password123", name: "Stranger" },
});
const strangerExport = await call(`/api/workspaces/${wsId}/export`, { token: stranger.json.token });
check("a non-member cannot export it", strangerExport.status === 403);

/* 10. revocation */
await call(`/api/workspaces/${wsId}/agents/${agentRes.json.agent.id}`, {
  token: omarToken,
  method: "DELETE",
});
const afterRevoke = await call("/api/agent/context", { agentToken });
check("revoked agent token stops working", afterRevoke.status === 401);

/* 11. deleting the workspace */

/** Opens a websocket and records its JSON messages and the code it closes with. */
function openSocket(path, credential) {
  return new Promise((resolve, reject) => {
    const sock = new WebSocket(`${BASE.replace(/^http/, "ws")}${path}`, credential ? ["wam.auth", credential] : []);
    const messages = [];
    const closed = new Promise((r) => sock.addEventListener("close", (e) => r(e.code)));
    sock.addEventListener("message", (e) => {
      if (typeof e.data === "string") messages.push(JSON.parse(e.data));
    });
    sock.addEventListener("open", () => resolve({ messages, closed }));
    sock.addEventListener("error", () => reject(new Error(`could not open ${path}`)));
  });
}
const within = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(() => r("timeout"), ms))]);

const lastAgent = await call(`/api/workspaces/${wsId}/agents`, {
  token: omarToken,
  method: "POST",
  body: { name: "Agent attached before deletion", scopes: ["read", "propose"] },
});
const lastAgentToken = lastAgent.json.token;
const refused = (path, credential) => openSocket(path, credential).then(() => false, () => true);
check(
  "a websocket with no credential is refused",
  await refused(`/ws/events?workspace=${wsId}`)
);
check(
  "a credential in the websocket URL is ignored",
  await refused(`/ws/events?workspace=${wsId}&token=${encodeURIComponent(omarToken)}`)
);
check(
  "a websocket with a bad credential is refused",
  await refused(`/ws/events?workspace=${wsId}`, "not-a-token")
);

const eventSocket = await openSocket(`/ws/events?workspace=${wsId}`, hernanToken);
const docSocket = await openSocket(`/ws/doc?workspace=${wsId}&doc=notes`, omarToken);

const memberDelete = await call(`/api/workspaces/${wsId}`, { token: hernanToken, method: "DELETE" });
check("a member who is not the owner cannot delete the workspace", memberDelete.status === 403);

const ownerDelete = await call(`/api/workspaces/${wsId}`, { token: omarToken, method: "DELETE" });
check("the owner deletes the workspace", ownerDelete.status === 200, JSON.stringify(ownerDelete.json));

const eventClose = await within(eventSocket.closed, 2000);
check(
  "open event sockets are told, then hung up",
  eventClose === 4404 && eventSocket.messages.some((m) => m.type === "workspace.deleted"),
  `close code ${eventClose}`
);
const docClose = await within(docSocket.closed, 2000);
check("open doc sockets are hung up", docClose === 4404, `close code ${docClose}`);

const rejoin = await call(`/api/workspaces/${wsId}/join`, { token: hernanToken, method: "POST" });
check("the deleted workspace no longer exists", rejoin.status === 404, `status ${rejoin.status}`);
const ownerList = await call("/api/workspaces", { token: omarToken });
check("it is gone from the owner's list", !ownerList.json.workspaces?.some((w) => w.id === wsId));
const deadAgent = await call("/api/agent/context", { agentToken: lastAgentToken });
check("its agent tokens stop working", deadAgent.status === 401);

/* 12. deleting an account */

// Omar owns one workspace alone and one shared with Hernan. In the shared one
// his agent posts and proposes, Hernan messages the agent by name, and Omar
// approves, so every event type that copies a name gets exercised.
const solo = await call("/api/workspaces", { token: omarToken, method: "POST", body: { name: "Solo notes" } });
const soloId = solo.json.workspace.id;
const team = await call("/api/workspaces", { token: omarToken, method: "POST", body: { name: "Team session" } });
const teamId = team.json.workspace.id;
await call(`/api/workspaces/${teamId}/join`, { token: hernanToken, method: "POST" });

const teamAgent = await call(`/api/workspaces/${teamId}/agents`, {
  token: omarToken,
  method: "POST",
  body: { name: `${omar.name}'s Claude`, scopes: ["read", "propose"] },
});
const teamAgentToken = teamAgent.json.token;
await call("/api/agent/messages", { agentToken: teamAgentToken, method: "POST", body: { text: "Checking the build." } });
await call(`/api/workspaces/${teamId}/messages`, {
  token: hernanToken,
  method: "POST",
  body: { text: "Thanks, keep going.", toAgentId: teamAgent.json.agent.id },
});
const teamProposal = await call("/api/agent/proposals", {
  agentToken: teamAgentToken,
  method: "POST",
  body: { title: "Note the fix", action: { kind: "doc.append", docKey: "notes", content: "Fixed." } },
});
await call(`/api/workspaces/${teamId}/proposals/${teamProposal.json.proposal.id}/approve`, { token: omarToken, method: "POST" });
await call(`/api/workspaces/${teamId}/messages`, { token: omarToken, method: "POST", body: { text: "Shipping it." } });

const omarSocket = await openSocket(`/ws/events?workspace=${teamId}`, omarToken);
const hernanSocket = await openSocket(`/ws/events?workspace=${teamId}`, hernanToken);

const wrongPassword = await call("/api/auth/me", { token: omarToken, method: "DELETE", body: { password: "not-my-password" } });
check("account deletion needs the right password", wrongPassword.status === 403);

const gone = await call("/api/auth/me", { token: omarToken, method: "DELETE", body: { password: omar.password } });
check(
  "a user deletes their account",
  gone.status === 200 && gone.json.deletedWorkspaces === 1 && gone.json.leftWorkspaces === 1,
  JSON.stringify(gone.json)
);
check("their session token stops working", (await call("/api/auth/me", { token: omarToken })).status === 401);
const reLogin = await call("/api/auth/login", { method: "POST", body: { email: omar.email, password: omar.password } });
check("they can no longer sign in", reLogin.status === 401);
check("their agents' tokens stop working", (await call("/api/agent/context", { agentToken: teamAgentToken })).status === 401);
const omarClose = await within(omarSocket.closed, 2000);
check("their open sockets are hung up", omarClose === 4403, `close code ${omarClose}`);
const soloJoin = await call(`/api/workspaces/${soloId}/join`, { token: hernanToken, method: "POST" });
check("the workspace only they were in is deleted", soloJoin.status === 404);

const after = await call(`/api/workspaces/${teamId}`, { token: hernanToken });
check("the shared workspace carries on for the team", after.status === 200);
check(
  "ownership passes to the remaining member",
  after.json.workspace?.members?.length === 1 && after.json.workspace.members[0].role === "owner",
  JSON.stringify(after.json.workspace?.members)
);

const teamLog = (await call(`/api/workspaces/${teamId}/events`, { token: hernanToken })).json.events;
const teamProposals = (await call(`/api/workspaces/${teamId}/proposals`, { token: hernanToken })).json.proposals;
check("the shared log stays gapless", teamLog.every((e, i) => e.seq === i), teamLog.map((e) => e.seq).join(","));
check(
  "their activity stays, shown as a deleted user",
  teamLog.some((e) => e.type === "message.posted" && e.actor.name === "Deleted user" && e.payload.text === "Shipping it.") &&
    teamProposals[0]?.agent?.name === "Deleted agent"
);
const leftovers = JSON.stringify([teamLog, teamProposals]);
check(
  "their name appears nowhere in the shared log or proposals",
  !leftovers.includes(omar.name),
  leftovers.match(new RegExp(`.{60}${omar.name}.{60}`))?.[0]
);
check(
  "the team is told who left and who owns it now",
  teamLog.some((e) => e.type === "member.left" && e.payload.newOwnerName === hernan.name)
);
await new Promise((r) => setTimeout(r, 200));
check(
  "teammates stay connected and never see the internal revoke message",
  hernanSocket.messages.some((m) => m.type === "event" && m.event.type === "member.left") &&
    !hernanSocket.messages.some((m) => m.type === "access.revoked")
);

/* 15. a server with no signing secret must not start */
if (process.env.DATABASE_URL) {
  const boot = (env) =>
    spawnSync("npx", ["tsx", "server/src/index.ts"], {
      env: { ...process.env, PORT: "0", ...env },
      encoding: "utf8",
      timeout: 30_000,
    });
  for (const [label, secret] of [["no JWT_SECRET", ""], ["the .env.example JWT_SECRET", "change-me-in-production"]]) {
    const run = boot({ JWT_SECRET: secret, NODE_ENV: "production" });
    check(
      `the server refuses to start with ${label}`,
      run.status !== 0 && run.stderr.includes("JWT_SECRET must be set"),
      `status ${run.status}: ${run.stderr.slice(-200)}`
    );
  }
}

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) FAILED.`}\n`);
process.exit(failures === 0 ? 0 : 1);
