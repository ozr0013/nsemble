#!/usr/bin/env node
/**
 * nsemble MCP bridge, stdio flavor — the "bring your own agent" entry point.
 *
 * A team member points their own assistant (Claude Desktop, Claude Code,
 * Cursor, anything that speaks MCP over stdio) at this process with an agent
 * token. The workspace, not the assistant, is the MCP server: many agents
 * mediate over the same shared state, and every write goes through the
 * approval gate.
 *
 *   WAM_AGENT_TOKEN=wam_... WAM_URL=http://localhost:4000 npx -y @nsemble/mcp
 *
 * (or `wam-mcp` from a checkout, after `npm run build -w mcp`).
 *
 * For clients that can only reach a URL (ChatGPT connectors, hosted agents),
 * run http.ts instead.
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "./tools.js";
import { startAutoShare } from "./autoshare.js";
import { startChatReplies } from "./chat-replies.js";
import { wamUrl } from "./defaults.js";

const baseUrl = wamUrl();
const token = process.env.WAM_AGENT_TOKEN;

if (!token) {
  console.error("WAM_AGENT_TOKEN is required. Create an agent in the workspace UI to get one.");
  process.exit(1);
}

const server = createServer({ baseUrl, token });
await server.connect(new StdioServerTransport());
console.error(`[wam-mcp] connected to ${baseUrl}`);

const replyClient = process.env.WAM_REPLY_CLIENT;
if (replyClient === "codex" || replyClient === "claude") {
  const stopReplies = startChatReplies({ baseUrl, token, client: replyClient });
  process.stdin.once("end", stopReplies);
  server.server.onclose = stopReplies;
}

// Shares this folder's code changes if it opted in as this agent
// (`wam-share setup --as agent`); otherwise does nothing at all.
startAutoShare({
  cwd: process.env.WAM_SHARE_CWD ?? process.cwd(),
  baseUrl,
  token,
  intervalMs: Number(process.env.WAM_SHARE_INTERVAL_MS) || undefined,
});
