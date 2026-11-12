#!/usr/bin/env node
/**
 * Live demo: run nsemble on this machine and put it on a public HTTPS URL.
 *
 *   npm run demo                  build, start the server, open a tunnel
 *   npm run demo -- --no-build    skip the build (already built)
 *   DEMO_PORT=4400 npm run demo   choose the local port (default 4400)
 *
 * Everyone opens the printed URL in a browser. Each person attaches their own
 * Claude Code with the command the Agents panel gives them, which points at
 * <url>/mcp/<their token>; the server serves MCP over HTTP itself, so nobody
 * needs the repo.
 *
 * The tunnel is a Cloudflare quick tunnel: free, no account, HTTPS and
 * WebSockets, reachable from any network (campus Wi-Fi usually blocks
 * laptop-to-laptop traffic, so a LAN address isn't enough). Its URL changes
 * on every run. Needs cloudflared (brew install cloudflared). On macOS the
 * machine is kept awake while the demo runs. Ctrl-C stops everything.
 */
import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.DEMO_PORT ?? 4400);
const build = !process.argv.includes("--no-build");
const children = [];

const log = (msg) => console.log(`\x1b[38;5;208m[demo]\x1b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\x1b[31m[demo] ${msg}\x1b[0m`);
  stop(1);
};

function stop(code = 0) {
  for (const c of children) {
    // Each child leads its own process group, so npm's grandchildren go too.
    try {
      process.kill(-c.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

function start(cmd, args, opts = {}) {
  const c = spawn(cmd, args, { cwd: root, detached: true, ...opts });
  children.push(c);
  return c;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, seconds, label) {
  for (let i = 0; i < seconds; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(3000) });
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(1000);
  }
  fail(`${label} didn't come up within ${seconds}s (${url})`);
}

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer().once("error", () => resolve(false));
    s.listen(port, () => s.close(() => resolve(true)));
  });
}

// --- preflight ---------------------------------------------------------------
if (spawnSync("cloudflared", ["--version"], { stdio: "ignore" }).status !== 0) {
  fail("cloudflared isn't installed. Run: brew install cloudflared");
}
if (!(await portFree(PORT))) fail(`port ${PORT} is in use. Stop whatever is on it, or run with DEMO_PORT=<another port>.`);

// --- build -------------------------------------------------------------------
if (build) {
  log("building the web app…");
  const b = spawnSync("npm", ["run", "build"], { cwd: root, stdio: "inherit" });
  if (b.status !== 0) fail("build failed");
}

// --- server ------------------------------------------------------------------
log(`starting the server on http://localhost:${PORT} …`);
const server = start("npm", ["start"], {
  env: { ...process.env, PORT: String(PORT), NODE_ENV: "production" },
  stdio: ["ignore", "inherit", "inherit"],
});
server.on("exit", (code) => fail(`the server stopped (exit ${code})`));
await waitFor(`http://127.0.0.1:${PORT}/api/health`, 60, "the server");

// --- tunnel ------------------------------------------------------------------
log("opening a public tunnel…");
// HTTP/2 over TCP 7844 rather than the default QUIC (UDP): it gets through
// campus and hotel networks that drop UDP, and it recovers from a Wi-Fi switch.
const METRICS = `127.0.0.1:${PORT + 10}`;
const tunnel = start("cloudflared", ["tunnel", "--no-autoupdate", "--protocol", "http2", "--metrics", METRICS, "--url", `http://localhost:${PORT}`], {
  stdio: ["ignore", "pipe", "pipe"],
});
tunnel.on("exit", (code) => fail(`the tunnel closed (exit ${code})`));
const publicUrl = await new Promise((resolve) => {
  const timer = setTimeout(() => fail("cloudflared didn't report a URL within 45s"), 45_000);
  const scan = (chunk) => {
    const m = chunk.toString().match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m) {
      clearTimeout(timer);
      resolve(m[0]);
    }
  };
  tunnel.stdout.on("data", scan);
  tunnel.stderr.on("data", scan);
});
// A fresh quick-tunnel hostname takes a few seconds to resolve.
await waitFor(`${publicUrl}/api/health`, 90, "the public URL");

// --- watchdog ----------------------------------------------------------------
// cloudflared keeps running when it loses Cloudflare (a sleep, a network
// switch) and the link just stops answering. Say so loudly instead.
let down = 0;
setInterval(async () => {
  let ready = false;
  try {
    const r = await fetch(`http://${METRICS}/ready`, { signal: AbortSignal.timeout(3000) });
    ready = r.ok;
  } catch {
    /* metrics not answering counts as down */
  }
  if (ready) {
    if (down >= 2) log("the tunnel is back. The link works again.");
    down = 0;
    return;
  }
  down += 1;
  if (down === 2) {
    console.error(
      "\x1b[31m[demo] the tunnel lost its connection to Cloudflare, so the link isn't working.\n" +
        "       It may come back on its own; if it doesn't within a minute, press Ctrl-C and run npm run demo again.\x1b[0m"
    );
  }
}, 15_000).unref();

// --- keep awake, share -------------------------------------------------------
if (process.platform === "darwin") {
  start("caffeinate", ["-dims", "-w", String(process.pid)], { stdio: "ignore" });
  spawnSync("pbcopy", { input: publicUrl });
}

const line = "─".repeat(68);
console.log(`
${line}
  nsemble is live at

     \x1b[1m${publicUrl}\x1b[0m${process.platform === "darwin" ? "   (copied to your clipboard)" : ""}

  Everyone: open that link, register, then "Join an existing workspace"
  with the workspace ID you share.

  Attaching Claude Code: in the workspace, Agents → + attach → Create
  token, then run the copied command in a terminal. It looks like
     claude mcp add --transport http --scope user nsemble ${publicUrl}/mcp/wam_…
  and then, in Claude Code: "Read the nsemble workspace and propose …"

  This link changes every time you run the demo. Ctrl-C stops everything.
${line}
`);
