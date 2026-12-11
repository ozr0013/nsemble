/**
 * Keeps one agent's clone of the game in step with the shared copy on the demo
 * host. A little after the agent stops editing, its changes are committed,
 * merged with what the others published meanwhile, and pushed.
 *
 * It does the git work so the agents don't have to: Codex's sandbox can't
 * reach the network or write .git, and "edit a file and it goes live" is the
 * demo. Two things hold a change back, and are reported rather than guessed
 * at: JavaScript that doesn't parse, and two people changing the same lines.
 */
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/**
 * Never published: instructions and settings an agent would load and act on.
 * One teammate's clone must not be able to configure another's agent. The host
 * refuses them too (game-server.mjs).
 */
export const PRIVATE = [".claude", ".codex", ".agents", ".mcp.json", ".vscode", "AGENTS.md", "CLAUDE.md"];
const PATHS = ["--", ".", ...PRIVATE.map((p) => `:(exclude)${p}`)];

/**
 * @param {object} o
 * @param {string} o.dir            the clone
 * @param {string} o.remote         the shared repository (its main branch is the live game)
 * @param {string} o.author         whose name goes on the commits
 * @param {Record<string, string>} [o.env]  for git, such as credentials
 * @param {number} [o.quietMs]      how long the files must sit still first
 * @param {() => Promise<string | null>} [o.liveCommit]  a cheap look at the shared copy's commit, to skip a fetch
 * @param {() => Promise<(() => Promise<void>) | void>} [o.beforePush]  runs with the commits ready to go out; what it returns runs once they have
 * @param {(kind: "conflict" | "syntax", files: string[]) => void} [o.onHeld]  once per problem
 * @param {(line: string) => void} [o.log]
 */
export function createSync({ dir, remote, author, env = {}, quietMs = 4000, liveCommit, beforePush, onHeld = () => {}, log = () => {} }) {
  const gitEnv = {
    ...process.env, GIT_TERMINAL_PROMPT: "0",
    GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: "agent@nsemble.demo", GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: "agent@nsemble.demo",
    ...env,
  };
  const git = async (...args) => {
    const { stdout } = await run("git", ["-c", "core.quotepath=off", "-c", "commit.gpgsign=false", ...args], {
      cwd: dir, env: gitEnv, maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: 60_000,
    });
    return stdout;
  };
  const ask = (...args) => git(...args).then((s) => s.trim(), () => null);
  const list = async (...args) => (await git(...args)).split("\0").filter(Boolean);

  let fingerprint = "";
  let stillSince = 0;
  let held = "";

  /** Reports a problem the first time it's seen, not on every tick. */
  function hold(kind, files) {
    const key = `${kind} ${files.join(" ")}`;
    if (key !== held) onHeld(kind, files);
    held = key;
    return kind;
  }

  async function changedFiles() {
    const entries = await list("status", "--porcelain=v1", "--no-renames", "-z", "--untracked-files=all", ...PATHS);
    return entries.map((e) => e.slice(3));
  }

  /** Whether these files have sat unchanged for a while, so an edit isn't caught halfway. */
  async function settled(files) {
    const stats = await Promise.all(files.map((f) => fs.stat(path.join(dir, f)).then((s) => `${f}:${s.size}:${s.mtimeMs}`, () => `${f}:gone`)));
    const now = stats.join("\n");
    if (now !== fingerprint) {
      fingerprint = now;
      stillSince = Date.now();
    }
    return Date.now() - stillSince >= quietMs;
  }

  /** The JavaScript among these files that doesn't parse. */
  async function unparseable(files) {
    const scripts = files.filter((f) => /\.m?js$/.test(f));
    const results = await Promise.all(scripts.map(async (f) => {
      const full = path.join(dir, f);
      if (!(await fs.stat(full).catch(() => null))) return null; // deleted
      return run(process.execPath, ["--check", full]).then(() => null, () => f);
    }));
    return results.filter(Boolean);
  }

  const summary = (files) => `${files.slice(0, 4).join(", ")}${files.length > 4 ? ` and ${files.length - 4} more` : ""}`;

  async function step() {
    const files = await changedFiles();
    const merging = (await ask("rev-parse", "-q", "--verify", "MERGE_HEAD")) !== null;

    if (merging) {
      const unmerged = await list("diff", "--name-only", "--diff-filter=U", "-z");
      const marked = [];
      for (const f of unmerged) {
        const text = await fs.readFile(path.join(dir, f), "utf8").catch(() => "");
        if (/^(<{7} |>{7} )/m.test(text)) marked.push(f);
      }
      if (marked.length) return hold("conflict", marked);
    }
    if (files.length || merging) {
      if (!(await settled(files))) return "editing";
      const bad = await unparseable(files);
      if (bad.length) return hold("syntax", bad);
      // By name: adding "everything but these" fails outright when one of these is also ignored.
      if (files.length) await git("--literal-pathspecs", "add", "-A", "--", ...files);
      await git("commit", "-q", "--no-verify", "--allow-empty", "-m", merging ? "Merged with the team's changes" : `Changed ${summary(files)}`);
    }

    const known = await ask("rev-parse", "refs/remotes/origin/main");
    const live = liveCommit ? await liveCommit() : null;
    if (!live || live !== known) await git("fetch", "-q", remote, "+refs/heads/main:refs/remotes/origin/main");

    const behind = (await ask("merge-base", "--is-ancestor", "refs/remotes/origin/main", "HEAD")) === null;
    if (behind) {
      try {
        await git("merge", "-q", "--no-edit", "--no-verify", "-m", "Merged with the team's changes", "refs/remotes/origin/main");
      } catch (err) {
        const unmerged = await list("diff", "--name-only", "--diff-filter=U", "-z");
        if (!unmerged.length) throw err; // not a conflict: the agent started editing again, say. Next tick retries.
        return hold("conflict", unmerged);
      }
    }

    const head = await ask("rev-parse", "HEAD");
    if (head === (await ask("rev-parse", "refs/remotes/origin/main"))) {
      held = "";
      return behind ? "updated" : "idle";
    }
    // Each side can parse on its own and not once merged.
    const bad = await unparseable(await list("diff", "--name-only", "-z", "refs/remotes/origin/main", "HEAD"));
    if (bad.length) return hold("syntax", bad);
    const afterPush = await beforePush?.();
    await git("push", "-q", "--no-verify", remote, "HEAD:refs/heads/main");
    await git("update-ref", "refs/remotes/origin/main", head);
    await afterPush?.();
    held = "";
    log(`published: ${(await ask("log", "-1", "--format=%s")) ?? head}`);
    return "published";
  }

  let running = null;
  /** One pass. Calls made while one is running share it. Never throws: a dropped network just means trying again. */
  function tick() {
    running ??= step()
      .catch((err) => {
        log(`sync: ${String(err.stderr || err.message).trim().split("\n").slice(0, 3).join(" | ")}`);
        return "retry";
      })
      .finally(() => { running = null; });
    return running;
  }
  return { tick };
}
