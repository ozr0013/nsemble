#!/usr/bin/env node
/**
 * wam-share: share this clone's code changes with an nsemble workspace.
 *
 *   wam-share setup --url http://localhost:4000 --workspace <id> [--email you@x] [--as person|agent]
 *   wam-share                share now (also: `wam-share now`)
 *   wam-share pause          stop sharing and delete what this clone shared
 *   wam-share hook install   share after every commit (hook remove undoes it)
 *   wam-share status         show this clone's sharing settings
 *
 * Runs in the current folder, or --cwd <folder>. From the nsemble repo:
 * `npm run share -w mcp -- <command>` (it uses the folder you ran npm from).
 * The password comes from WAM_PASSWORD, or is asked for without echoing.
 * Everything it stores lives in this clone's own git config, never committed.
 */
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { ensureCloneId, normalizeRepoUrl, readConfig, shareChanges, stopSharing, writeConfig } from "./changes.js";

const run = promisify(execFile);
const HOOK_MARK = "# nsemble: share code changes after each commit (wam-share hook)";

/* --------------------------------- args ---------------------------------- */

const argv = process.argv.slice(2);
const flags = new Map<string, string>();
const words: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith("--")) {
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(a.slice(2), next);
      i++;
    } else flags.set(a.slice(2), "true");
  } else words.push(a);
}
const quiet = flags.has("quiet");
const say = (line: string) => !quiet && console.log(line);
const fail = (message: string): never => {
  console.error(`wam-share: ${message}`);
  process.exit(1);
};

// `npm run share -w mcp` runs in mcp/; INIT_CWD is where the person typed it.
const cwd = path.resolve(
  flags.get("cwd") ?? (process.env.npm_lifecycle_event === "share" && process.env.INIT_CWD ? process.env.INIT_CWD : process.cwd())
);

/* ------------------------------- helpers --------------------------------- */

function ask(question: string, hidden = false): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  if (hidden) {
    // Echo nothing while the password is typed.
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput = (s: string) => {
      if (s.includes(question)) process.stdout.write(s);
    };
  }
  return new Promise((resolve) =>
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    })
  );
}

async function api<T>(base: string, p: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, ...rest } = init;
  const res = await fetch(`${base}${p}`, {
    ...rest,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (res.status === 401 && token) fail("your sign-in has expired; run `wam-share setup` again");
  if (!res.ok) fail(json.error ?? `${p} returned ${res.status}`);
  return json;
}

type WorkspaceLink = { workspace: { name: string; repoUrl: string; baseBranch: string } };

/** A person's clone, ready to share: settings, sign-in, and the workspace's link. */
async function personSetup() {
  const config = await readConfig(cwd);
  if (!config) fail(`${cwd} isn't inside a git repository`);
  if (!config!.share) fail("sharing is off in this clone; run `wam-share setup` to turn it on");
  if (config!.as !== "person") fail("this clone shares as an agent, through its MCP bridge, not as you");
  if (!config!.url || !config!.workspace || !config!.token) fail("this clone isn't set up; run `wam-share setup`");
  const link = await api<WorkspaceLink>(config!.url!, `/api/workspaces/${config!.workspace}`, { token: config!.token! });
  return { config: config!, link: link.workspace };
}

/* -------------------------------- commands ------------------------------- */

async function setup() {
  const url = (flags.get("url") ?? "").replace(/\/$/, "");
  const workspace = flags.get("workspace") ?? "";
  const as = flags.get("as") ?? "person";
  if (!url || !workspace) fail("usage: wam-share setup --url <server> --workspace <id> [--email you@x] [--as person|agent]");
  if (as !== "person" && as !== "agent") fail('--as must be "person" or "agent"');
  if (!(await readConfig(cwd))) fail(`${cwd} isn't inside a git repository`);
  const { stdout: origin } = await run("git", ["remote", "get-url", "origin"], { cwd }).catch(() => fail('this clone has no "origin" remote'));

  if (as === "agent") {
    // The agent's own MCP bridge does the sharing, with its own token.
    await writeConfig(cwd, { share: true, as: "agent", workspace, url, token: null });
    await ensureCloneId(cwd);
    say("Sharing is on for the agent working in this folder. Its MCP bridge shares its changes while it runs.");
    return;
  }

  const email = flags.get("email") ?? (await ask("Email: "));
  const password = process.env.WAM_PASSWORD ?? (await ask("Password: ", true));
  const { token } = await api<{ token: string }>(url, "/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
  const { workspace: ws } = await api<WorkspaceLink>(url, `/api/workspaces/${workspace}`, { token });
  if (!ws.repoUrl) fail(`"${ws.name}" isn't linked to a repo yet; its owner can link one in Team & plan`);
  if (normalizeRepoUrl(origin) !== ws.repoUrl) {
    fail(`this clone is ${normalizeRepoUrl(origin)}, but "${ws.name}" is linked to ${ws.repoUrl}`);
  }
  await writeConfig(cwd, { share: true, as: "person", workspace, url, token });
  await ensureCloneId(cwd);
  say(`Sharing is on: this clone's changes go to "${ws.name}", compared with ${ws.baseBranch}.`);
  await shareNow();
  say("Share again any time with `wam-share`, or on every commit with `wam-share hook install`.");
}

async function shareNow() {
  const { config, link } = await personSetup();
  const via = flags.get("via") === "hook" ? "hook" : "cli";
  const result = await shareChanges({
    cwd,
    baseUrl: config.url!,
    auth: { kind: "person", token: config.token!, workspaceId: config.workspace! },
    baseBranch: link.baseBranch,
    via,
  });
  if (!result.ok) {
    if (result.status === 429) return say("Shared moments ago; nothing new sent yet.");
    fail(result.error);
  } else {
    const what = { created: "started a new session", updated: "updated your session", unchanged: "nothing new since last time" }[
      result.status
    ];
    say(`Shared ${result.summary} with "${link.name}" (${what}).`);
  }
}

async function pause() {
  const config = await readConfig(cwd);
  if (!config) fail(`${cwd} isn't inside a git repository`);
  if (config!.as === "person" && config!.url && config!.workspace && config!.token) {
    const removed = await stopSharing({
      cwd,
      baseUrl: config!.url!,
      auth: { kind: "person", token: config!.token!, workspaceId: config!.workspace! },
    });
    say(`Removed ${removed} shared session${removed === 1 ? "" : "s"} from the workspace.`);
  } else if (config!.as === "agent") {
    say("The agent's MCP bridge removes what it shared the next time it checks; you can also remove it from the workspace.");
  }
  await writeConfig(cwd, { share: false });
  say("Sharing is off for this clone.");
}

async function hookPath() {
  const { stdout } = await run("git", ["rev-parse", "--git-path", "hooks/post-commit"], { cwd });
  return path.resolve(cwd, stdout.trim());
}

async function hook(action: string) {
  const file = await hookPath();
  const existing = await fs.readFile(file, "utf8").catch(() => "");
  const kept = existing
    .split("\n")
    .filter((line, i, all) => line !== HOOK_MARK && all[i - 1] !== HOOK_MARK)
    .join("\n");
  if (action === "remove") {
    await fs.writeFile(file, kept);
    return say("The post-commit hook no longer shares.");
  }
  if (action !== "install") fail("usage: wam-share hook install | hook remove");
  // Runs in the background and ignores failures, so a commit never waits or fails because of it.
  const posix = (p: string) => p.replace(/\\/g, "/");
  const self = posix(fileURLToPath(import.meta.url));
  const command = [posix(process.execPath), ...process.execArgv.map(posix), self, "now", "--quiet", "--via", "hook"]
    .map((part) => `"${part}"`)
    .join(" ");
  const line = `${command} --cwd "$(git rev-parse --show-toplevel)" >/dev/null 2>&1 &`;
  const body = (kept.trim() ? kept.replace(/\n*$/, "\n") : "#!/bin/sh\n") + `${HOOK_MARK}\n${line}\n`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, body, { mode: 0o755 });
  say("Installed: each commit in this clone shares your changes in the background.");
}

async function status() {
  const config = await readConfig(cwd);
  if (!config) fail(`${cwd} isn't inside a git repository`);
  const { token, ...shown } = config!;
  console.log(JSON.stringify({ ...shown, signedIn: Boolean(token) }, null, 2));
}

const [command = "now", sub] = words;
const commands: Record<string, () => Promise<unknown>> = {
  setup,
  now: shareNow,
  pause,
  hook: () => hook(sub ?? ""),
  status,
};
if (!commands[command]) fail(`unknown command "${command}"; try setup, now, pause, hook install, hook remove, status`);
await commands[command]().catch((err: Error) => fail(err.message));
