// Bundled with the desktop shell so installed apps need neither tsx nor a
// checkout of the repository to expose the same workspace MCP tools.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/src/tools";
import { startChatReplies } from "../mcp/src/chat-replies";

const token = process.env.WAM_AGENT_TOKEN;
if (!token) throw new Error("Workspace agent token is required.");
const baseUrl = (process.env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
if (process.argv.includes("--chat-replies")) {
  const stop = startChatReplies({
    baseUrl, token, client: "codex", codexPlan: true,
    executable: process.env.NSEMBLE_REPLY_CODEX_BIN,
  });
  process.stdin.resume();
  process.stdin.once("end", stop);
} else {
  void createServer({ baseUrl, token }).connect(new StdioServerTransport())
    .catch(() => { console.error("Could not connect the Ensemble MCP bridge."); process.exitCode = 1; });
}
