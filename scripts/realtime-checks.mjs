/**
 * Runs the realtime and MCP checks, which each need a signed-in user, a
 * workspace and an agent token, against a running server.
 *
 *   npm start                  # in one shell
 *   npm run check:realtime     # in another
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const here = (name) => fileURLToPath(new URL(name, import.meta.url));

async function post(path, body, token) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

const unique = Date.now();
const { token } = await post("/api/auth/register", {
  email: `realtime+${unique}@wam.test`,
  password: "password123",
  name: "Realtime check",
});
const { workspace } = await post("/api/workspaces", { name: "Realtime check", goal: "" }, token);
const { token: agentToken } = await post(`/api/workspaces/${workspace.id}/agents`, { name: "Check agent" }, token);

let failed = false;
for (const [script, ...args] of [
  ["crdt-check.mjs", token, workspace.id, agentToken],
  ["mcp-check.mjs", agentToken],
]) {
  const run = spawnSync(process.execPath, [here(script), ...args], { stdio: "inherit" });
  if (run.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
