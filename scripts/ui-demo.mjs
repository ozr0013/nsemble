/**
 * See the code-changes UI with a simulated team, in your own browser.
 *
 *   npm run test:ui              start everything and open the browser
 *   npm run test:ui -- --no-open start everything, print the address
 *
 * Starts a throwaway Postgres and server (never your .env or Neon), runs the
 * team simulation in demo mode (scripts/changes-sim.mjs: Archer, his agent and
 * Luke sharing real git changes), keeps the agent's MCP bridge running so its
 * entry updates live, and serves the web app on its own port, so it doesn't
 * collide with `npm run dev`. Ctrl-C stops it all and deletes the database and
 * the simulated clones.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);
const isWindows = process.platform === "win32";
const LOG = path.join(".check", "ui-demo-server.log");
const TSX = import.meta.resolve("tsx");
/** Short enough that edits show up within seconds; sessions still last the usual 10 minutes. */
const DEMO_TIMINGS = { CODE_SHARE_MIN_INTERVAL_MS: "2000" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dim = (s) => (process.stdout.isTTY ? `\x1b[2m${s}\x1b[0m` : s);
const bold = (s) => (process.stdout.isTTY ? `\x1b[1m${s}\x1b[0m` : s);

/* ------------------------------- cleanup --------------------------------- */

const cleanups = [];
let stopping = false;
async function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  console.log("\nStopping the demo and deleting its data…");
  for (const fn of cleanups.reverse()) await fn().catch(() => {});
  console.log("Done.");
  process.exitCode = code;
  // Some child handles (Vite's file watcher) can linger; nothing is left to do.
  setTimeout(() => process.exit(code), 500).unref();
}
process.on("SIGINT", () => void shutdown(0));
process.on("SIGTERM", () => void shutdown(0));

function kill(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once("exit", () => resolve());
    if (isWindows) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    else child.kill();
    setTimeout(resolve, 5000).unref();
  });
}

/** Any free port on 127.0.0.1, where the database and server listen. */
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

/**
 * True when something already answers on this port, over IPv4 or IPv6. Vite
 * listens on "localhost", which on Windows is often ::1 only, so checking
 * 127.0.0.1 alone would miss another demo (or a dev server) already there.
 */
function portTaken(port) {
  const tryHost = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      socket.setTimeout(500);
      socket.once("connect", () => (socket.destroy(), resolve(true)));
      socket.once("timeout", () => (socket.destroy(), resolve(false)));
      socket.once("error", () => resolve(false));
    });
  return Promise.all([tryHost("127.0.0.1"), tryHost("::1")]).then(([v4, v6]) => v4 || v6);
}

/** 5175 if it's free, else the next free one up to 5184, else any. */
async function webPort() {
  for (let port = 5175; port < 5185; port++) if (!(await portTaken(port))) return port;
  return freePort();
}

async function waitFor(url, what, child, seconds = 60) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`${what} exited (code ${child.exitCode}) before it was ready`);
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not listening yet */
    }
    await sleep(300);
  }
  throw new Error(`${what} did not answer within ${seconds}s`);
}

function showServerLog(lines = 30) {
  if (!fs.existsSync(LOG)) return;
  const tail = fs.readFileSync(LOG, "utf8").trimEnd().split("\n").slice(-lines);
  console.log(`\n  last lines of ${LOG}:\n${tail.map((l) => `    ${l}`).join("\n")}`);
}

/* -------------------------------- stack ---------------------------------- */

async function startDatabase() {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsemble-ui-demo-pg-"));
  const port = await freePort();
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: "postgres", password: "demo", port, persistent: false, onLog: () => {} });
  cleanups.push(async () => {
    await pg.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase("nsemble_demo");
  return `postgres://postgres:demo@127.0.0.1:${port}/nsemble_demo`;
}

async function startServer(databaseUrl) {
  const port = await freePort();
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  const log = fs.openSync(LOG, "w");
  const child = spawn(process.execPath, ["--import", TSX, "server/src/index.ts"], {
    env: { ...process.env, ...DEMO_TIMINGS, PORT: String(port), HOST: "127.0.0.1", DATABASE_URL: databaseUrl, JWT_SECRET: randomBytes(24).toString("hex") },
    stdio: ["ignore", log, log],
    windowsHide: true,
  });
  cleanups.push(() => kill(child));
  const base = `http://127.0.0.1:${port}`;
  await waitFor(`${base}/api/health`, "the server", child);
  return base;
}

function runSimulation(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["--import", TSX, "scripts/changes-sim.mjs"], { env: { ...process.env, ...env }, stdio: "inherit", windowsHide: true });
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

/** The agent's MCP bridge, as if an assistant had it attached: it shares the agent's folder while it runs. */
function startBridge(base, token, cwd) {
  const child = spawn(process.execPath, ["--import", TSX, "mcp/src/index.ts"], {
    env: { ...process.env, WAM_AGENT_TOKEN: token, WAM_URL: base, WAM_SHARE_CWD: cwd, WAM_SHARE_INTERVAL_MS: "3000" },
    stdio: ["pipe", "ignore", "pipe"], // stdin stays open: that's the assistant's end
    windowsHide: true,
  });
  child.stderr.on("data", (d) => {
    for (const line of String(d).trim().split("\n")) if (line.trim()) console.log(dim(`  [agent bridge] ${line.replace(/^\[wam-mcp\] /, "")}`));
  });
  cleanups.push(() => kill(child));
  return child;
}

async function startWeb(apiTarget) {
  const port = await webPort();
  const child = spawn(process.execPath, [path.join(ROOT, "node_modules/vite/bin/vite.js"), "--port", String(port), "--strictPort", "--clearScreen", "false"], {
    cwd: path.join(ROOT, "web"),
    env: { ...process.env, NSEMBLE_API_TARGET: apiTarget },
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  child.stderr.on("data", (d) => process.stderr.write(dim(String(d))));
  cleanups.push(() => kill(child));
  const url = `http://localhost:${port}`;
  await waitFor(url, "the web app", child);
  // Make sure it's our Vite answering, not something that took the port first.
  await sleep(1000);
  if (child.exitCode !== null) throw new Error(`the web app exited (code ${child.exitCode}); is port ${port} in use?`);
  return url;
}

function openBrowser(url) {
  // `start` takes its first quoted argument as a window title, hence the empty one.
  const [cmd, args] = isWindows ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: true, windowsHide: true }).on("error", () => {}).unref();
}

/** Archer's agent keeps working for a few minutes, so its Activity entry updates while you watch. */
function keepAgentWorking(dir) {
  const file = path.join(dir, "docs/server.md");
  const steps = [
    "Health checks answer on /api/health.",
    "Logs go to stdout, one line per request.",
    "Set HOST to listen on another interface.",
    "Shutdown waits for open requests to finish.",
    "PORT=0 picks a free port (handy in tests).",
  ];
  let i = 0;
  const tick = () => {
    if (stopping || i >= steps.length) return;
    fs.appendFileSync(file, `${steps[i]}\n`);
    console.log(dim(`  [simulated agent] Archer's Claude edited docs/server.md (${i + 1} of ${steps.length})`));
    i++;
    timer = setTimeout(tick, 25_000);
  };
  let timer = setTimeout(tick, 40_000);
  cleanups.push(async () => clearTimeout(timer));
}

/** A demo closed with its window rather than Ctrl-C leaves its database and clones in the temp folder. */
function sweepLeftovers() {
  const stale = Date.now() - 12 * 60 * 60 * 1000;
  for (const name of fs.readdirSync(os.tmpdir())) {
    if (!/^nsemble-(ui-demo-pg|sim)-/.test(name)) continue;
    const dir = path.join(os.tmpdir(), name);
    try {
      if (fs.statSync(dir).mtimeMs < stale) fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* in use or already gone */
    }
  }
}

/* --------------------------------- main ---------------------------------- */

console.log(bold("\nnsemble UI demo"));
console.log(dim("A throwaway database, server and simulated team. Your .env and Neon are never touched.\n"));
sweepLeftovers();

try {
  process.stdout.write("  starting a throwaway Postgres… ");
  const databaseUrl = await startDatabase();
  console.log("ok");
  process.stdout.write("  starting the server… ");
  const base = await startServer(databaseUrl);
  console.log(`ok ${dim(`(${base}, log in ${LOG})`)}`);

  const out = path.join(os.tmpdir(), `nsemble-ui-demo-${process.pid}.json`);
  const code = await runSimulation({ ...DEMO_TIMINGS, SIM_DEMO: "1", SIM_DEMO_OUT: out, WAM_URL: base, DATABASE_URL: databaseUrl });
  if (code !== 0 || !fs.existsSync(out)) throw new Error("the simulation failed (see above)");
  const demo = JSON.parse(fs.readFileSync(out, "utf8"));
  fs.rmSync(out, { force: true });
  cleanups.push(async () => fs.rmSync(demo.tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

  startBridge(base, demo.agentToken, demo.dirs.claude);
  process.stdout.write("  starting the web app… ");
  const web = await startWeb(base);
  console.log("ok");
  keepAgentWorking(demo.dirs.claude);

  const signIn = `${web}/login?email=${encodeURIComponent(demo.emails.luke)}`;
  console.log(`
${bold("  The demo is running.")}

  Open      ${signIn}
  Sign in   ${demo.emails.luke} / password123
            (or ${demo.emails.archer}, who owns the workspace and the agent)
  Then      open "Simulated sprint", go to Activity, and click a "changed code" entry.
            "Show whole file" reads a change in context. Team & plan shows the linked repo and who is sharing.
            (The "View on GitLab" links point at a demo repo that doesn't exist.)

  Live      Archer's Claude keeps editing for a few minutes: watch its entry and its NEW markers.
            Edit any file in the agent's clone and it shows up within seconds:
              ${demo.dirs.claude}
            Share Archer's edits from his clone:
              npm run share -w mcp -- now --cwd "${demo.dirs.archer}"

  Stop      Ctrl-C (deletes the database and the clones)
`);
  if (!process.argv.includes("--no-open")) openBrowser(signIn);
} catch (err) {
  console.log(`\n  FAILED: ${err.message}`);
  showServerLog();
  await shutdown(1);
}
