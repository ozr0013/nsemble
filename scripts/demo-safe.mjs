/**
 * The professor's demo: nsemble, the master agent, and one Claude Code.
 *
 *   npm run demo:safe                 start everything, open the app and Claude Code
 *   npm run demo:safe -- --no-open    start it, open nothing
 *   npm run demo:safe -- --reset      wipe the demo (its saved API key too) and start fresh
 *   npm run demo:claude               open Claude Code again, if its window was closed
 *
 * "Safe" means two things. It runs on its own local Postgres in .demo/, so
 * nothing done in the demo can reach the real database in .env. And Claude Code
 * starts locked down (see claudeArgs), because the person at the keyboard isn't
 * the person whose Claude account, files and connectors it is.
 *
 * Unlike test:ui, the demo keeps its data between runs: the API key pasted the
 * night before is still there in the morning.
 */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), "..");
const DIR = path.join(ROOT, ".demo");
const STATE = path.join(DIR, "state.json");
const LOG = path.join(DIR, "server.log");
// Outside the checkout, so Claude Code doesn't load this repo's CLAUDE.md or see its .env.
const PLAYGROUND = path.join(os.homedir(), "nsemble-demo");
const TEMPLATE = path.join(ROOT, "scripts", "demo-playground");
const TSX = import.meta.resolve("tsx");
const PORT = Number(process.env.DEMO_PORT ?? 4300);
const BASE = `http://localhost:${PORT}`;
const OLLAMA = "http://127.0.0.1:11434";

// A sign-in for this Mac only: the server listens on localhost and its database is local.
const PROFESSOR = { email: "professor@nsemble.demo", password: "nsemble-demo", name: "Professor" };
const AGENT_NAME = "Claude Code";
const SPACE = {
  name: "Campus Study Spots",
  goal: "Help students find a good place to study on campus. Agree on what version 1 does, then improve the page together.",
  plan: [
    "1. Decide who it's for and what version 1 must do",
    "2. Claude Code improves the page (index.html)",
    "3. Agree on three next steps",
  ].join("\n"),
  notes: [
    "# Campus Study Spots",
    "",
    "A one-page site that helps students find a quiet place to study. A first version of the page already exists.",
    "",
    "## What we know",
    "- The page lists six spots, with how loud each one is and when it closes",
    "- There is no way to search or filter yet",
    "",
    "## Open questions",
    "- What should version 1 let a student do first?",
    "- How do we keep opening hours correct?",
    "",
    "## Decisions",
    "",
  ].join("\n"),
};

const tty = process.stdout.isTTY;
const bold = (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const dim = (s) => (tty ? `\x1b[2m${s}\x1b[0m` : s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => process.stdout.write(`  ${s}… `);

const readState = () => JSON.parse(fs.readFileSync(STATE, "utf8"));
const writeState = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });

/** Where Claude Code is installed, or null. Resolved here because a new Terminal window may have another PATH. */
function findClaude() {
  const candidates = [
    ...(process.env.PATH ?? "").split(path.delimiter).map((d) => path.join(d, "claude")),
    path.join(os.homedir(), ".local/bin/claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

/* ------------------------------ Claude Code ------------------------------ */

const STARTER =
  "You're joining a live nsemble workspace. Call wam_context and wam_read_doc, then post one short hello with wam_post_message. " +
  "Then tell me, in two sentences, what this team is working on and one thing I could ask you to do. Wait for me after that.";

const HOUSE_RULES = [
  "You are Claude Code, taking part in a live demo of nsemble, a shared workspace for people and AI agents. The person typing is trying nsemble for the first time.",
  "- To change the team's shared notes, use wam_propose. Nothing changes until a person approves it in nsemble, so after proposing, say to click Approve under 'Needs your review' there.",
  "- The page the team is building is index.html in this folder. Edit it directly when asked. It opens in a browser on its own, so keep it one self-contained file with no downloads.",
  "- After changing the page, post one sentence about it with wam_post_message so the team sees it, and say to reload the page.",
  "- Keep answers to a few plain sentences.",
].join("\n");

const READ = ["Read", "Glob", "Grep"];
const EDIT = ["Edit", "Write"];

/**
 * Everything Claude Code may do here, spelled out. `--restricted` drops the
 * shell and web, ignores this user's settings, plugins and hooks, and keeps
 * file tools inside the playground. `--strict-mcp-config` drops every other
 * connector on the account (mail, drive, calendar). `--tools` is an allowlist,
 * so tools that reach this user's other sessions aren't there either.
 */
function claudeArgs() {
  const mcp = { mcpServers: { nsemble: {
    command: process.execPath,
    args: ["--import", TSX, path.join(ROOT, "mcp/src/index.ts")],
    env: { WAM_URL: BASE, WAM_AGENT_TOKEN: readState().agentToken, WAM_REPLY_CLIENT: "claude" },
  } } };
  const mcpPath = path.join(DIR, "claude-mcp.json");
  fs.writeFileSync(mcpPath, JSON.stringify(mcp, null, 2), { mode: 0o600 });

  // Live progress in the workspace chat, the same hook Add agent installs. The token reaches it through the environment.
  const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  const command = [process.execPath, "--import", TSX, path.join(ROOT, "mcp/src/live-edits.ts"), "hook", "--cwd", fs.realpathSync(PLAYGROUND), "--client", "claude"].map(quote).join(" ");
  const hook = [{ hooks: [{ type: "command", command, timeout: 4 }] }];
  const hooks = Object.fromEntries(["UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop", "StopFailure", "SessionEnd"].map((e) => [e, hook]));
  const settingsPath = path.join(DIR, "claude-settings.json");
  fs.writeFileSync(settingsPath, JSON.stringify({ hooks }, null, 2));

  return [
    "--restricted",
    "--strict-mcp-config",
    "--mcp-config", mcpPath,
    "--settings", settingsPath,
    "--tools", [...READ, ...EDIT].join(","),
    "--allowedTools", [...READ, "mcp__nsemble"].join(","),
    "--permission-mode", "acceptEdits",
    "--no-chrome",
    "--model", process.env.DEMO_CLAUDE_MODEL ?? "sonnet",
    "--append-system-prompt", HOUSE_RULES,
  ];
}

function claudeEnv() {
  const env = { ...process.env, WAM_URL: BASE, WAM_AGENT_TOKEN: readState().agentToken };
  // Run as a fresh session on the signed-in plan, even when started from inside Claude Code or with a key exported.
  for (const name of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete env[name];
  return env;
}

function runClaude(extra) {
  if (!fs.existsSync(STATE)) fail("The demo hasn't been started yet. Run: npm run demo:safe");
  const claude = findClaude();
  if (!claude) fail("Claude Code isn't installed on this Mac.");
  // Extra arguments replace the opening prompt (the rehearsal uses -p); the options come last either way.
  const args = extra.length ? [...extra, ...claudeArgs()] : [STARTER, ...claudeArgs()];
  const { status } = spawnSync(claude, args, { cwd: PLAYGROUND, env: claudeEnv(), stdio: "inherit" });
  process.exit(status ?? 1);
}

function fail(message) {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

/** A small git repo holding the page Claude Code works on. Files already there are left alone, except on a reset. */
function preparePlayground(overwrite) {
  fs.mkdirSync(PLAYGROUND, { recursive: true });
  for (const name of fs.readdirSync(TEMPLATE)) {
    const to = path.join(PLAYGROUND, name);
    if (overwrite || !fs.existsSync(to)) fs.copyFileSync(path.join(TEMPLATE, name), to);
  }
  if (!fs.existsSync(path.join(PLAYGROUND, ".git"))) execFileSync("git", ["init", "-q"], { cwd: PLAYGROUND });
}

/* --------------------------------- stack --------------------------------- */

const cleanups = [];
let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log("\n  Stopping the demo (everything in it is kept for next time)…");
  for (const fn of cleanups.reverse()) await fn().catch(() => {});
  process.exit(code);
}

function portTaken(port) {
  const tryHost = (host) => new Promise((resolve) => {
    const socket = net.connect({ port, host });
    socket.setTimeout(500);
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("timeout", () => (socket.destroy(), resolve(false)));
    socket.once("error", () => resolve(false));
  });
  return Promise.all([tryHost("127.0.0.1"), tryHost("::1")]).then((taken) => taken.some(Boolean));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** A demo that was force-quit leaves its Postgres running, which would hold the data folder's lock. */
async function stopLeftoverDatabase(dataDir) {
  const pidFile = path.join(dataDir, "postmaster.pid");
  if (!fs.existsSync(pidFile)) return;
  const pid = Number(fs.readFileSync(pidFile, "utf8").split("\n")[0]);
  const command = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).stdout;
  // Only ever stop a Postgres running on this very folder: the pid may since belong to something else.
  if (!command.includes(dataDir)) return;
  process.kill(pid, "SIGINT"); // Postgres's fast, clean shutdown
  for (let i = 0; i < 50 && fs.existsSync(pidFile); i++) await sleep(200);
}

async function startDatabase() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const dataDir = path.join(DIR, "pg");
  await stopLeftoverDatabase(dataDir);
  const port = await freePort();
  const fresh = !fs.existsSync(path.join(dataDir, "PG_VERSION"));
  const pg = new EmbeddedPostgres({
    databaseDir: dataDir, user: "postgres", password: "demo", port, persistent: true, onLog: () => {}, onError: () => {},
    initdbFlags: ["--encoding=UTF8"],
  });
  if (fresh) await pg.initialise();
  await pg.start();
  cleanups.push(() => pg.stop());
  if (fresh) await pg.createDatabase("nsemble_demo");
  return `postgres://postgres:demo@127.0.0.1:${port}/nsemble_demo`;
}

async function ollamaRunning() {
  try {
    return (await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1000) })).ok;
  } catch {
    return false;
  }
}

async function startServer(databaseUrl, jwtSecret) {
  const log = fs.openSync(LOG, "w");
  const env = {
    ...process.env,
    // Every setting the root .env could otherwise supply: dotenv never overrides what is already set.
    DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, SECRETS_KEY: "", PORT: String(PORT), HOST: "127.0.0.1", WEB_ORIGIN: BASE, TRUST_PROXY: "0",
    COORDINATOR_RUNNER: "on", COORDINATOR_STATE_DIR: path.join(DIR, "coordinator"),
    // Quicker than the usual pacing: someone is watching and waiting for an answer.
    COORDINATOR_POLL_MS: "1500", COORDINATOR_QUIET_MS: "2500", COORDINATOR_MAX_WAIT_MS: "10000",
    COORDINATOR_REFRESH_MS: "2000", COORDINATOR_RETRY_MS: "15000", COORDINATOR_MAX_WAKES_PER_HOUR: "90",
    RATE_LIMIT_AUTH_IP: "600", RATE_LIMIT_LOGIN_FAILURES: "100",
    // Offered as a free backup for the master agent when Ollama is running on this Mac.
    OLLAMA_HOST: (await ollamaRunning()) ? OLLAMA : "",
  };
  let child;
  let crashes = 0;
  const launch = () => {
    const started = Date.now();
    child = spawn(process.execPath, ["--import", TSX, "server/src/index.ts"], { cwd: ROOT, env, stdio: ["ignore", log, log] });
    child.on("exit", (code) => {
      if (stopping) return;
      crashes = Date.now() - started > 60_000 ? 1 : crashes + 1;
      if (crashes > 5) {
        console.error(`\n  The server keeps stopping (code ${code}). Its log: ${LOG}`);
        return void shutdown(1);
      }
      console.log(`\n  The server stopped (code ${code}); restarting it.`);
      setTimeout(launch, 1000);
    });
  };
  launch();
  cleanups.push(() => new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    child.once("exit", resolve);
    child.kill();
    setTimeout(resolve, 5000).unref();
  }));
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; await sleep(250)) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) return;
    } catch { /* not listening yet */ }
  }
  throw new Error("the server didn't start within a minute");
}

/** The web app, with the sign-in page filled in for the demo account. */
function buildWeb() {
  const { status, stdout, stderr } = spawnSync("npm", ["run", "build", "-w", "web"], {
    cwd: ROOT, encoding: "utf8",
    env: { ...process.env, VITE_DEMO_EMAIL: PROFESSOR.email, VITE_DEMO_PASSWORD: PROFESSOR.password },
  });
  if (status === 0) return "ok";
  if (fs.existsSync(path.join(ROOT, "web/dist/index.html"))) return "failed, using the last build";
  throw new Error(`the web app didn't build:\n${stdout}${stderr}`);
}

async function call(route, { token, method = "GET", body } = {}) {
  const res = await fetch(`${BASE}/api${route}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, json };
}

async function need(route, options) {
  const { ok, status, json } = await call(route, options);
  if (!ok) throw new Error(`${options?.method ?? "GET"} ${route} failed: ${json.error ?? `HTTP ${status}`}`);
  return json;
}

/**
 * Makes sure the account, the workspace and Claude Code's place in it exist,
 * creating whatever is missing. It runs on every start, so a workspace deleted
 * or an agent removed while playing comes back with a restart.
 */
async function seed(state) {
  const { email, password } = PROFESSOR;
  let session = await call("/auth/login", { method: "POST", body: { email, password } });
  if (!session.ok) session = { json: await need("/auth/register", { method: "POST", body: PROFESSOR }) };
  const token = session.json.token;

  if (!state.workspaceId || !(await call(`/workspaces/${state.workspaceId}`, { token })).ok) {
    const { workspace } = await need("/workspaces", { token, method: "POST", body: { name: SPACE.name, goal: SPACE.goal } });
    await need(`/workspaces/${workspace.id}`, { token, method: "PATCH", body: { plan: SPACE.plan } });
    await need(`/workspaces/${workspace.id}/doc`, { token, method: "POST", body: { kind: "doc.append", docKey: "notes", content: SPACE.notes } });
    state.workspaceId = workspace.id;
    state.agentToken = undefined;
  }

  if (!state.agentToken || !(await call("/agent/context", { token: state.agentToken })).ok) {
    const { token: agentToken } = await need(`/workspaces/${state.workspaceId}/agents`, { token, method: "POST", body: { name: AGENT_NAME } });
    state.agentToken = agentToken;
  }
  writeState(state);
  return token;
}

function open(target) {
  if (process.platform === "darwin") spawn("open", [target], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

/** Opens Claude Code in its own Terminal window, by way of a file macOS runs on opening. */
function openClaudeWindow() {
  const file = path.join(DIR, "Claude Code.command");
  const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  fs.writeFileSync(file, `#!/bin/zsh\nclear\nexport PATH=${quote(process.env.PATH ?? "")}\nexec ${quote(process.execPath)} ${quote(SELF)} claude\n`, { mode: 0o755 });
  open(file);
}

async function main() {
  const reset = process.argv.includes("--reset");
  const page = path.join(PLAYGROUND, "index.html");
  console.log(bold("\n  nsemble demo\n"));

  if (await portTaken(PORT)) {
    if (reset) fail("The demo is running. Stop it first (Ctrl-C in its window), then reset it.");
    console.log(`  It's already running: ${BASE}\n  Claude Code:          npm run demo:claude\n`);
    return;
  }
  if (reset) {
    await stopLeftoverDatabase(path.join(DIR, "pg"));
    fs.rmSync(DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const state = fs.existsSync(STATE) ? readState() : { jwtSecret: randomBytes(32).toString("hex") };
  // Saved before it is first used: the API key is sealed with it, so losing it would mean pasting the key again.
  writeState(state);

  process.on("SIGINT", () => void shutdown(0));
  process.on("SIGTERM", () => void shutdown(0));
  process.on("SIGHUP", () => void shutdown(0));

  try {
    step("building the app");
    console.log(buildWeb());
    step("starting a private database");
    const databaseUrl = await startDatabase();
    console.log("ok");
    step("starting nsemble and the master agent's runner");
    await startServer(databaseUrl, state.jwtSecret);
    console.log("ok");
    step("setting up the workspace");
    const token = await seed(state);
    preparePlayground(reset);
    console.log("ok");

    const master = await need(`/workspaces/${state.workspaceId}/coordinator`, { token });
    const claude = findClaude();
    if (process.platform === "darwin") {
      const awake = spawn("caffeinate", ["-dims", "-w", String(process.pid)], { stdio: "ignore" });
      awake.on("error", () => {});
    }

    const url = `${BASE}/w/${state.workspaceId}`;
    console.log(`
${bold("  Ready.")}

  nsemble       ${url}
  Sign in       already filled in; click Sign in
  Master agent  ${master.configured ? `on (${master.providerLabel} ${master.model})` : bold("not on yet: Team & plan, Master Agent, paste your API key")}
  Claude Code   ${claude ? "opens in its own Terminal window" : bold("not installed on this Mac")}
  The page      ${page}

  Guide         docs/DEMO-SAFE.md
  Stop          Ctrl-C here. Your API key and the workspace are kept.
`);
    if (!process.argv.includes("--no-open")) {
      open(master.configured ? url : `${url}?view=team`);
      if (claude) openClaudeWindow();
    }
  } catch (err) {
    console.error(`\n  FAILED: ${err.message}\n  Server log: ${LOG}`);
    await shutdown(1);
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "claude") runClaude(rest);
else await main();
