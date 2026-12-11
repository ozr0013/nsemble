/**
 * The City Slinger demo: you and your Claude Code, and a teammate with their
 * Codex, change one three.js game together through nsemble.
 *
 *   npm run demo:city                 start everything, and print the teammate's link
 *   npm run demo:city -- --no-open    start it, open nothing
 *   npm run demo:city -- --no-tunnel  only on this computer, with no link
 *   npm run demo:city -- --reset      start over: the game, the workspace and the saved API key
 *   npm run demo:city:claude          open Claude Code again, if its window was closed
 *
 * It all runs on this computer, in .city/: its own database (never the one in
 * .env), nsemble, and the game. Two Cloudflare quick tunnels give nsemble and
 * the game a public address each; both change on every start. The game's code
 * lives here too, since its GitHub repository belongs to someone else:
 * game-server.mjs holds the copy both agents publish to.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { packJoin } from "./build.mjs";
import { prepareGame, startGameServer } from "./game-server.mjs";

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(SELF), "../..");
const DIR = path.join(ROOT, ".city");
const STATE = path.join(DIR, "state.json");
const PIDS = path.join(DIR, "pids.json");
const LOG = path.join(DIR, "server.log");
const WEB = path.join(DIR, "web");
const TSX = import.meta.resolve("tsx");
const PORT = Number(process.env.CITY_PORT ?? 4400);
const GAME_PORT = PORT + 1;
const BASE = `http://localhost:${PORT}`;
const GAME = `http://localhost:${GAME_PORT}`;
const OLLAMA = "http://127.0.0.1:11434";

const OWNER = { email: "omar@nsemble.demo", name: "Omar" };
const AGENT_NAME = "Omar's Claude Code";
const SPACE = {
  name: "City Slinger",
  goal: "Make City Slinger, a three.js web-swinging game, more fun to play. Two people and two agents, one game.",
  plan: [
    "1. Pick one change each, in different parts of the game",
    "2. Each person asks their agent to build it",
    "3. Play the result together, then pick the next one",
  ].join("\n"),
  repoUrl: "https://github.com/jackcoldrick90/city-slinger",
  notes: [
    "# City Slinger",
    "",
    "Click a building to fire a web, hold to reel in, let go to fly. Collect pizza, dodge drones.",
    "",
    "## Where things are",
    "- `src/world.js`: every number, such as gravity, speed, colors and sizes",
    "- `src/player.js` and `src/pose.js`: the hero",
    "- `src/enemies.js` and `src/pickups.js`: drones and pizza",
    "- `src/daylight.js` and `src/atmosphere.js`: sky, sun and weather",
    "- `src/hud.js` and `style.css`: what's on screen",
    "",
    "## Ideas",
    "- Give the hero a gold suit and a longer web",
    "- Make it snow",
    "- A golden pizza worth ten",
    "- Slow motion when a drone gets close",
    "",
    "## Decisions",
    "",
  ].join("\n"),
};

const tty = process.stdout.isTTY;
const bold = (s) => (tty ? `\x1b[1m${s}\x1b[0m` : s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const step = (s) => process.stdout.write(`  ${s}… `);
const say = (s) => console.log(`  ${s}`);
const readState = () => JSON.parse(fs.readFileSync(STATE, "utf8"));
const writeState = (s) => fs.writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });

function fail(message) {
  console.error(`\n  ${message}\n`);
  process.exit(1);
}

/* ------------------------------- shutting down ------------------------------ */

const cleanups = [];
let stopping = false;
/** What this started. Written down too, so a start after a force-quit can clear up what was left running. */
const children = new Set();
function keep(child) {
  children.add(child);
  child.once("exit", () => children.delete(child));
  fs.writeFileSync(PIDS, JSON.stringify({ demo: process.pid, children: [...children].map((c) => c.pid) }));
  return child;
}
// The embedded database ends this process by itself on a signal, maybe before shutdown() is through.
process.on("exit", () => {
  for (const child of children) child.kill();
});

const commandOf = (pid) => spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }).stdout;

/** Whether the demo is running. If it was force-quit instead, stops what it left behind. */
async function alreadyRunning() {
  if (!fs.existsSync(PIDS)) return false;
  const pids = JSON.parse(fs.readFileSync(PIDS, "utf8"));
  if (commandOf(pids.demo).includes("demo-city/start.mjs")) return true;
  // Checked by name: the numbers may since belong to something else.
  const left = pids.children.filter((pid) => /cloudflared tunnel|server\/src\/index\.ts/.test(commandOf(pid)));
  for (const pid of left) process.kill(pid);
  for (let i = 0; i < 25 && left.some((pid) => commandOf(pid)); i++) await sleep(200);
  fs.rmSync(PIDS);
  return false;
}

async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log("\n  Stopping the demo (everything in it is kept for next time)…");
  for (const fn of cleanups.reverse()) await fn().catch(() => {});
  process.exit(code);
}

/** Resolves once the process has gone, insisting after five seconds. */
const stopped = (child) => new Promise((resolve) => {
  if (child.exitCode !== null || child.signalCode !== null) return resolve();
  child.once("exit", resolve);
  child.kill();
  setTimeout(() => { child.kill("SIGKILL"); resolve(); }, 5000).unref();
});

/* ---------------------------------- database -------------------------------- */

const reachable = (port, host) => new Promise((resolve) => {
  const socket = net.connect({ port, host });
  const done = (yes) => { socket.destroy(); resolve(yes); };
  socket.setTimeout(500, () => done(false));
  socket.once("connect", () => done(true));
  socket.once("error", () => done(false));
});
const portTaken = async (port) => (await Promise.all([reachable(port, "127.0.0.1"), reachable(port, "::1")])).some(Boolean);

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer().once("error", reject);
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
  const { stdout } = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  // Only ever stop a Postgres running on this very folder: the pid may since belong to something else.
  if (!stdout.includes(dataDir)) return;
  process.kill(pid, "SIGINT"); // Postgres's fast, clean shutdown
  for (let i = 0; i < 50 && fs.existsSync(pidFile); i++) await sleep(200);
}

async function startDatabase() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const databaseDir = path.join(DIR, "pg");
  await stopLeftoverDatabase(databaseDir);
  const port = await freePort();
  const fresh = !fs.existsSync(path.join(databaseDir, "PG_VERSION"));
  const database = new EmbeddedPostgres({
    databaseDir, user: "postgres", password: "demo", port, persistent: true, onLog: () => {}, onError: () => {}, initdbFlags: ["--encoding=UTF8"],
  });
  if (fresh) await database.initialise();
  await database.start();
  cleanups.push(() => database.stop());
  if (fresh) await database.createDatabase("nsemble_city");
  return `postgres://postgres:demo@127.0.0.1:${port}/nsemble_city`;
}

/* ----------------------------------- nsemble --------------------------------- */

function buildWeb() {
  // Without the demo:safe sign-in, which must never end up on a public page.
  const env = { ...process.env, VITE_DEMO_EMAIL: "", VITE_DEMO_PASSWORD: "" };
  const { status, stdout, stderr } = spawnSync("npm", ["run", "build", "-w", "web", "--", "--outDir", WEB, "--emptyOutDir"], { cwd: ROOT, encoding: "utf8", env });
  if (status === 0) return "ok";
  if (fs.existsSync(path.join(WEB, "index.html"))) return "failed, using the last build";
  throw new Error(`the web app didn't build:\n${stdout}${stderr}`);
}

async function startNsemble(databaseUrl, jwtSecret) {
  const log = fs.openSync(LOG, "w");
  const ollama = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(1000) }).then((r) => r.ok, () => false);
  const env = {
    ...process.env,
    // Every setting the root .env could otherwise supply: dotenv never overrides what is already set.
    DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret, SECRETS_KEY: "", PORT: String(PORT), HOST: "127.0.0.1", WEB_ORIGIN: BASE, WEB_DIST: WEB,
    TRUST_PROXY: "1", // the tunnel
    COORDINATOR_RUNNER: "on", COORDINATOR_STATE_DIR: path.join(DIR, "coordinator"),
    // Quicker than the usual pacing: people are watching and waiting for an answer.
    COORDINATOR_POLL_MS: "1500", COORDINATOR_QUIET_MS: "2500", COORDINATOR_MAX_WAIT_MS: "10000",
    COORDINATOR_REFRESH_MS: "2000", COORDINATOR_RETRY_MS: "15000", COORDINATOR_MAX_WAKES_PER_HOUR: "90",
    // Each published change is an entry of its own in Activity, rather than ten minutes of them rolled into one.
    CODE_SESSION_GAP_MS: "2000", CODE_SHARE_MIN_INTERVAL_MS: "500",
    OLLAMA_HOST: ollama ? OLLAMA : "", // a free backup for the master agent
  };
  let child;
  let crashes = 0;
  const launch = () => {
    const started = Date.now();
    child = keep(spawn(process.execPath, ["--import", TSX, "server/src/index.ts"], { cwd: ROOT, env, stdio: ["ignore", log, log] }));
    child.on("exit", (code) => {
      if (stopping) return;
      crashes = Date.now() - started > 60_000 ? 1 : crashes + 1;
      if (crashes > 5) {
        console.error(`\n  nsemble keeps stopping (code ${code}). Its log: ${LOG}`);
        return void shutdown(1);
      }
      say(`nsemble stopped (code ${code}); restarting it.`);
      setTimeout(launch, 1000);
    });
  };
  launch();
  cleanups.push(() => stopped(child));
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; await sleep(250)) {
    if (await fetch(`${BASE}/api/health`).then((r) => r.ok, () => false)) return;
  }
  throw new Error("nsemble didn't start within a minute");
}

async function call(route, { token, method = "GET", body } = {}) {
  const res = await fetch(`${BASE}/api${route}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  });
  return { ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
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
  const credentials = { email: OWNER.email, password: state.password };
  let session = await call("/auth/login", { method: "POST", body: credentials });
  if (!session.ok) session = { json: await need("/auth/register", { method: "POST", body: { ...credentials, name: OWNER.name } }) };
  const token = session.json.token;

  if (!state.workspaceId || !(await call(`/workspaces/${state.workspaceId}`, { token })).ok) {
    const { workspace } = await need("/workspaces", { token, method: "POST", body: { name: SPACE.name, goal: SPACE.goal } });
    await need(`/workspaces/${workspace.id}`, { token, method: "PATCH", body: { plan: SPACE.plan, repoUrl: SPACE.repoUrl, baseBranch: "main" } });
    await need(`/workspaces/${workspace.id}/doc`, { token, method: "POST", body: { kind: "doc.append", docKey: "notes", content: SPACE.notes } });
    state.workspaceId = workspace.id;
    state.agentToken = undefined;
  }
  if (!state.agentToken || !(await call("/agent/context", { token: state.agentToken })).ok) {
    const created = await need(`/workspaces/${state.workspaceId}/agents`, { token, method: "POST", body: { name: AGENT_NAME } });
    state.agentToken = created.token;
  }
  writeState(state);
  return token;
}

/* ----------------------------------- tunnels --------------------------------- */

/** Gives a local port a public address, or throws. */
async function openTunnel(port) {
  const metrics = await freePort();
  // HTTP/2 rather than the default QUIC: campus and hotel networks often drop UDP.
  const child = spawn("cloudflared", ["tunnel", "--no-autoupdate", "--protocol", "http2", "--metrics", `127.0.0.1:${metrics}`, "--url", `http://127.0.0.1:${port}`], { stdio: ["ignore", "ignore", "pipe"] });
  if (child.pid) keep(child);
  cleanups.push(() => stopped(child));
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Cloudflare didn't give out an address within 45 seconds")), 45_000);
    let text = "";
    child.stderr.on("data", (chunk) => {
      text = (text + chunk).slice(-4000);
      const found = text.match(/https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/);
      if (found) { clearTimeout(timer); resolve(found[0]); }
    });
    child.once("error", (err) => { clearTimeout(timer); reject(err.code === "ENOENT" ? new Error("cloudflared isn't installed. Run: brew install cloudflared") : err); });
    child.once("exit", () => { clearTimeout(timer); reject(new Error(`cloudflared stopped. Its last words:\n${text.trim().split("\n").slice(-3).join("\n")}`)); });
  });
  return { url, child, ready: () => fetch(`http://127.0.0.1:${metrics}/ready`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false) };
}

async function openTunnelPatiently(port) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await openTunnel(port);
    } catch (err) {
      if (attempt === 3 || /isn't installed/.test(err.message)) throw err;
      await sleep(4000 * attempt);
    }
  }
}

/** A lost tunnel fails silently: the link just stops answering. So say so. */
function watch(tunnels) {
  const down = new Map();
  setInterval(() => void (async () => {
    for (const [name, t] of Object.entries(tunnels)) {
      const ready = await t.ready();
      const misses = ready ? 0 : (down.get(name) ?? 0) + 1;
      if (ready && (down.get(name) ?? 0) >= 2) say(`The link to ${name} works again.`);
      down.set(name, misses);
      if (misses === 2) say(bold(`The link to ${name} stopped working. If it isn't back in a minute, press Ctrl-C and start again, then send the new link.`));
    }
  })(), 10_000).unref();
}

/* ------------------------------------ start ---------------------------------- */

function open(target) {
  if (process.platform === "darwin") spawn("open", [target], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
}

/** Opens Claude Code in its own Terminal window, by way of a file macOS runs on opening. */
function openClaudeWindow() {
  const file = path.join(DIR, "Claude Code.command");
  const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  // A new Terminal window may have another PATH than this one.
  fs.writeFileSync(file, `#!/bin/zsh\nclear\nexport PATH=${quote(process.env.PATH ?? "")}\nexec ${quote(process.execPath)} ${quote(SELF)} claude\n`, { mode: 0o755 });
  open(file);
}

/** Claude Code joins exactly as a teammate's agent does, from this computer's address. */
function runClaude(extra) {
  if (!fs.existsSync(STATE)) fail("The demo hasn't been started yet. Run: npm run demo:city");
  const { status } = spawnSync(process.execPath, [path.join(DIR, "join-package", "join.js"), "claude", "--server", BASE, ...extra], {
    stdio: "inherit", cwd: DIR, env: { ...process.env, WAM_AGENT_TOKEN: readState().agentToken },
  });
  process.exit(status ?? 1);
}

function printLinks(state, master) {
  const { links } = state;
  console.log(`
${bold("  Ready.")}

  ${bold("Send this to Luke")}   ${links.invite ?? "(no link: started without a tunnel)"}
  ${bold("nsemble")}             ${BASE}/w/${state.workspaceId}
  ${bold("The game")}            ${GAME}${links.game ? `\n                      ${links.game} for everyone else` : ""}
  ${bold("Your sign-in")}        ${OWNER.email} / ${state.password}${master ? `\n  ${bold("Master agent")}        ${master}` : ""}

  Keep this window open: closing it stops the demo, and the link changes next time.
  Guide: docs/DEMO-CITY.md
`);
}

async function main() {
  const flag = (name) => process.argv.includes(`--${name}`);
  console.log(bold("\n  City Slinger, built with nsemble\n"));

  if (await alreadyRunning()) {
    if (flag("reset")) fail("The demo is running. Stop it first (Ctrl-C in its window), then reset it.");
    const state = readState();
    if (!state.links) fail("It's still starting. Give it a moment.");
    say("It's already running.");
    return printLinks(state);
  }
  for (const port of [PORT, GAME_PORT]) {
    if (await portTaken(port)) fail(`Something else is using port ${port}. Stop it, or run with CITY_PORT=<another port>.`);
  }
  if (flag("reset")) {
    await stopLeftoverDatabase(path.join(DIR, "pg"));
    fs.rmSync(DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const state = fs.existsSync(STATE) ? readState() : {
    jwtSecret: randomBytes(32).toString("hex"),
    // The public link reaches the sign-in page, so this can't be one anyone could guess.
    password: randomBytes(9).toString("base64url"),
    id: randomBytes(3).toString("hex"),
  };
  delete state.links; // last time's
  // Saved before it is first used: the API key is sealed with it, so losing it would mean pasting the key again.
  writeState(state);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void shutdown(0));

  try {
    step("building nsemble");
    console.log(buildWeb());
    const joinFile = await packJoin(path.join(DIR, "join"));
    step("getting the game");
    const original = prepareGame(DIR);
    console.log("ok");
    step("starting nsemble");
    const databaseUrl = await startDatabase();
    await startNsemble(databaseUrl, state.jwtSecret);
    const token = await seed(state);
    console.log("ok");
    step("starting the game");
    cleanups.push(await startGameServer({ dir: DIR, port: GAME_PORT, databaseUrl, workspaceId: state.workspaceId, log: say }));
    console.log("ok");

    let tunnels = null;
    if (!flag("no-tunnel")) {
      step("opening the public links");
      try {
        const [nsemble, game] = await Promise.all([openTunnelPatiently(PORT), openTunnelPatiently(GAME_PORT)]);
        tunnels = { nsemble, "the game": game };
        // A new address takes a few seconds to exist, and asking too early can make "no such address" stick.
        await sleep(5000);
        let up = false;
        for (let i = 0; i < 20 && !up; i++) {
          up = (await Promise.all([`${nsemble.url}/api/health`, `${game.url}/__version`].map((u) => fetch(u, { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false)))).every(Boolean);
          if (!up) await sleep(2000);
        }
        console.log(up ? "ok" : "opened, but this computer can't see them yet");
      } catch (err) {
        console.log(`failed\n\n  ${err.message}\n\n  Everything works on this computer, but there's no link for Luke. Check the internet and start again.`);
      }
    }
    fs.writeFileSync(path.join(WEB, "demo.json"), JSON.stringify({
      id: state.id, original, join: joinFile,
      public: tunnels?.nsemble.url ?? BASE,
      game: { local: GAME, public: tunnels?.["the game"].url ?? GAME },
    }));
    state.links = {};
    if (tunnels) {
      const invite = await need(`/workspaces/${state.workspaceId}/invites`, { token, method: "POST", body: { expiresInHours: 48 } });
      state.links = { invite: `${tunnels.nsemble.url}/invite/${invite.token}`, game: tunnels["the game"].url };
      watch(tunnels);
      if (process.platform === "darwin" && !flag("no-open")) spawnSync("pbcopy", { input: state.links.invite });
    }
    writeState(state);

    if (process.platform === "darwin") spawn("caffeinate", ["-dims", "-w", String(process.pid)], { stdio: "ignore" }).on("error", () => {});
    const master = await need(`/workspaces/${state.workspaceId}/coordinator`, { token });
    printLinks(state, master.configured ? `on (${master.providerLabel} ${master.model})` : "not on yet: Team & plan, Master Agent, paste your API key");
    if (!flag("no-open")) {
      const to = `/w/${state.workspaceId}`;
      open(`${BASE}/login#${new URLSearchParams({ "demo-email": OWNER.email, "demo-password": state.password, to })}`);
      open(GAME);
      openClaudeWindow();
    }
  } catch (err) {
    console.error(`\n  FAILED: ${err.message}\n  nsemble's log: ${LOG}`);
    await shutdown(1);
  }
}

const [subcommand, ...rest] = process.argv.slice(2);
if (subcommand === "claude") runClaude(rest);
else await main();
