/**
 * End-to-end check for a workspace's master agent: a member adds a model and
 * API key in the app, the server stores the key sealed and never shows it,
 * the coordinator runner the server started picks it up, and the master agent
 * speaks in the workspace. No real model is called: the master agent runs on
 * "Ollama", which here is a fake OpenAI-compatible server this script starts.
 *
 *   FAKE_MODEL_PORT=… WAM_URL=… DATABASE_URL=… node scripts/coordinator-check.mjs
 *
 * The server must have been started with OLLAMA_HOST=http://127.0.0.1:<FAKE_MODEL_PORT>
 * and COORDINATOR_RUNNER_PROVIDERS=ollama, so the runner never calls a real
 * provider with the made-up keys used here. `npm run check` does all of this.
 * Never point DATABASE_URL at a real database: this reads the coordinators table.
 */
import http from "node:http";
import pg from "pg";

const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const { DATABASE_URL, FAKE_MODEL_PORT } = process.env;
if (!DATABASE_URL || !FAKE_MODEL_PORT) {
  console.error("coordinator-check needs DATABASE_URL and FAKE_MODEL_PORT (see the header).");
  process.exit(2);
}

const db = new pg.Pool({ connectionString: DATABASE_URL });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let failures = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures++;
}

async function call(path, { token, method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
}

async function until(label, fn, ms = 30_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > deadline) return null;
    await wait(300);
  }
}

/* ----------------------------- the fake model ----------------------------- */

const SPOKEN = "Hello team, I'm the master agent (fake model).";
let modelCalls = 0;
const model = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    modelCalls++;
    const body = JSON.parse(raw || "{}");
    const last = body.messages?.at(-1);
    // First turn of a wake: say something through the real tool. After the tool result: stop.
    const message = last?.role === "user"
      ? { role: "assistant", content: "", tool_calls: [{ id: `call_${modelCalls}`, type: "function", function: { name: "wam_post_message", arguments: JSON.stringify({ text: SPOKEN }) } }] }
      : { role: "assistant", content: "Posted a hello." };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] }));
  });
});
await new Promise((r) => model.listen(Number(FAKE_MODEL_PORT), "127.0.0.1", r));

/* --------------------------------- people --------------------------------- */

const stamp = Date.now();
async function register(name) {
  const { json } = await call("/api/auth/register", {
    method: "POST",
    body: { email: `coord+${name.toLowerCase()}+${stamp}@wam.test`, password: "password123", name },
  });
  return json.token;
}
const owner = await register("Omar");
const member = await register("Luke");
const viewer = await register("Vera");
const outsider = await register("Olga");

const { json: made } = await call("/api/workspaces", { token: owner, method: "POST", body: { name: "Coordinator check" } });
const ws = made.workspace.id;
for (const [token, role] of [[member, "member"], [viewer, "viewer"]]) {
  const inv = await call(`/api/workspaces/${ws}/invites`, { token: owner, method: "POST", body: { role } });
  await call("/api/workspaces/join", { token, method: "POST", body: { token: inv.json.token } });
}

const path = `/api/workspaces/${ws}/coordinator`;
const ANTHROPIC_KEY = `sk-ant-api03-coordcheck${stamp}abcdefghijklmnopqrstuvwxyz`;
const OPENAI_KEY = `sk-proj-coordcheck${stamp}abcdefghijklmnopqrstuvwxyz`;

/* ------------------------------ who can do what ----------------------------- */

const empty = await call(path, { token: viewer });
check("a viewer can see the master agent isn't set up", empty.status === 200 && empty.json.configured === false);
check("Ollama is offered because the server has one", empty.json.providers?.some((p) => p.id === "ollama"));

check("an outsider can't see it", (await call(path, { token: outsider })).status === 403);
check("an outsider can't set it", (await call(path, { token: outsider, method: "PUT", body: { provider: "anthropic", apiKey: ANTHROPIC_KEY } })).status === 403);
check("a viewer can't set it", (await call(path, { token: viewer, method: "PUT", body: { provider: "anthropic", apiKey: ANTHROPIC_KEY } })).status === 403);
check("signed out, nothing", (await call(path)).status === 401);

const wrong = await call(path, { token: member, method: "PUT", body: { provider: "openai", apiKey: ANTHROPIC_KEY } });
check("another provider's key is refused, with the fix", wrong.status === 400 && /Anthropic/.test(wrong.json.error ?? ""), wrong.text);
check("a key is required for a keyed provider", (await call(path, { token: member, method: "PUT", body: { provider: "anthropic" } })).status === 400);
check("a model name can't carry anything else", (await call(path, { token: member, method: "PUT", body: { provider: "anthropic", apiKey: ANTHROPIC_KEY, model: "x; rm -rf /" } })).status === 400);
check("an unknown provider is refused", (await call(path, { token: member, method: "PUT", body: { provider: "evil", apiKey: ANTHROPIC_KEY } })).status === 400);

/* ------------------------------ the key is safe ----------------------------- */

const set = await call(path, { token: member, method: "PUT", body: { provider: "anthropic", apiKey: `  ANTHROPIC_API_KEY="${ANTHROPIC_KEY}"\n` } });
check("any member can add a key", set.status === 200 && set.json.configured === true, set.text);
check("the answer never contains the key", !set.text.includes(ANTHROPIC_KEY) && !set.text.includes(ANTHROPIC_KEY.slice(13, 30)));
check("it shows only the last four characters", set.json.keyHint === ANTHROPIC_KEY.slice(-4));
check("it says who added it", set.json.setBy?.name === "Luke");
check("the default model is filled in", set.json.model === "claude-sonnet-5");

const seenByViewer = await call(path, { token: viewer });
check("a viewer sees it is set up, but not the key", seenByViewer.json.configured && !seenByViewer.text.includes(ANTHROPIC_KEY));

const [row] = (await db.query("SELECT * FROM coordinators WHERE workspace_id = $1", [ws])).rows;
check("the key is stored sealed, not in plain text", row && !JSON.stringify(row).includes(ANTHROPIC_KEY) && row.key_sealed?.startsWith("v1."));
const agentId = set.json.agentId;
const [agent] = (await db.query("SELECT name, scopes, owner_id FROM agents WHERE id = $1", [agentId])).rows;
check("it joins as an agent named Coordinator, read + propose only", agent?.name === "Coordinator" && agent?.scopes === "read,propose");

const detail = await call(`/api/workspaces/${ws}`, { token: owner });
check("the workspace lists the Coordinator agent", detail.json.workspace.agents.some((a) => a.id === agentId));
check("the workspace detail doesn't leak the key", !detail.text.includes(ANTHROPIC_KEY));

const events = await call(`/api/workspaces/${ws}/events?since=-1`, { token: owner });
check("setting it up is logged", events.json.events.some((e) => e.type === "coordinator.configured" && e.actor.name === "Luke"));
check("the log never contains the key", !events.text.includes(ANTHROPIC_KEY) && !events.text.includes(ANTHROPIC_KEY.slice(-12)));
const exported = await call(`/api/workspaces/${ws}/export`, { token: owner });
check("an export doesn't contain the key", exported.status === 200 && !exported.text.includes(ANTHROPIC_KEY) && !exported.text.includes(row.key_sealed));

/* ------------------------------- the runner -------------------------------- */

check("the runner endpoint needs the runner secret", (await call("/api/runner/coordinators")).status === 401);
check("a member's session isn't the runner secret", (await call("/api/runner/coordinators", { token: owner })).status === 401);
check("an agent token isn't either", (await call("/api/runner/coordinators", { token: "wam_" + "0".repeat(48) })).status === 401);

/* ------------------------- replacing and changing it ------------------------ */

const replaced = await call(path, { token: owner, method: "PUT", body: { provider: "openai", apiKey: OPENAI_KEY } });
check("another member can replace the key", replaced.status === 200 && replaced.json.provider === "openai" && replaced.json.setBy?.name === "Omar");
check("replacing it keeps the same Coordinator agent", replaced.json.agentId === agentId);
const modelOnly = await call(path, { token: member, method: "PUT", body: { provider: "openai", model: "gpt-5-mini" } });
check("the model can change without pasting the key again", modelOnly.status === 200 && modelOnly.json.model === "gpt-5-mini" && modelOnly.json.keyHint === OPENAI_KEY.slice(-4));
check("...and the key stays its adder's", modelOnly.json.setBy?.name === "Omar");

/* ------------------------------ it actually runs ----------------------------- */

const ollama = await call(path, { token: member, method: "PUT", body: { provider: "ollama" } });
check("it can run on the server's own Ollama, with no key", ollama.status === 200 && ollama.json.keyHint === "");

const spoke = await until("the master agent speaks", async () => {
  const { json } = await call(`/api/workspaces/${ws}/events?since=-1`, { token: owner });
  return json.events?.find((e) => e.type === "message.posted" && e.actor.kind === "agent" && e.actor.id === agentId);
}, 45_000);
check("the runner starts it and it speaks in the workspace", Boolean(spoke), `model calls so far: ${modelCalls}`);
check("...as the Coordinator, with the model's words", spoke?.payload?.text === SPOKEN);
const running = await until("status running", async () => {
  const { json } = await call(path, { token: viewer });
  return json.status === "running" ? json : null;
}, 15_000);
check("the workspace shows it running", Boolean(running));

/* --------------------------------- turning off -------------------------------- */

check("a viewer can't turn it off", (await call(path, { token: viewer, method: "DELETE" })).status === 403);
const off = await call(path, { token: member, method: "DELETE" });
check("any member can turn it off", off.status === 200 && off.json.configured === false);
const [gone] = (await db.query("SELECT count(*)::int AS n FROM coordinators WHERE workspace_id = $1", [ws])).rows;
check("turning it off deletes the key", gone.n === 0);
const [revoked] = (await db.query("SELECT revoked_at FROM agents WHERE id = $1", [agentId])).rows;
check("...and revokes the Coordinator agent", Boolean(revoked?.revoked_at));
const callsAtOff = modelCalls;
await wait(4000);
check("it stops calling the model", modelCalls === callsAtOff, `${modelCalls - callsAtOff} calls after it was turned off`);

/* ----------------------- leaving takes your key with you ----------------------- */

await call(path, { token: member, method: "PUT", body: { provider: "anthropic", apiKey: ANTHROPIC_KEY } });
const { json: lukeMe } = await call("/api/auth/me", { token: member });
await call(`/api/workspaces/${ws}/members/${lukeMe.user.id}`, { token: owner, method: "DELETE" });
const afterLeave = await call(path, { token: owner });
check("removing the member who added the key turns it off", afterLeave.json.configured === false);
const [left] = (await db.query("SELECT count(*)::int AS n FROM coordinators WHERE workspace_id = $1", [ws])).rows;
check("...and deletes their key", left.n === 0);

await call(path, { token: owner, method: "PUT", body: { provider: "anthropic", apiKey: ANTHROPIC_KEY } });
await call(`/api/workspaces/${ws}`, { token: owner, method: "DELETE" });
const [afterDelete] = (await db.query("SELECT count(*)::int AS n FROM coordinators WHERE workspace_id = $1", [ws])).rows;
check("deleting the workspace deletes its key", afterDelete.n === 0);

model.close();
await db.end();
console.log(failures ? `\n${failures} coordinator check(s) failed` : "\ncoordinator checks passed");
process.exit(failures ? 1 : 0);
