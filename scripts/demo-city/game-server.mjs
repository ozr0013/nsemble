/**
 * Serves the game everyone plays, and the git repository both agents publish
 * to. It has its own port, and so its own web address, on purpose: the game is
 * code agents wrote, and on nsemble's address it could read people's sign-ins.
 *
 *   /                        the game, reloading itself when someone changes it
 *   /__version               what's live: commit, who, when
 *   /api/scores              the game's leaderboard (its real one is on Vercel)
 *   /git/city-slinger.git    the shared repository; agents of the workspace only
 *   /nsemble-join-*.tgz      what `npx` runs on a teammate's computer (join.mjs)
 */
import { execFile, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import express from "express";
import pg from "pg";

import { PRIVATE } from "./sync.mjs";

const run = promisify(execFile);
const REPO = "https://github.com/jackcoldrick90/city-slinger.git";
/** The version the demo was tested with. */
const COMMIT = "3e9582e";
export const BARE = "city-slinger.git";

/** Only main, only forward, and never the files that configure someone's agent. */
const PRE_RECEIVE = `#!/bin/sh
while read old new ref; do
  if [ "$ref" != refs/heads/main ]; then echo "only main can be pushed"; exit 1; fi
  bad=$(git diff --name-only "$old" "$new" | grep -E '^(${PRIVATE.map((p) => p.replaceAll(".", "\\.")).join("|")})(/|$)')
  if [ -n "$bad" ]; then echo "agent settings can't be shared: $bad"; exit 1; fi
done
`;

/** Downloads the game the first time, and leaves it alone after that. Returns the commit it starts from. */
export function prepareGame(dir) {
  const bare = path.join(dir, BARE);
  const site = path.join(dir, "game");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (!fs.existsSync(bare)) {
    const partial = `${bare}.partial`;
    fs.rmSync(partial, { recursive: true, force: true });
    git(dir, "clone", "-q", "--bare", "--single-branch", "--branch", "main", REPO, partial);
    git(partial, "update-ref", "refs/heads/main", git(partial, "rev-parse", `${COMMIT}^{commit}`));
    git(partial, "tag", "original", "main");
    fs.renameSync(partial, bare);
  }
  fs.writeFileSync(path.join(bare, "hooks/pre-receive"), PRE_RECEIVE, { mode: 0o755 });
  git(bare, "config", "receive.denyNonFastForwards", "true");
  git(bare, "config", "receive.denyDeletes", "true");
  if (!fs.existsSync(site)) git(dir, "clone", "-q", bare, site);
  return git(bare, "rev-parse", "original^{commit}");
}

/** Runs in the game's page: says who changed it, then reloads. */
const RELOADER = `<script>(() => {
  let live;
  const poll = async () => {
    try {
      const next = await (await fetch("/__version", { cache: "no-store" })).json();
      if (live && next.commit !== live) {
        const note = document.createElement("div");
        note.textContent = next.by + " changed the game. Reloading…";
        note.style.cssText = "position:fixed;top:24px;left:50%;transform:translateX(-50%);z-index:9999;background:#ff6b47;color:#111;font:600 16px system-ui;padding:12px 20px;border-radius:6px";
        document.body.append(note);
        return setTimeout(() => location.reload(), 1800);
      }
      live = next.commit;
    } catch {}
    setTimeout(poll, 2000);
  };
  poll();
})();</script>`;

export async function startGameServer({ dir, port, databaseUrl, workspaceId, log = () => {} }) {
  const bare = path.join(dir, BARE);
  const site = path.join(dir, "game");
  const scoresFile = path.join(dir, "scores.json");
  const db = new pg.Pool({ connectionString: databaseUrl, max: 3 });
  db.on("error", () => {}); // the database stops first on the way down

  let live;
  async function deploy() {
    await run("git", ["fetch", "-q", "origin", "main"], { cwd: site });
    await run("git", ["reset", "-q", "--hard", "origin/main"], { cwd: site });
    const { stdout } = await run("git", ["log", "-1", "--format=%H%x00%an%x00%cI%x00%s"], { cwd: site });
    const [commit, by, at, what] = stdout.trim().split("\0");
    if (live && live.commit !== commit) log(`${by} changed the game: ${what}`);
    live = { commit, by, at, what };
  }
  let deploying = deploy();
  await deploying;

  const app = express();
  app.disable("x-powered-by");
  app.get("/__version", (_req, res) => res.set("cache-control", "no-store").json(live));

  /* ------------------------------ leaderboard ------------------------------ */

  let scores = [];
  try { scores = JSON.parse(fs.readFileSync(scoresFile, "utf8")); } catch { /* none yet */ }
  app.get("/api/scores", (_req, res) => res.set("cache-control", "no-store").json(scores));
  app.post("/api/scores", express.json({ limit: "2kb" }), (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 12) : "";
    const distance = Math.round(Number(req.body?.distance));
    if (!name || !(distance >= 0 && distance <= 100_000)) return res.status(400).json({ error: "invalid score" });
    const cause = ["drone", "fuel", "fall"].includes(req.body.cause) ? req.body.cause : "fall";
    scores = [...scores, { name, distance, cause }].sort((a, b) => b.distance - a.distance).slice(0, 20);
    fs.writeFileSync(scoresFile, JSON.stringify(scores));
    res.status(201).json({ ok: true });
  });

  /* ----------------------------------- git --------------------------------- */

  const backend = path.join(execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim(), "git-http-backend");

  /** The agent whose token this is, if it belongs to the demo's workspace and hasn't been removed. */
  async function agentFrom(req) {
    const [scheme, value] = (req.headers.authorization ?? "").split(" ");
    if (scheme !== "Basic" || !value) return null;
    const token = Buffer.from(value, "base64").toString().split(":").slice(1).join(":");
    const { rows } = await db.query(
      "select name, control from agents where token_hash = $1 and workspace_id = $2 and revoked_at is null",
      [createHash("sha256").update(token).digest("hex"), workspaceId]
    );
    return rows[0] ?? null;
  }

  app.use("/git", (req, res, next) => void (async () => {
    const agent = await agentFrom(req);
    if (!agent) return res.status(401).set("www-authenticate", 'Basic realm="nsemble"').end();
    const pushing = req.path.endsWith("/git-receive-pack") || req.query.service === "git-receive-pack";
    // Pausing or stopping an agent in nsemble stops it publishing, too.
    if (pushing && agent.control !== "running") return res.status(403).send(`${agent.name} is ${agent.control} in nsemble`);

    const cgi = spawn(backend, [], {
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME,
        GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: agent.name, REMOTE_ADDR: "127.0.0.1",
        REQUEST_METHOD: req.method, PATH_INFO: decodeURIComponent(req.path), QUERY_STRING: req.url.split("?")[1] ?? "",
        CONTENT_TYPE: req.headers["content-type"] ?? "", CONTENT_LENGTH: req.headers["content-length"] ?? "",
        HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "", GIT_PROTOCOL: req.headers["git-protocol"] ?? "",
      },
      stdio: ["pipe", "pipe", "ignore"],
    });
    cgi.on("error", next);
    cgi.stdin.on("error", () => {}); // it may answer without reading everything
    req.pipe(cgi.stdin);
    let head = Buffer.alloc(0);
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end === -1) return;
      cgi.stdout.off("data", onData);
      for (const line of head.subarray(0, end).toString().split("\r\n")) {
        const at = line.indexOf(": ");
        const [name, value] = [line.slice(0, at), line.slice(at + 2)];
        if (name.toLowerCase() === "status") res.status(Number.parseInt(value, 10));
        else res.set(name, value);
      }
      res.write(head.subarray(end + 4));
      cgi.stdout.pipe(res, { end: false });
    };
    cgi.stdout.on("data", onData);
    cgi.on("close", () => void (async () => {
      if (req.path.endsWith("/git-receive-pack")) {
        // In turn, so two pushes close together can't check out over each other. Before the reply ends, so "published" means live.
        deploying = deploying.then(deploy).catch((err) => log(`couldn't update the game: ${err.message}`));
        await deploying;
      }
      res.end();
    })());
  })().catch(next));

  /* ---------------------------------- files -------------------------------- */

  app.get(["/", "/index.html"], (_req, res) => {
    const page = fs.readFileSync(path.join(site, "index.html"), "utf8");
    res.set("cache-control", "no-store").type("html").send(page.includes("</body>") ? page.replace("</body>", `${RELOADER}</body>`) : page + RELOADER);
  });
  app.use(express.static(path.join(dir, "join"), { index: false }));
  // Checked for changes every time (a 304 when there are none), so a reload always gets the new code.
  app.use(express.static(site, { index: false, dotfiles: "deny", cacheControl: false, setHeaders: (res) => res.setHeader("cache-control", "no-cache") }));

  const server = await new Promise((resolve, reject) => {
    const s = app.listen(port, "127.0.0.1", () => resolve(s)).once("error", reject);
  });
  return async () => {
    server.closeAllConnections();
    server.close();
    await db.end();
  };
}
