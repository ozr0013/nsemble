import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";

const exec = promisify(execFile);
export type TerminalClient = "codex" | "claude";

const credentialsSchema = z.object({
  url: z.string().refine((text) => {
    try {
      const url = new URL(text);
      return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, "Use an HTTP or HTTPS nsemble URL."),
  token: z.string().min(1),
});
export const connectionSchema = credentialsSchema.extend({
  workspace: z.string().regex(/^[a-zA-Z0-9_-]+$/),
  name: z.string().regex(/^[a-zA-Z0-9_-]+$/),
});
export type Connection = z.infer<typeof connectionSchema>;

async function connectionDirectory(root: string, client: TerminalClient) {
  const { stdout } = await exec("git", ["rev-parse", "--absolute-git-dir"], { cwd: root, timeout: 1200 });
  // A linked worktree has its own Git directory, so local pairings never
  // travel with source files or get picked up by another worktree.
  return path.join(stdout.trim(), "nsemble-connections", client);
}

async function connectionFiles(directory: string) {
  const files = await readdir(directory).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return [];
    throw err;
  });
  return files.filter((file) => /^[a-zA-Z0-9_-]+\.json$/.test(file));
}

export async function saveConnection(root: string, client: TerminalClient, connection: Connection) {
  const directory = await connectionDirectory(root, client);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, randomUUID() + ".tmp");
  try {
    const { token, url, workspace } = connection;
    await writeFile(temporary, JSON.stringify({ token, url }), { flag: "wx", mode: 0o600 });
    await rename(temporary, path.join(directory, workspace + ".json"));
  } finally {
    await rm(temporary, { force: true });
  }
  return (await connectionFiles(directory)).length > 1;
}

export async function hookCredentials(root: string, client: TerminalClient) {
  const token = process.env.WAM_AGENT_TOKEN;
  const url = process.env.WAM_URL;
  if (token || url) return token && url ? { token, url } : undefined;

  const directory = await connectionDirectory(root, client);
  const pairings = await connectionFiles(directory);
  // Multiple workspace pairings in one checkout need a session's explicit
  // credentials. Guessing could publish activity to the wrong workspace.
  if (pairings.length !== 1) return;
  const saved = credentialsSchema.safeParse(JSON.parse(await readFile(path.join(directory, pairings[0]), "utf8")));
  return saved.success ? saved.data : undefined;
}

export async function registerConnection(root: string, client: TerminalClient, connection: Connection, bridge: string[]) {
  const { name, token, url } = connection;
  const tokenArg = `WAM_AGENT_TOKEN=${token}`;
  const urlArg = `WAM_URL=${url}`;
  const replyClient = `WAM_REPLY_CLIENT=${client}`;
  const args = client === "codex"
    ? ["mcp", "add", name, "--env", tokenArg, "--env", urlArg, "--env", replyClient, "--", ...bridge]
    : ["mcp", "add", "--env", tokenArg, urlArg, replyClient, "--transport", "stdio", "--scope", "local", name, "--", ...bridge];
  try {
    if (process.platform === "win32") {
      // PowerShell also resolves npm-installed .cmd shims. Keep arguments out
      // of the shell script so paths and credentials stay literal.
      await exec("powershell.exe", [
        "-NoProfile", "-NonInteractive", "-Command",
        "$nsembleArgs = @(ConvertFrom-Json $env:NSEMBLE_REGISTRATION_ARGS); & $env:NSEMBLE_REGISTRATION_CLIENT @nsembleArgs; exit $LASTEXITCODE",
      ], { cwd: root, env: { ...process.env, NSEMBLE_REGISTRATION_CLIENT: client, NSEMBLE_REGISTRATION_ARGS: JSON.stringify(args) } });
    } else {
      await exec(client, args, { cwd: root });
    }
  } catch (cause) {
    // Client errors can include the full registration command and its token.
    const details = cause as { code?: unknown; stderr?: string; stdout?: string };
    const alreadyRegistered = `MCP server ${name} already exists in local config`;
    if (client === "claude" && (details.stderr?.includes(alreadyRegistered) || details.stdout?.includes(alreadyRegistered))) return;
    if (details.code === "ENOENT") throw new Error(`Install ${client === "codex" ? "Codex" : "Claude Code"} and make it available in your terminal.`);
    throw new Error(`Could not register ${name} with ${client === "codex" ? "Codex" : "Claude Code"}.`);
  }
}
