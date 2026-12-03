/**
 * Every check this repo has, in one command. CI runs the same stages
 * (.gitlab-ci.yml), so a green run here means a green pipeline.
 *
 *   npm run check                          every stage
 *   npm run check -- --only unit,e2e       just these
 *
 *   hygiene    no merge-conflict markers, agent tokens or private keys in the repo
 *   typecheck  every workspace
 *   unit       every workspace's unit tests (node:test through tsx)
 *   build      the web app and the MCP bridge
 *   e2e        the real server on a throwaway Postgres: the smoke test, the
 *              CRDT check, the MCP bridge check, the deletion check and the
 *              master-agent check (on a fake model, no API key needed)
 *
 * e2e uses CHECK_DATABASE_URL when it is set (CI sets it to its Postgres
 * service). Otherwise it starts an embedded Postgres in a temp folder and
 * deletes it afterwards, so nothing needs installing. It deliberately ignores
 * DATABASE_URL, which may point at a real database: these checks register
 * users and delete workspaces and an account.
 */
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(ROOT);

const STAGES = ["hygiene", "typecheck", "unit", "build", "e2e"];

/** Code-sharing timings for e2e, so changes-check.mjs waits seconds, not minutes. */
const FAST_CODE_SHARING = { CODE_SHARE_MIN_INTERVAL_MS: "1000", CODE_SESSION_GAP_MS: "8000" };
/**
 * Every e2e script signs people up and in from 127.0.0.1, so the per-IP
 * sign-in limit (lib/limits.ts) would cut the later ones off. The smoke test
 * checks that limit on a server of its own, so lifting it here hides nothing.
 */
const E2E_SERVER_ENV = { ...FAST_CODE_SHARING, RATE_LIMIT_AUTH_IP: "10000" };
/**
 * The coordinator runner the server starts. coordinator-check.mjs runs a fake
 * model as "Ollama" on FAKE_MODEL_PORT; limiting the runner to Ollama means it
 * never sends the made-up keys in that check to a real provider.
 */
const RUNNER_ENV = (modelPort) => ({
  OLLAMA_HOST: `http://127.0.0.1:${modelPort}`,
  COORDINATOR_RUNNER_PROVIDERS: "ollama",
  COORDINATOR_REFRESH_MS: "500",
  COORDINATOR_POLL_MS: "300",
  COORDINATOR_QUIET_MS: "300",
  COORDINATOR_STATE_DIR: path.join(os.tmpdir(), `nsemble-check-coordinator-${process.pid}`),
});
const isWindows = process.platform === "win32";
const SERVER_LOG = path.join(".check", "server.log");

const onlyAt = process.argv.indexOf("--only");
const only = onlyAt > -1 ? (process.argv[onlyAt + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : null;
const unknown = (only ?? []).filter((s) => !STAGES.includes(s));
if (unknown.length || (only && !only.length)) {
  console.error(`Unknown stage "${unknown.join(", ")}". Stages: ${STAGES.join(", ")}`);
  process.exit(2);
}

/** `--e2e a,b` runs only those end-to-end scripts (npm run test:changes uses this). */
const E2E_SCRIPTS = ["smoke", "crdt-check", "mcp-check", "deletion-check", "changes-check", "changes-sim", "coordinator-check"];
const e2eAt = process.argv.indexOf("--e2e");
const E2E = e2eAt > -1 ? (process.argv[e2eAt + 1] ?? "").split(",").map((s) => s.trim()).filter(Boolean) : null;
if (E2E && (!E2E.length || E2E.some((s) => !E2E_SCRIPTS.includes(s)))) {
  console.error(`--e2e takes some of: ${E2E_SCRIPTS.join(", ")}`);
  process.exit(2);
}

/* ------------------------------- plumbing -------------------------------- */

/** Things to undo if the run is interrupted: the server, the embedded Postgres. */
const cleanups = new Set();
process.on("SIGINT", async () => {
  console.log("\nInterrupted; cleaning up…");
  for (const fn of [...cleanups].reverse()) await fn().catch(() => {});
  process.exit(130);
});

/** Runs a command with its output streamed through; resolves to its exit code. */
function run(cmd, args, env = {}) {
  return new Promise((resolve) => {
    // npm is a .cmd script on Windows, which Node only runs through a shell.
    const shell = isWindows && cmd === "npm";
    const child = spawn(cmd, args, { stdio: "inherit", env: { ...process.env, ...env }, shell });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
    child.on("error", (err) => {
      console.error(`  could not start ${cmd}: ${err.message}`);
      resolve(1);
    });
  });
}
const node = (args, env) => run(process.execPath, args, env);
const npm = (...args) => run("npm", args);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/* -------------------------------- stages --------------------------------- */

async function hygiene() {
  // Tracked and new (not ignored) files; the lockfile is all hashes and URLs.
  const rules = [
    ["merge-conflict markers", "^(<<<<<<<|>>>>>>>)( |$)"],
    ["agent tokens", "wam_[0-9a-f]{48}"],
    ["private keys", "-----BEGIN ([A-Z]+ )?PRIVATE KEY-----"],
  ];
  let failed = 0;
  for (const [what, pattern] of rules) {
    // -e, because a pattern starting with "-" would otherwise be read as an option.
    const r = spawnSync("git", ["grep", "--untracked", "-n", "-I", "-E", "-e", pattern, "--", ".", ":!package-lock.json"], {
      encoding: "utf8",
    });
    if (r.status === 1) console.log(`  ok    no ${what} in the repo`);
    else if (r.status === 0) {
      console.log(`  FAIL  ${what} found:\n${r.stdout.replace(/^/gm, "        ")}`);
      failed++;
    } else {
      console.log(`  FAIL  could not search for ${what}: ${r.stderr || r.error?.message}`);
      failed++;
    }
  }
  return failed ? 1 : 0;
}

const typecheck = () => npm("run", "typecheck", "--workspaces");
const unit = () => npm("test", "--workspaces", "--if-present");
const build = () => npm("run", "build");

/** Waits until Postgres answers, since a CI service container can lag the job. */
async function waitForDatabase(url, seconds = 60) {
  const { default: pg } = await import("pg");
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      await client.query("SELECT 1");
      return;
    } catch (err) {
      if (Date.now() > deadline) throw new Error(`database not reachable after ${seconds}s: ${err.message}`);
      await sleep(1000);
    } finally {
      await client.end().catch(() => {});
    }
  }
}

/** Calls `fn` with a throwaway database URL, starting and removing one if needed. */
async function withDatabase(fn) {
  if (process.env.CHECK_DATABASE_URL) {
    const shown = process.env.CHECK_DATABASE_URL.replace(/\/\/[^@]*@/, "//…@");
    console.log(`  database: CHECK_DATABASE_URL (${shown})`);
    await waitForDatabase(process.env.CHECK_DATABASE_URL);
    return fn(process.env.CHECK_DATABASE_URL);
  }
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nsemble-check-pg-"));
  const port = await freePort();
  const pg = new EmbeddedPostgres({ databaseDir: dir, user: "postgres", password: "check", port, persistent: false, onLog: () => {} });
  console.log(`  database: throwaway embedded Postgres on port ${port}`);
  const stop = async () => {
    await pg.stop().catch(() => {});
    fs.rmSync(dir, { recursive: true, force: true });
  };
  cleanups.add(stop);
  try {
    await pg.initialise();
    await pg.start();
    await pg.createDatabase("nsemble_check");
    return await fn(`postgres://postgres:check@127.0.0.1:${port}/nsemble_check`);
  } finally {
    await stop();
    cleanups.delete(stop);
  }
}

async function startServer(databaseUrl, port, jwtSecret, extraEnv = {}) {
  fs.mkdirSync(path.dirname(SERVER_LOG), { recursive: true });
  const log = fs.openSync(SERVER_LOG, "w");
  const child = spawn(process.execPath, ["--import", import.meta.resolve("tsx"), "server/src/index.ts"], {
    env: { ...process.env, ...E2E_SERVER_ENV, ...extraEnv, PORT: String(port), HOST: "127.0.0.1", DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret },
    stdio: ["ignore", log, log],
  });
  const stop = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      child.once("exit", resolve);
      child.kill();
      setTimeout(resolve, 5000).unref();
    });
  cleanups.add(stop);

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`the server exited (code ${child.exitCode}) before it was ready`);
    try {
      if ((await fetch(`${base}/api/health`)).ok) return { base, stop };
    } catch {
      /* not listening yet */
    }
    await sleep(300);
  }
  await stop();
  throw new Error("the server did not answer /api/health within 60s");
}

/** A user, a workspace and two agents for the checks that take tokens as arguments. */
async function fixture(base) {
  const post = async (url, body, token) => {
    const res = await fetch(`${base}${url}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`POST ${url} → ${res.status}`);
    return res.json();
  };
  const { token } = await post("/api/auth/register", {
    email: `check+${Date.now()}@wam.test`,
    password: "password123",
    name: "Check",
  });
  const { workspace } = await post("/api/workspaces", { name: "Check workspace" }, token);
  const agent = (name) => post(`/api/workspaces/${workspace.id}/agents`, { name, scopes: ["read", "propose"] }, token);
  return { token, workspaceId: workspace.id, crdtAgent: (await agent("CRDT check")).token, mcpAgent: (await agent("MCP check")).token };
}

function showServerLog(lines = 40) {
  if (!fs.existsSync(SERVER_LOG)) return;
  const tail = fs.readFileSync(SERVER_LOG, "utf8").trimEnd().split("\n").slice(-lines);
  console.log(`\n  last ${tail.length} lines of ${SERVER_LOG}:\n${tail.map((l) => `    ${l}`).join("\n")}`);
}

async function e2e() {
  return withDatabase(async (databaseUrl) => {
    const jwtSecret = randomBytes(24).toString("hex");
    const modelPort = await freePort();
    let server;
    try {
      server = await startServer(databaseUrl, await freePort(), jwtSecret, RUNNER_ENV(modelPort));
    } catch (err) {
      console.log(`  FAIL  ${err.message}`);
      showServerLog();
      return 1;
    }
    console.log(`  server: ${server.base} (log in ${SERVER_LOG})`);

    const env = { ...FAST_CODE_SHARING, WAM_URL: server.base, DATABASE_URL: databaseUrl, JWT_SECRET: jwtSecret };
    const results = [];
    try {
      const want = (name) => !E2E || E2E.includes(name);
      if (want("smoke")) results.push(["smoke", await node(["scripts/smoke.mjs"], env)]);
      if (want("crdt-check") || want("mcp-check")) {
        const fx = await fixture(server.base);
        if (want("crdt-check")) {
          results.push(["crdt-check", await node(["scripts/crdt-check.mjs", fx.token, fx.workspaceId, fx.crdtAgent], env)]);
        }
        if (want("mcp-check")) results.push(["mcp-check", await node(["scripts/mcp-check.mjs", fx.mcpAgent], env)]);
      }
      if (want("deletion-check")) results.push(["deletion-check", await node(["scripts/deletion-check.mjs"], env)]);
      if (want("changes-check")) results.push(["changes-check", await node(["scripts/changes-check.mjs"], env)]);
      // The simulation imports the TypeScript capture library, so it runs with tsx loaded.
      if (want("changes-sim")) {
        results.push(["changes-sim", await node(["--import", import.meta.resolve("tsx"), "scripts/changes-sim.mjs"], env)]);
      }
      if (want("coordinator-check")) {
        results.push(["coordinator-check", await node(["scripts/coordinator-check.mjs"], { ...env, FAKE_MODEL_PORT: String(modelPort) })]);
      }
    } catch (err) {
      results.push([`setup (${err.message})`, 1]);
    } finally {
      await server.stop();
      cleanups.delete(server.stop);
    }

    const failed = results.filter(([, code]) => code !== 0);
    console.log(`\n  e2e: ${results.map(([name, code]) => `${name} ${code === 0 ? "ok" : "FAILED"}`).join(", ")}`);
    if (failed.length) showServerLog();
    return failed.length ? 1 : 0;
  });
}

/* --------------------------------- main ---------------------------------- */

const runners = { hygiene, typecheck, unit, build, e2e };
const summary = [];
for (const stage of only ?? STAGES) {
  console.log(`\n==> ${stage}`);
  const started = Date.now();
  let code;
  try {
    code = await runners[stage]();
  } catch (err) {
    console.log(`  FAIL  ${err.stack ?? err}`);
    code = 1;
  }
  summary.push([stage, code, (Date.now() - started) / 1000]);
}

console.log("\nSummary");
for (const [stage, code, secs] of summary) {
  console.log(`  ${code === 0 ? "ok  " : "FAIL"}  ${stage.padEnd(10)} ${secs.toFixed(1)}s`);
}
const failed = summary.filter(([, code]) => code !== 0).map(([stage]) => stage);
console.log(failed.length ? `\n${failed.length} stage(s) failed: ${failed.join(", ")}\n` : "\nAll checks passed.\n");
// Set the code and let Node finish on its own: everything was already stopped,
// and process.exit() makes embedded-postgres print a needless warning.
process.exitCode = failed.length ? 1 : 0;
