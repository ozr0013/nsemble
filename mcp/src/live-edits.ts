#!/usr/bin/env node
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import { z } from "zod";
import { connectionSchema, hookCredentials, registerConnection, saveConnection, type TerminalClient } from "./agent-connections.js";
import { isSecretPath } from "./changes.js";

const run = promisify(execFile);
const script = fileURLToPath(import.meta.url);
const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const codexEvents = ["UserPromptSubmit", "PreModelRequest", "PostModelRequest", "PreToolUse", "PermissionRequest", "PostToolUse", "Stop", "Interrupt", "SessionEnd"] as const;
const claudeEvents = ["UserPromptSubmit", "PreToolUse", "PermissionRequest", "PostToolUse", "PostToolUseFailure", "PermissionDenied", "Stop", "StopFailure", "SessionEnd"] as const;
const claudeFileTools = /^(Edit|Write|MultiEdit|NotebookEdit)$/;
const hookInput = z.object({
  hook_event_name: z.enum([...codexEvents, "PostToolUseFailure", "PermissionDenied", "StopFailure"]),
  cwd: z.string(),
  session_id: z.string(),
  turn_id: z.string().optional(),
  prompt_id: z.string().nullish(),
  agent_id: z.string().nullable().optional(),
  tool_name: z.string().optional(),
  tool_input: z.unknown(),
  tool_response: z.unknown(),
});
type HookInput = z.infer<typeof hookInput>;
const toolInput = z.object({
  command: z.string().optional(),
  file_path: z.string().optional(),
  notebook_path: z.string().optional(),
}).passthrough();

function quote(arg: string) {
  if (process.platform === "win32") return '"' + arg.replace(/\\/g, "/") + '"';
  return "'" + arg.replaceAll("'", "'\\''") + "'";
}

function nodeCommand(entry: string) {
  const args = entry.endsWith(".ts") ? ["--import", createRequire(import.meta.url).resolve("tsx")] : [];
  return [process.execPath, ...args, entry];
}

async function setup(cwd: string, client: TerminalClient) {
  const { stdout } = await run("git", ["rev-parse", "--show-toplevel"], { cwd });
  const root = await realpath(stdout.trim());
  const directory = path.join(root, client === "claude" ? ".claude" : ".codex");
  const target = path.join(directory, client === "claude" ? "settings.local.json" : "hooks.json");
  const contents = await readFile(target, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return "{}";
    throw err;
  });
  const config = z.object({
    hooks: z.record(z.array(z.object({
      hooks: z.array(z.object({ command: z.string().optional() }).passthrough()),
    }).passthrough())).default({}),
  }).passthrough().parse(JSON.parse(contents));

  // Keep the original Codex command so rerunning setup updates its existing hooks.
  const clientArgs = client === "claude" ? ["--client", client] : [];
  const command = [...nodeCommand(script), "hook", "--cwd", root, ...clientArgs].map(quote).join(" ");
  let added = false;
  for (const event of (client === "claude" ? claudeEvents : codexEvents)) {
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
    const matcher = client === "claude"
      ? (["PermissionRequest", "PermissionDenied", "PostToolUseFailure"].includes(event) ? { matcher: claudeFileTools.source } : {})
      : (/ToolUse$|^PermissionRequest$/.test(event) ? { matcher: "^apply_patch$" } : {});
    const modelRequest = event === "PreModelRequest" || event === "PostModelRequest";
    config.hooks[event] = [...groups, { ...matcher, hooks: [{ type: "command", command, timeout, ...(modelRequest ? { async: true } : {}) }] }];
    added = true;
  }

  if (added) {
    await mkdir(directory, { recursive: true });
    const temp = path.join(directory, `hooks.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(config, null, 2) + "\n", { flag: "wx", mode: 0o600 });
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }
  console.log("Installed nsemble live-edit hooks in " + target);
  return root;
}

function within(root: string, fullPath: string) {
  const relative = path.relative(root, fullPath);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

async function shareablePaths(root: string, cwd: string, rawPaths: string[]) {
  const paths = new Set<string>();
  for (const file of rawPaths) {
    const fullPath = path.resolve(cwd, file);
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

async function codexUpdate(input: HookInput, root: string, workdir: string) {
  const event = input.hook_event_name;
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
    const parsed = toolInput.safeParse(input.tool_input);
    const command = parsed.success ? parsed.data.command : undefined;
    if (input.tool_name !== "apply_patch" || !command) return;
    // PermissionRequest doesn't include a tool-use ID. Its command and turn
    // let the approval replace the warning for the same operation.
    const id = sha256(JSON.stringify([input.session_id, input.turn_id, command]));
    const files = Array.from(command.matchAll(/^\*\*\* (?:Add File|Delete File|Update File|Move to): (.+)$/gm), (match) => match[1]);
    const paths = await shareablePaths(root, workdir, files);
    if (event === "PostToolUse") {
      // The hook also fires after an edit fails. Count only the success response.
      const applied = typeof input.tool_response === "string" && input.tool_response.startsWith("Success. Updated the following files:");
      update = { phase: "finished", session, turn, id, applied, paths: paths.length ? paths : undefined };
    } else {
      if (!paths.length) return;
      update = { phase: event === "PreToolUse" ? "editing" : "approval", session, turn, id, paths };
    }
  }
  return update;
}

async function claudeUpdate(input: HookInput, root: string, workdir: string) {
  const event = input.hook_event_name;
  const session = sha256(`claude:${input.session_id}`);
  const turn = input.prompt_id ? sha256(input.prompt_id) : undefined;
  if (event === "UserPromptSubmit") return { phase: "started", session, turn: turn ?? sha256(randomUUID()) };
  if (event === "SessionEnd") return { phase: "clear", session, outcome: "interrupted" };
  const scope = { session, turn, currentTurn: !turn || undefined };
  if (event === "Stop" || event === "StopFailure") {
    return { ...scope, phase: "clear", outcome: event === "Stop" ? "finished" : "failed" };
  }
  if (!["PreToolUse", "PostToolUse", "PermissionRequest", "PostToolUseFailure", "PermissionDenied"].includes(event)) return;

  const parsed = toolInput.safeParse(input.tool_input);
  const args = parsed.success ? parsed.data : undefined;
  const file = args?.file_path ?? args?.notebook_path;
  if (!file || !claudeFileTools.test(input.tool_name ?? "")) return { ...scope, phase: "heartbeat" };
  const paths = await shareablePaths(root, workdir, [file]);
  if (!paths.length) return { ...scope, phase: "heartbeat" };
  // PermissionRequest has no tool-use ID. The input fingerprint links the
  // permission wait to the edit without sharing the input or the file contents.
  const id = sha256(JSON.stringify([session, turn, input.tool_name, args]));
  if (event === "PreToolUse" || event === "PermissionRequest") {
    return { ...scope, phase: event === "PreToolUse" ? "editing" : "approval", id, paths };
  }
  return { ...scope, phase: "finished", id, paths, applied: event === "PostToolUse" };
}

async function hook(root: string, client: TerminalClient) {
  process.stdin.setEncoding("utf8");
  let body = "";
  for await (const chunk of process.stdin) {
    body += chunk;
    if (body.length > 2 * 1024 * 1024) return;
  }
  const input = hookInput.parse(JSON.parse(body));
  if (client === "codex" && input.hook_event_name === "Stop") process.stdout.write("{}\n");
  const workdir = await realpath(input.cwd);
  if (!within(root, workdir)) return;
  const update = await (client === "claude" ? claudeUpdate(input, root, workdir) : codexUpdate(input, root, workdir));
  if (!update) return;
  const credentials = await hookCredentials(root, client);
  if (!credentials) return;
  const { url, token } = credentials;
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
  options: {
    cwd: { type: "string" },
    client: { type: "string", default: "codex" },
    workspace: { type: "string" },
    name: { type: "string" },
    url: { type: "string" },
    token: { type: "string" },
  },
});
const cwd = values.cwd ?? process.env.INIT_CWD ?? process.cwd();
const client = values.client;
if (client !== "codex" && client !== "claude") {
  console.error("Choose --client codex or --client claude.");
  process.exitCode = 1;
} else if (positionals[0] === "connect" || positionals[0] === "setup") {
  try {
    if (positionals[0] === "connect") {
      const connection = connectionSchema.safeParse(values);
      if (!connection.success) throw new Error("Use the full setup command from Team & plan → Connect agent.");
      const root = await setup(cwd, client);
      const bridge = fileURLToPath(new URL(script.endsWith(".ts") ? "./index.ts" : "./index.js", import.meta.url));
      await registerConnection(root, client, connection.data, nodeCommand(bridge));
      const multiple = await saveConnection(root, client, connection.data);
      console.log(`Connected ${connection.data.name}. Start ${client} in ${root} and paste the starter prompt.`);
      if (multiple) console.log("This checkout has multiple workspace connections. Set WAM_URL and WAM_AGENT_TOKEN for the workspace you want to report progress to, or use a separate checkout.");
    } else {
      await setup(cwd, client);
      console.log(`Start ${client} with WAM_URL and WAM_AGENT_TOKEN in its environment, then review the hooks with /hooks.`);
    }
  } catch (err) {
    console.error("nsemble connection: " + (err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
} else if (positionals[0] === "hook") {
  // Telemetry is advisory: an offline workspace must leave normal Codex
  // approvals and editing intact.
  await hook(cwd, client).catch(() => console.error("nsemble live-edit status is unavailable."));
} else {
  console.log("Use the connect command from Team & plan → Connect agent, or run wam-live-edits setup [--client codex|claude] [--cwd <agent worktree>].");
}
