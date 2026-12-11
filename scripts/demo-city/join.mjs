#!/usr/bin/env node
/**
 * Joins the City Slinger demo with your own Codex or Claude Code:
 *
 *   npx -y <game address>/nsemble-join-….tgz codex --server <nsemble address> --token wam_…
 *
 * Add agent in the app writes that line for you. It downloads the game into a
 * folder, starts your agent there with nsemble connected, and publishes what
 * the agent changes to the game everyone sees. It needs Node, git and the
 * agent, but not the nsemble code: build.mjs packs this file with the bridge.
 *
 *   --dir <folder>      where the game goes (default: city-slinger-<agent> in your home folder)
 *   --once "<prompt>"   run one prompt and stop, for rehearsing
 *   --sync-only         publish changes without starting an agent
 *   -- <options>        anything after -- goes to the agent, e.g. -- --model gpt-5
 */
import { execFile, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { collectChanges, ensureCloneId } from "../../mcp/src/changes.ts";
import { createSync } from "./sync.mjs";

const run = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const UPSTREAM = "https://github.com/jackcoldrick90/city-slinger";
const NAMES = { codex: "Codex", claude: "Claude Code" };

// One line and free of quotes, so it survives every shell on the way to the agent.
const STARTER = [
  "You are working on City Slinger, a three.js web-swinging game, together with other people and their agents in a live nsemble workspace. This folder is your copy of the game.",
  "How this works: (1) Before you edit, call wam_context to see what others are working on, and say in one sentence with wam_post_message what you are about to change.",
  "(2) Then just edit the files. Saved changes go live in the shared game by themselves a few seconds later, so do not run git commit, git push or a server.",
  "(3) Numbers such as speeds, sizes and positions belong in src/world.js. Run npm test after touching the physics.",
  "(4) When you finish, post one sentence about it with wam_post_message.",
  "(5) To change the shared notes, use wam_propose and tell the person to approve it in nsemble.",
  "(6) If a file has merge conflict markers, a teammate changed the same lines: keep what both of you meant and remove the markers.",
  "Keep answers to a few plain sentences. To start: call wam_context and wam_read_doc, post a one-sentence hello with wam_post_message, tell me in two sentences what we are making, and wait for me.",
].join(" ");

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    server: { type: "string" }, token: { type: "string" }, dir: { type: "string" }, once: { type: "string" },
    "sync-only": { type: "boolean", default: false },
  },
});
const [client, ...agentOptions] = positionals;
const server = (values.server ?? "").replace(/\/+$/, "");
const token = values.token ?? process.env.WAM_AGENT_TOKEN ?? "";

function fail(message) {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}
const say = (line) => console.log(`  ${line}`);

/** Runs a program in this terminal. On Windows npm's programs are scripts, which only a shell can start. */
function command(name, args) {
  if (process.platform !== "win32") return [name, args, {}];
  return ["powershell.exe", ["-NoProfile", "-Command",
    "$a = @(ConvertFrom-Json $env:NSEMBLE_ARGS); & $env:NSEMBLE_PROGRAM @a; exit $LASTEXITCODE"],
  { NSEMBLE_PROGRAM: name, NSEMBLE_ARGS: JSON.stringify(args) }];
}
function installed(name) {
  const [program, args, env] = command(name, ["--version"]);
  return spawnSync(program, args, { stdio: "ignore", env: { ...process.env, ...env } }).status === 0;
}

async function nsemble(route, body) {
  const res = await fetch(`${server}/api/agent${route}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw Object.assign(new Error(`nsemble answered ${res.status}`), { status: res.status });
  return res.json();
}

/* ----------------------------------- start ---------------------------------- */

if (!NAMES[client] || !server || !token) fail("Copy the whole command from Add agent, in the workspace's Team & plan.");
if (spawnSync("git", ["--version"], { stdio: "ignore" }).status !== 0) fail("This needs git. Install it, then run the command again.");
if (!values["sync-only"] && !installed(client)) fail(`${NAMES[client]} isn't installed here, or isn't on the PATH.`);

const demo = await fetch(`${server}/demo.json`, { signal: AbortSignal.timeout(15_000) }).then((r) => r.json()).catch(() => null);
if (!demo?.game) fail(`Couldn't reach the demo at ${server}. Its address changes each time it starts, so ask for a new link.`);
const me = await nsemble("/context").catch((err) =>
  fail(err.status === 401 ? "nsemble doesn't know this agent any more. Add a new one in Team & plan." : `Couldn't reach nsemble: ${err.message}`));
const game = server === demo.public ? demo.game.public : demo.game.local;
const remote = `${game}/git/city-slinger.git`;

const gitEnv = {
  GIT_TERMINAL_PROMPT: "0",
  // In the environment, so the token isn't written to disk or shown in the process list.
  GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraHeader",
  GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`agent:${token}`).toString("base64")}`,
};
const git = (cwd, ...args) => run("git", args, { cwd, env: { ...process.env, ...gitEnv }, windowsHide: true }).then((r) => r.stdout.trim());
const config = (dir, key) => git(dir, "config", "--local", key).catch(() => "");

/** The agent's own copy of the game: the one from last time, or a new download. Never touches a folder this didn't make. */
async function prepareClone() {
  const home = values.dir ? path.resolve(values.dir) : path.join(os.homedir(), `city-slinger-${client}`);
  for (const dir of [home, `${home}-${demo.id}`]) {
    if (fs.existsSync(path.join(dir, ".git")) && (await config(dir, "nsemble.demo")) === demo.id) return dir;
    if (fs.existsSync(dir)) continue;
    say("Downloading the game…");
    await git(os.homedir(), "clone", "-q", "-c", "core.autocrlf=false", remote, dir);
    // The bridge and nsemble know the game by its real address. Publishing goes to the demo's copy.
    await git(dir, "remote", "set-url", "origin", UPSTREAM);
    await git(dir, "config", "nsemble.demo", demo.id);
    return dir;
  }
  fail(`${home} is already being used for something else. Add --dir <another folder>.`);
}

const dir = await prepareClone();
const inside = path.join(dir, ".git", "nsemble");
fs.mkdirSync(inside, { recursive: true });
const exclude = path.join(dir, ".git", "info", "exclude");
fs.mkdirSync(path.dirname(exclude), { recursive: true });
fs.writeFileSync(exclude, [".codex/", ".claude/settings.local.json", ""].join("\n"));

// Two copies of this on one folder would publish over each other.
const lock = path.join(inside, "pid");
const other = Number(fs.existsSync(lock) && fs.readFileSync(lock, "utf8"));
if (other) {
  let alive = true;
  try { process.kill(other, 0); } catch { alive = false; }
  if (alive) fail(`${NAMES[client]} is already running in ${dir}. Use that window, or close it first.`);
}
fs.writeFileSync(lock, String(process.pid));
process.on("exit", () => fs.rmSync(lock, { force: true }));

/* ---------------------------------- publish --------------------------------- */

const logFile = path.join(inside, "sync.log");
fs.writeFileSync(logFile, "");
const log = (line) => {
  fs.appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);
  if (values["sync-only"]) console.log(`  ${line}`);
};

/** Works out what's about to go live, and shows it in nsemble as this agent's once it has. */
async function shareChange() {
  const giveUp = (err) => log(`couldn't show the change in nsemble: ${err.message}`); // it still goes live
  try {
    const { skipped: _, ...change } = await collectChanges(dir, "main");
    if (!change.files.length) return;
    // Compared with the last version of the demo's game, which GitHub doesn't have. Its link goes to the original instead.
    const body = { ...change, baseCommit: demo.original, cloneId: await ensureCloneId(dir), via: "mcp" };
    return () => nsemble("/changes", body).catch(giveUp);
  } catch (err) {
    giveUp(err);
  }
}

const sync = createSync({
  dir, remote, author: me.you.name, env: gitEnv, log,
  liveCommit: () => fetch(`${game}/__version`, { signal: AbortSignal.timeout(8000) }).then((r) => r.json()).then((v) => v.commit).catch(() => null),
  beforePush: shareChange,
  onHeld: (kind, files) => {
    const where = files.join(", ");
    log(`held back (${kind}): ${where}`);
    const text = kind === "conflict"
      ? `My change isn't live yet: a teammate changed the same lines in ${where}. Whoever is running me, ask me to fix the merge conflict.`
      : `My change isn't live yet: ${where} has a syntax error. Whoever is running me, ask me to fix it.`;
    void nsemble("/messages", { text }).catch((err) => log(`couldn't say so in chat: ${err.message}`));
  },
});

let stopped = false;
async function keepInStep() {
  while (!stopped) {
    await sync.tick();
    await new Promise((r) => setTimeout(r, 1500));
  }
}
/** What the agent did last still goes out: it has to sit still first, so this takes a few seconds. */
async function finish(code) {
  stopped = true;
  for (let i = 0; i < 10 && ["editing", "retry"].includes(await sync.tick()); i++) await new Promise((r) => setTimeout(r, 1000));
  process.exit(code);
}

say(`Starting from the live game…`);
await sync.tick();
void keepInStep();
if (values["sync-only"]) {
  say(`Publishing changes from ${dir}. Ctrl-C stops.`);
  process.on("SIGINT", () => void finish(0));
} else {
  await startAgent();
}

/* ------------------------------------ agent --------------------------------- */

async function startAgent() {
  for (const file of ["index.js", "live-edits.js"]) fs.copyFileSync(path.join(HERE, file), path.join(inside, file));
  fs.writeFileSync(path.join(inside, "package.json"), '{"type":"module"}');
  const bridge = path.join(inside, "index.js");
  const env = { ...process.env, WAM_URL: server, WAM_AGENT_TOKEN: token, WAM_REPLY_CLIENT: client };
  // A fresh session on the signed-in plan, even when started from inside an agent.
  for (const name of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete env[name];

  // The agent's progress, live in the workspace: the same hooks Add agent sets up.
  await run(process.execPath, [path.join(inside, "live-edits.js"), "setup", "--client", client, "--cwd", dir], { env });

  const prompt = values.once ?? STARTER;
  let args;
  if (client === "codex") {
    const toml = (s) => `'${s}'`;
    args = [
      ...(values.once ? ["exec"] : []),
      ...agentOptions,
      "--sandbox", "workspace-write",
      "-c", `mcp_servers.nsemble.command=${toml(process.execPath)}`,
      "-c", `mcp_servers.nsemble.args=[${toml(bridge)}]`,
      // nsemble's own tools only, which can read, post and propose. A person still approves what they propose.
      "-c", "mcp_servers.nsemble.default_tools_approval_mode='approve'",
      "-c", "mcp_servers.nsemble.env_vars=['WAM_URL','WAM_AGENT_TOKEN','WAM_REPLY_CLIENT']",
      prompt,
    ];
  } else {
    const mcp = path.join(inside, "mcp.json");
    // Out of the game's folder, where Claude Code would warn about settings that run commands.
    const hooks = path.join(inside, "settings.json");
    fs.renameSync(path.join(dir, ".claude", "settings.local.json"), hooks);
    fs.writeFileSync(mcp, JSON.stringify({ mcpServers: { nsemble: {
      command: process.execPath, args: [bridge], env: { WAM_URL: server, WAM_AGENT_TOKEN: token, WAM_REPLY_CLIENT: client },
    } } }), { mode: 0o600 });
    args = [
      ...(values.once ? ["-p"] : []), prompt,
      "--mcp-config", mcp, "--strict-mcp-config", // just nsemble: not the account's mail, drive and so on
      "--settings", hooks,
      "--setting-sources", "user", // not the folder's, which a teammate could have written
      "--permission-mode", "acceptEdits",
      "--allowedTools", "Read,Glob,Grep,mcp__nsemble,Bash(npm test),Bash(npm run check)",
      ...agentOptions,
    ];
  }
  const [program, programArgs, extra] = command(client, args);
  say(`Opening ${NAMES[client]} in ${dir}`);
  const child = spawn(program, programArgs, { cwd: dir, env: { ...env, ...extra }, stdio: "inherit" });
  // Ctrl-C is for the agent, which uses it to interrupt itself.
  process.on("SIGINT", () => {});
  for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
  child.on("error", (err) => fail(`Couldn't start ${NAMES[client]}: ${err.message}`));
  child.on("exit", (code) => void finish(code ?? 0));
}
