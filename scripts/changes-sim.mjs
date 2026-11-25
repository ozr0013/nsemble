/**
 * A simulated team sharing code: one repo, three clones with real git
 * changes, shared through the real capture code (mcp/src/changes.ts and the
 * wam-share command), then checked and shown the way a teammate would see it.
 *
 *   npm run test:changes        runs this on a throwaway server and database
 *
 * Who does what:
 *   Archer   (wam-share setup)  a committed parser rewrite, a new test file, an
 *                               unstaged README edit, a .env with a password,
 *                               an ignored build file
 *   Archer's Claude (as agent)  server edits, a new doc, a config holding a token,
 *                               shared by its real MCP bridge while it runs
 *   Luke     (wam-share setup)  a UI edit, a deleted file, a binary logo, and a
 *                               commit shared by the post-commit hook
 *
 * Needs WAM_URL, DATABASE_URL and short sharing timings (npm run check sets
 * them all). Run with tsx loaded: it imports the TypeScript capture library.
 *
 * SIM_DEMO=1 (npm run test:ui) keeps everything for the browser instead of
 * cleaning up: fixed sign-ins (archer@demo.test, luke@demo.test, password
 * password123), the clones left on disk, and the details written as JSON to
 * SIM_DEMO_OUT.
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASE = process.env.WAM_URL ?? "http://localhost:4000";
const MIN = Number(process.env.CODE_SHARE_MIN_INTERVAL_MS ?? 20_000);
const DEMO = process.env.SIM_DEMO === "1";
if (!process.env.DATABASE_URL || MIN > 5000) {
  console.error("changes-sim needs DATABASE_URL and short timings; run it with `npm run test:changes`.");
  process.exit(2);
}
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const exec = promisify(execFile);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const REMOTE = "git@capstone.cs.utah.edu:ensemble/sim-demo.git";
const PASSWORD = "hunter2-sim-secret"; // in Archer's .env: must never be shared
const TOKEN = `wam_${"5e".repeat(24)}`; // in the agent's config file: must be redacted

let failures = 0;
function check(label, ok, detail = "") {
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures++;
}

async function call(p, { token, method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

/** Joins through an invite link from the owner, the only way into a workspace. */
async function join(workspaceId, ownerToken, guestToken) {
  const { json } = await call(`/api/workspaces/${workspaceId}/invites`, { token: ownerToken, method: "POST", body: {} });
  await call("/api/workspaces/join", { token: guestToken, method: "POST", body: { token: json.token } });
}

/* ------------------------------- the repo -------------------------------- */

const git = (cwd, ...args) => exec("git", args, { cwd, windowsHide: true });
async function write(dir, file, content) {
  await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await fs.writeFile(path.join(dir, file), content);
}
const lines = (n, make) => Array.from({ length: n }, (_, i) => make(i + 1)).join("\n") + "\n";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "nsemble-sim-"));
const origin = path.join(tmp, "origin");
await fs.mkdir(origin);
await git(origin, "init", "-q", "-b", "main");
await git(origin, "config", "user.email", "sim@wam.test");
await git(origin, "config", "user.name", "Sim");
await write(origin, "src/parser.ts", lines(40, (i) => `export const rule${i} = (input: string) => input.split("${i}");`));
await write(origin, "src/server.ts", "import http from 'node:http';\n\nexport const port = 4000;\nhttp.createServer().listen(port);\n");
await write(origin, "src/ui/App.tsx", "export function App() {\n  return <main>Hello</main>;\n}\n");
await write(origin, "docs/old-notes.md", "# Old notes\n\nTo be removed.\n");
await write(origin, "README.md", "# Sim demo\n");
await write(origin, ".gitignore", "dist/\nnode_modules/\n");
await git(origin, "add", "-A");
await git(origin, "commit", "-q", "-m", "base");

/** A teammate's clone of the repo, with its remote set to the linked repo's URL. */
async function cloneFor(name, branch) {
  const dir = path.join(tmp, name);
  await git(tmp, "clone", "-q", origin, dir);
  await git(dir, "remote", "set-url", "origin", REMOTE);
  await git(dir, "config", "user.email", `${name}@wam.test`);
  await git(dir, "config", "user.name", name);
  await git(dir, "config", "core.autocrlf", "false");
  await git(dir, "checkout", "-q", "-b", branch);
  return dir;
}

/** Runs the wam-share command in a clone, the way a person would. */
function wamShare(cwd, ...args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), path.join(ROOT, "mcp/src/share.ts"), ...args, "--cwd", cwd], {
      env: { ...process.env, WAM_PASSWORD: "password123", npm_lifecycle_event: "" },
      windowsHide: true,
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => resolve({ code, out: out.trim() }));
  });
}

/* ------------------------------- the team -------------------------------- */

console.log(`\nSimulated team sharing code with ${BASE}\n`);

const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
async function register(name) {
  const email = DEMO ? `${name.toLowerCase()}@demo.test` : `${name.toLowerCase()}+${stamp}@wam.test`;
  const { json } = await call("/api/auth/register", { method: "POST", body: { email, password: "password123", name } });
  return { email, token: json.token, id: json.user.id };
}
const archer = await register("Archer");
const luke = await register("Luke");
const wsId = (await call("/api/workspaces", { token: archer.token, method: "POST", body: { name: "Simulated sprint" } })).json.workspace.id;
await join(wsId, archer.token, luke.token);
await call(`/api/workspaces/${wsId}`, { token: archer.token, method: "PATCH", body: { repoUrl: REMOTE, baseBranch: "main" } });
const agent = (
  await call(`/api/workspaces/${wsId}/agents`, { token: archer.token, method: "POST", body: { name: "Archer's Claude", scopes: ["read", "propose"] } })
).json;

// Archer: committed, untracked, unstaged, plus things that must not be shared.
const archerDir = await cloneFor("archer", "archer/parser");
await write(
  archerDir,
  "src/parser.ts",
  lines(40, (i) => (i === 3 || i === 30 ? `export const rule${i} = (input: string) => input.trim().split("${i}");` : `export const rule${i} = (input: string) => input.split("${i}");`)) +
    lines(6, (i) => `export const extra${i} = rule${i};`)
);
await git(archerDir, "commit", "-q", "-am", "Rewrite the parser rules");
await write(archerDir, "src/parser.test.ts", "import { rule1 } from './parser';\n\nconsole.assert(rule1('a1b').length === 2);\n");
await write(archerDir, "README.md", "# Sim demo\n\nThe parser now trims its input.\n");
await write(archerDir, ".env", `DB_PASSWORD=${PASSWORD}\n`);
await write(archerDir, "dist/bundle.js", "// built output, ignored by git\n");

// Archer's agent, in its own clone (as agents should be, so credit is clear).
const agentDir = await cloneFor("claude", "claude/server-docs");
await write(agentDir, "src/server.ts", "import http from 'node:http';\n\nexport const port = Number(process.env.PORT ?? 4000);\nconst server = http.createServer();\nserver.listen(port);\nconsole.log(`listening on ${port}`);\n");
await write(agentDir, "docs/server.md", "# Server\n\nSet PORT to change the port.\n");
await write(agentDir, "src/config.ts", `export const agentToken = "${TOKEN}";\n`);

// Luke: a UI edit, a deletion, and a binary file.
const lukeDir = await cloneFor("luke", "luke/ui");
await write(lukeDir, "src/ui/App.tsx", "export function App({ name }: { name: string }) {\n  return <main className=\"app\">Hello, {name}</main>;\n}\n");
await git(lukeDir, "rm", "-q", "docs/old-notes.md");
await git(lukeDir, "commit", "-q", "-am", "Greet by name; drop old notes");
await write(lukeDir, "assets/logo.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 1, 2, 3, 4]));

/* ------------------------------ sharing it -------------------------------- */

const list = async (token) => (await call(`/api/workspaces/${wsId}/changes`, { token })).json.changes;
const sessionOf = (rows, name, isAgent = false) => rows.find((c) => (isAgent ? c.agent?.name === name : c.person.name === name && !c.agent));

const archerSetup = await wamShare(archerDir, "setup", "--url", BASE, "--workspace", wsId, "--email", archer.email);
check("Archer sets up with wam-share, which shares right away", archerSetup.code === 0 && /Shared 3 files/.test(archerSetup.out), archerSetup.out);

/* --------------------------- since I last looked -------------------------- */

// Luke looks at Archer's work, then Archer keeps working in the same session.
const archerSessionId = sessionOf(await list(luke.token), "Archer")?.id;
check("everything in Archer's session is NEW to Luke before he looks", sessionOf(await list(luke.token), "Archer")?.newFiles === 3);
await call(`/api/workspaces/${wsId}/changes/${archerSessionId}/seen`, { token: luke.token, method: "POST" });
await wait(MIN + 300);
await write(archerDir, "README.md", "# Sim demo\n\nThe parser now trims its input.\nIt also has tests.\n");
const update = await wamShare(archerDir);
check("Archer's next share updates his session in place", /updated your session/.test(update.out), update.out);
check("only the README is NEW to Luke now", sessionOf(await list(luke.token), "Archer")?.newFiles === 1);

/* ------------------------- the rest of the team --------------------------- */

// The agent's folder opts in as the agent, then an assistant attaches the real
// MCP bridge there, which shares on its own while it runs.
const agentSetup = await wamShare(agentDir, "setup", "--url", BASE, "--workspace", wsId, "--as", "agent");
check("Archer turns sharing on in his agent's folder, as the agent", agentSetup.code === 0, agentSetup.out);
const bridgeLog = [];
const bridge = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", import.meta.resolve("tsx"), path.join(ROOT, "mcp/src/index.ts")],
  env: { ...process.env, WAM_AGENT_TOKEN: agent.token, WAM_URL: BASE, WAM_SHARE_CWD: agentDir, WAM_SHARE_INTERVAL_MS: "1000" },
  stderr: "pipe",
});
bridge.stderr?.on("data", (d) => bridgeLog.push(...String(d).trim().split("\n")));
const assistant = new Client({ name: "sim-assistant", version: "0.1.0" });
await assistant.connect(bridge);
const agentSession = async () => sessionOf(await list(luke.token), "Archer's Claude", true);
const until = async (ok, ms = 20_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await wait(400)) if (await ok()) return true;
  return false;
};
check("the agent's MCP bridge shares its folder's changes on its own", await until(async () => Boolean(await agentSession())), bridgeLog.join("\n        "));

// The agent keeps working; its bridge notices and updates the same session.
// Right away, while the session is open (tests shorten the gap to 8 seconds).
const agentBefore = await agentSession();
await write(agentDir, "docs/server.md", "# Server\n\nSet PORT to change the port.\nIt logs the port it listens on.\n");
check(
  "the bridge shares the agent's next edit into the same session",
  await until(async () => {
    const now = await agentSession();
    return now?.id === agentBefore?.id && now?.updatedAt !== agentBefore?.updatedAt;
  }),
  bridgeLog.join("\n        ")
);

const lukeSetup = await wamShare(lukeDir, "setup", "--url", BASE, "--workspace", wsId, "--email", luke.email);
check("Luke sets up and shares too", lukeSetup.code === 0 && /Shared 3 files/.test(lukeSetup.out), lukeSetup.out);

const again = await wamShare(archerDir);
check("sharing again with nothing new sends nothing new", again.code === 0 && /nothing new/.test(again.out), again.out);

/* ---------------------------- what landed --------------------------------- */

const seenByLuke = await list(luke.token);
check("three sessions: Archer, Archer's agent, Luke", seenByLuke.length === 3, JSON.stringify(seenByLuke.map((c) => c.agent?.name ?? c.person.name)));
check("the agent's session is credited to the agent and to Archer", sessionOf(seenByLuke, "Archer's Claude", true)?.person.name === "Archer");

const archerSession = (await call(`/api/workspaces/${wsId}/changes/${sessionOf(seenByLuke, "Archer").id}`, { token: luke.token })).json.change;
check(
  "Archer's session holds exactly his three changed files",
  JSON.stringify(archerSession.files.map((f) => f.path)) === JSON.stringify(["README.md", "src/parser.test.ts", "src/parser.ts"]),
  JSON.stringify(archerSession.files.map((f) => f.path))
);
check(
  "his files are shared whole, so the parser change reads in context",
  archerSession.files.every((f) => f.full) && /^ export const rule15 = /m.test(archerSession.patch),
  JSON.stringify(archerSession.files)
);
const lukeSession =(await call(`/api/workspaces/${wsId}/changes/${sessionOf(seenByLuke, "Luke").id}`, { token: luke.token })).json.change;
check("Luke's deletion is shared as a removal", lukeSession.files.some((f) => f.path === "docs/old-notes.md" && f.removed === 3 && f.added === 0));
check("Luke's binary logo is listed but not sent", lukeSession.files.some((f) => f.path === "assets/logo.png" && f.tooLarge) && !lukeSession.patch.includes("logo.png\n+"));

const rows = (await db.query("SELECT files_json, patch_gz FROM code_snapshots WHERE workspace_id = $1", [wsId])).rows;
const stored = rows.map((r) => r.files_json + (r.patch_gz ? gunzipSync(r.patch_gz).toString("utf8") : "")).join("\n");
const storedPaths = rows.flatMap((r) => JSON.parse(r.files_json).map((f) => f.path));
check("Archer's .env was never sent, and neither was the password in it", !storedPaths.some((p) => /(^|\/)\.env$/.test(p)) && !stored.includes(PASSWORD));
check("ignored build output never reached the server", !stored.includes("dist/bundle.js"));
check("the agent's token was redacted before it left the clone", !stored.includes(TOKEN) && stored.includes("wam_[redacted]"));
check("three Activity entries, one per session", (await call(`/api/workspaces/${wsId}/events`, { token: luke.token })).json.events.filter((e) => e.type === "code.changed").length === 3);

/* --------------------------- the commit hook ------------------------------ */

const hook = await wamShare(lukeDir, "hook", "install");
check("Luke installs the post-commit hook", hook.code === 0, hook.out);
const before = sessionOf(await list(luke.token), "Luke").updatedAt;
await wait(MIN + 300);
await write(lukeDir, "src/ui/App.tsx", "export function App({ name }: { name: string }) {\n  return <main className=\"app\">Hi, {name}!</main>;\n}\n");
await git(lukeDir, "commit", "-q", "-am", "Friendlier greeting");
let hooked = false;
for (let i = 0; i < 30 && !hooked; i++) {
  await wait(500);
  hooked = sessionOf(await list(luke.token), "Luke")?.updatedAt !== before;
}
check("a commit shares Luke's changes through the hook, in the background", hooked);

/* ---------------------------- what Luke sees ------------------------------ */

const tty = process.stdout.isTTY;
const paint = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const COLORS = { Archer: "36", "Archer's Claude": "96", Luke: "35" };
console.log(`\n  ${paint("1", "Luke's Activity, code changes")}`);
for (const c of await list(luke.token)) {
  const who = c.agent ? c.agent.name : c.person.name;
  const tag = c.agent ? ` (agent for ${c.person.name})` : "";
  console.log(
    `    ${paint(COLORS[who] ?? "37", "●")} ${who}${tag} changed code · ${c.fileCount} files +${c.added} −${c.removed} on ${c.branch}${c.newFiles ? paint("33", `  ${c.newFiles} NEW`) : ""}`
  );
}
const shown = (await call(`/api/workspaces/${wsId}/changes/${archerSession.id}`, { token: luke.token })).json.change;
const parserChunk = shown.patch.split(/^(?=diff --git )/m).find((c) => c.includes("b/src/parser.ts"));
console.log(`\n  ${paint("1", "Opening Archer's entry, file src/parser.ts")}`);
for (const line of (parserChunk ?? "").split("\n").slice(4, 24)) {
  if (line.startsWith("+")) console.log(`    ${paint(COLORS.Archer, line)}`);
  else if (line.startsWith("-")) console.log(`    ${paint("2;9", line)}`);
  else console.log(`    ${paint("90", line)}`);
}
console.log("");

/* ------------------------------- pausing ---------------------------------- */

if (DEMO) {
  // Leave it all running for the browser: npm run test:ui takes it from here.
  await assistant.close();
  const { writeFile } = await import("node:fs/promises");
  await writeFile(
    process.env.SIM_DEMO_OUT,
    JSON.stringify({ wsId, agentToken: agent.token, tmp, dirs: { archer: archerDir, claude: agentDir, luke: lukeDir }, emails: { archer: archer.email, luke: luke.email } })
  );
  await db.end();
  console.log(`${failures === 0 ? "Simulated team ready." : `${failures} simulation check(s) FAILED.`}\n`);
  process.exit(failures ? 1 : 0);
}

const agentPaused = await wamShare(agentDir, "pause");
check(
  "pausing the agent's folder makes its bridge take back what it shared",
  agentPaused.code === 0 && (await until(async () => !(await agentSession()))),
  agentPaused.out
);
await assistant.close();

const paused = await wamShare(archerDir, "pause");
check("Archer pauses: his shared session is deleted at once", /Removed 1 shared session\b/.test(paused.out), paused.out);
check("and it's gone for Luke", !sessionOf(await list(luke.token), "Archer"));

await call(`/api/workspaces/${wsId}`, { token: archer.token, method: "DELETE" });
await db.end();
await fs.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
console.log(`\n${failures === 0 ? "All simulation checks passed." : `${failures} simulation check(s) FAILED.`}\n`);
process.exit(failures ? 1 : 0);
