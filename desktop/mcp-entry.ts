// Bundled with the desktop shell so installed apps need neither tsx nor a
// checkout of the repository to expose the same workspace MCP tools.
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer } from "../mcp/src/tools";

const token = process.env.WAM_AGENT_TOKEN;
if (!token) throw new Error("Workspace agent token is required.");
void createServer({ baseUrl: (process.env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, ""), token })
  .connect(new StdioServerTransport())
  .catch(() => { console.error("Could not connect the Ensemble MCP bridge."); process.exitCode = 1; });
