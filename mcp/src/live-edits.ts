#!/usr/bin/env node
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";
import { isSecretPath } from "./changes.js";

const run = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const hookInput = z.object({
  hook_event_name: z.enum(["UserPromptSubmit", "PreModelRequest", "PostModelRequest", "PreToolUse", "PermissionRequest", "PostToolUse", "Stop", "Interrupt", "SessionEnd"]),
  cwd: z.string(),
  session_id: z.string(),
  turn_id: z.string().optional(),
  agent_id: z.string().nullable().optional(),
  tool_name: z.string().optional(),
  tool_input: z.object({ command: z.string() }).optional(),
  tool_response: z.unknown(),
});

function quote(arg: string) {
  if (process.platform === "win32") return '"' + arg.replace(/\\/g, "/") + '"';
  return "'" + arg.replaceAll("'", "'\\''") + "'";
}

async function setup(cwd: string) {
  const { stdout } = await run("git", ["rev-parse", "--show-toplevel"], { cwd });
  const root = await realpath(stdout.trim());
  const directory = path.join(root, ".codex");
  const target = path.join(directory, "hooks.json");
  const contents = await readFile(target, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return "{}";
    throw err;
  });
  const config = z.object({
    hooks: z.record(z.array(z.object({
      hooks: z.array(z.object({ command: z.string().optional() }).passthrough()),
    }).passthrough())).default({}),
  }).passthrough().parse(JSON.parse(contents));

  const args = [process.execPath];
  if (script.endsWith(".ts")) args.push("--import", createRequire(import.meta.url).resolve("tsx"));
  const command = [...args, script, "hook", "--cwd", root].map(quote).join(" ");
  let added = false;
  for (const event of hookInput.shape.hook_event_name.options) {
    const groups = config.hooks[event] ?? [];
    const existing = groups.flatMap((group) => group.hooks).find((hook) => hook.command === command);
    const timeout = event === "Interrupt" ? 3 : 4;
    if (existing) {
      if (existing.timeout !== timeout) {
        existing.timeout = timeout;
        added = true;
      }
      continue;
    }
    const matcher = /ToolUse$|^PermissionRequest$/.test(event) ? { matcher: "^apply_patch$" } : {};
    const modelRequest = event === "PreModelRequest" || event === "PostModelRequest";
    config.hooks[event] = [...groups, { ...matcher, hooks: [{ type: "command", command, timeout, ...(modelRequest ? { async: true } : {}) }] }];
    added = true;
  }

  if (added) {
    await mkdir(directory, { recursive: true });
    const temp = path.join(directory, `hooks.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(config, null, 2) + "\n", { flag: "wx" });
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }
  console.log("Installed nsemble live-edit hooks in " + target);
  console.log("Launch Codex here with WAM_URL and WAM_AGENT_TOKEN in its environment, then review the hooks in Codex.");
}

function within(root: string, fullPath: string) {
  const relative = path.relative(root, fullPath);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

async function shareablePaths(root: string, cwd: string, patch: string) {
  const paths = new Set<string>();
  for (const match of patch.matchAll(/^\*\*\* (?:Add File|Delete File|Update File|Move to): (.+)$/gm)) {
    const fullPath = path.resolve(cwd, match[1]);
    if (!within(root, fullPath)) continue;
    const relative = path.relative(root, fullPath).split(path.sep).join("/");
    if (!relative || relative.length > 500 || /[\\:\x00-\x1f\x7f]/.test(relative) ||
        relative.split("/").includes(".git") || isSecretPath(relative)) continue;
    paths.add(relative);
  }
  const candidates = [...paths].slice(0, 64);
  if (!candidates.length) return [];
  // --no-index also honours an ignore rule for a path that's already tracked.
  const ignored = await new Promise<Set<string>>((resolve, reject) => {
    const git = execFile("git", ["check-ignore", "--no-index", "-z", "--stdin"], { cwd: root, timeout: 1200 }, (err, stdout) => {
      if (err && err.code !== 1) reject(err);
      else resolve(new Set(stdout.split("\0")));
    });
    git.stdin?.on("error", reject);
    git.stdin?.end(candidates.join("\0") + "\0");
  });
  return candidates.filter((file) => !ignored.has(file)).slice(0, 16);
}

async function hook(root: string) {
  const token = process.env.WAM_AGENT_TOKEN;
  const url = process.env.WAM_URL;

  process.stdin.setEncoding("utf8");
  let body = "";
  for await (const chunk of process.stdin) {
    body += chunk;
    if (body.length > 2 * 1024 * 1024) return;
  }
  const input = hookInput.parse(JSON.parse(body));
  const event = input.hook_event_name;
  if (event === "Stop") process.stdout.write("{}\n");
  if (!token || !url) return;
  const workdir = await realpath(input.cwd);
  if (!within(root, workdir)) return;
  const session = sha256(input.session_id);
  const turn = input.turn_id ? sha256(input.turn_id) : undefined;
  let update: Record<string, unknown> = { phase: "clear", session, turn, outcome: event === "Stop" ? "finished" : "interrupted" };
  if (event === "UserPromptSubmit") {
    if (!turn) return;
    update = { phase: "started", session, turn };
  }
  if (event === "PreModelRequest" || event === "PostModelRequest") {
    if (!turn || input.agent_id) return;
    update = { phase: "heartbeat", session, turn };
  }
  if (event === "PreToolUse" || event === "PermissionRequest" || event === "PostToolUse") {
    const command = input.tool_input?.command;
    if (input.tool_name !== "apply_patch" || !command) return;
    // PermissionRequest doesn't include a tool-use ID. Its command and turn
    // let the approval replace the warning for the same operation.
    const id = sha256(JSON.stringify([input.session_id, input.turn_id, command]));
    const paths = await shareablePaths(root, workdir, command);
    if (event === "PostToolUse") {
      // The hook also fires after an edit fails. Count only the success response.
      const applied = typeof input.tool_response === "string" && input.tool_response.startsWith("Success. Updated the following files:");
      update = { phase: "finished", session, turn, id, applied, paths: paths.length ? paths : undefined };
    } else {
      if (!paths.length) return;
      update = { phase: event === "PreToolUse" ? "editing" : "approval", session, turn, id, paths };
    }
  }
  const response = await fetch(url.replace(/\/+$/, "") + "/api/agent/live-edits", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify(update),
    signal: AbortSignal.timeout(1600),
    redirect: "error",
  });
  if (!response.ok) throw new Error("Live-edit updates failed (HTTP " + response.status + ").");
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { cwd: { type: "string" } },
});
const cwd = values.cwd ?? process.env.INIT_CWD ?? process.cwd();
if (positionals[0] === "setup") {
  await setup(cwd).catch((err: Error) => {
    console.error("nsemble live edits: " + err.message);
    process.exitCode = 1;
  });
} else if (positionals[0] === "hook") {
  // Telemetry is advisory: an offline workspace must leave normal Codex
  // approvals and editing intact.
  await hook(cwd).catch(() => console.error("nsemble live-edit status is unavailable."));
} else {
  console.log("Usage: wam-live-edits setup [--cwd <agent worktree>]");
}
