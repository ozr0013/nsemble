/**
 * End-to-end smoke test.
 *
 * Drives the product the way a real session goes: two humans open a workspace,
 * one attaches an agent, the agent reads context and proposes a write, the
 * write is confirmed NOT to have landed, a teammate approves it, and the
 * change is confirmed to be in the shared doc and the event log — with the
 * agent's attribution intact. Then a second proposal is rejected and the doc
 * is confirmed unchanged.
 *
 *   npm start          # in one shell
 *   npm run smoke      # in another
 */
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
  return { status: res.status, json };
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

/* 9. revocation */
await call(`/api/workspaces/${wsId}/agents/${agentRes.json.agent.id}`, {
  token: omarToken,
  method: "DELETE",
});
const afterRevoke = await call("/api/agent/context", { agentToken });
check("revoked agent token stops working", afterRevoke.status === 401);

console.log(`\n${failures === 0 ? "All checks passed." : `${failures} check(s) FAILED.`}\n`);
process.exit(failures === 0 ? 0 : 1);
