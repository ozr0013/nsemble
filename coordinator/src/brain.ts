/**
 * What the coordinator thinks with. Two engines, one tool surface: both see
 * exactly the six nsemble MCP tools any other attached agent sees, so the
 * coordinator has no back door. It reads, posts, and proposes; humans approve.
 *
 *   api          a model API (OpenAI, xAI, Anthropic, or Ollama on the server's
 *                GPU) driven in-process through the desktop app's provider
 *                layer, with the MCP tools served over an in-memory transport.
 *   claude-code  one `claude -p` run per wake, with the stdio MCP bridge
 *                attached. Uses whatever Claude account that machine is
 *                signed into, so no API key is needed.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer, type Binding } from "../../mcp/src/tools.js";
import { complete, PROVIDERS, type Credentials, type Provider, type ToolSpec, type Turn } from "../../desktop/src/llm.js";

export type BrainConfig =
  | { engine: "api"; provider: Provider; model: string; creds: Credentials }
  | { engine: "claude-code"; model?: string; stateDir: string };

export type Wake = { system: string; prompt: string };

/** One wake: the model works until it stops calling tools. Returns its last words. */
export type Brain = { describe: string; run(wake: Wake, log: (line: string) => void): Promise<string> };

const MAX_STEPS = 10;
const MAX_TOOL_RESULT = 12_000;
const CLAUDE_TIMEOUT_MS = 5 * 60 * 1000;

const here = path.dirname(fileURLToPath(import.meta.url));
const mcpEntry = path.resolve(here, "../../mcp/src/index.ts");

/**
 * The tools the claude-code engine may call: exactly the nsemble MCP tools,
 * nothing on the machine it runs on. contracts.test.ts checks this matches
 * mcp/src/tools.ts.
 */
export const COORDINATOR_TOOLS = [
  "wam_context",
  "wam_read_doc",
  "wam_read_events",
  "wam_post_message",
  "wam_propose",
  "wam_list_proposals",
] as const;

export async function createBrain(cfg: BrainConfig, binding: Binding): Promise<Brain> {
  return cfg.engine === "api" ? apiBrain(cfg, binding) : claudeCodeBrain(cfg, binding);
}

async function apiBrain(cfg: Extract<BrainConfig, { engine: "api" }>, binding: Binding): Promise<Brain> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(binding).connect(serverSide);
  const client = new Client({ name: "nsemble-coordinator", version: "0.1.0" });
  await client.connect(clientSide);

  const tools: ToolSpec[] = (await client.listTools()).tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    parameters: t.inputSchema as Record<string, unknown>,
  }));

  return {
    describe: `${PROVIDERS[cfg.provider].label} ${cfg.model}`,
    async run(wake, log) {
      const turns: Turn[] = [
        { role: "system", text: wake.system },
        { role: "user", text: wake.prompt },
      ];
      for (let step = 0; step < MAX_STEPS; step++) {
        const reply = await complete({ provider: cfg.provider, model: cfg.model, turns, tools }, cfg.creds);
        turns.push({ role: "assistant", text: reply.text, toolCalls: reply.toolCalls });
        if (!reply.toolCalls.length) return reply.text?.trim() || "(no reply)";

        for (const call of reply.toolCalls) {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(call.argumentsJSON || "{}") as Record<string, unknown>; } catch { /* empty args */ }
          log(`  → ${call.name} ${summarizeArgs(args)}`);
          let content: string;
          try {
            const result = await client.callTool({ name: call.name, arguments: args });
            content = (result.content as Array<{ type: string; text?: string }>)
              .map((c) => (c.type === "text" ? c.text ?? "" : `[${c.type}]`))
              .join("\n");
            if (result.isError) content = `error: ${content}`;
          } catch (e) {
            content = `error: ${(e as Error).message}`;
          }
          turns.push({ role: "tool", callId: call.id, name: call.name, content: content.slice(0, MAX_TOOL_RESULT) });
        }
      }
      return `(stopped after ${MAX_STEPS} steps)`;
    },
  };
}

async function claudeCodeBrain(cfg: Extract<BrainConfig, { engine: "claude-code" }>, binding: Binding): Promise<Brain> {
  // The MCP bridge runs under this same Node with tsx loaded by absolute URL,
  // so it works without npx on PATH and on Windows.
  const config = {
    mcpServers: {
      nsemble: {
        command: process.execPath,
        args: ["--import", import.meta.resolve("tsx"), mcpEntry],
        env: { WAM_AGENT_TOKEN: binding.token, WAM_URL: binding.baseUrl },
      },
    },
  };
  fs.mkdirSync(cfg.stateDir, { recursive: true });
  const configPath = path.join(cfg.stateDir, "claude-mcp.json");
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), { mode: 0o600 });

  const allowed = COORDINATOR_TOOLS.map((t) => `mcp__nsemble__${t}`).join(",");

  return {
    describe: `Claude Code${cfg.model ? ` ${cfg.model}` : ""}`,
    run(wake, log) {
      // The prompt goes in on stdin and the system prompt from a file, so no
      // multi-line text rides on the command line (Windows runs claude.cmd
      // through a shell, which would mangle it).
      const systemPath = path.join(cfg.stateDir, "system-prompt.txt");
      fs.writeFileSync(systemPath, wake.system);
      const args = [
        "-p",
        "--append-system-prompt-file", systemPath,
        "--mcp-config", configPath,
        "--strict-mcp-config",
        "--allowedTools", allowed,
        "--output-format", "text",
      ];
      if (cfg.model) args.push("--model", cfg.model);

      // Unset the variables a parent Claude Code session sets, so a coordinator
      // started from inside one still runs as a fresh, independent session.
      const env = { ...process.env };
      delete env.CLAUDECODE;
      delete env.CLAUDE_CODE_ENTRYPOINT;

      const windows = process.platform === "win32";
      return new Promise((resolve, reject) => {
        const child = spawn(process.env.CLAUDE_BIN || "claude", windows ? args.map(quoteForCmd) : args, {
          cwd: cfg.stateDir,
          env,
          stdio: ["pipe", "pipe", "pipe"],
          shell: windows,
        });
        child.stdin.end(wake.prompt);
        let out = "";
        let err = "";
        const timer = setTimeout(() => child.kill(), CLAUDE_TIMEOUT_MS);
        child.stdout.on("data", (d: Buffer) => (out += d.toString()));
        child.stderr.on("data", (d: Buffer) => (err += d.toString()));
        child.on("error", (e) => { clearTimeout(timer); reject(new Error(`could not start claude: ${e.message}`)); });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0) return resolve(out.trim() || "(no reply)");
          log(`  claude exited ${code}`);
          reject(new Error((err || out).trim().slice(-500) || `claude exited ${code}`));
        });
      });
    },
  };
}

function quoteForCmd(arg: string): string {
  return /[\s"]/.test(arg) ? `"${arg.replace(/"/g, '""')}"` : arg;
}

function summarizeArgs(args: Record<string, unknown>): string {
  const s = JSON.stringify(args);
  return s === "{}" ? "" : s.length > 140 ? `${s.slice(0, 140)}…` : s;
}
