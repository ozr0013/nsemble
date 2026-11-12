#!/usr/bin/env node
/**
 * nsemble MCP bridge, HTTP flavor (MCP Streamable HTTP transport).
 *
 * For assistants that connect to a URL rather than launching a process:
 * ChatGPT connectors, hosted agents, Claude Code's remote MCP, Codex cloud.
 * One process serves every agent; the agent token is the path, so each URL
 * is one agent in one workspace:
 *
 *   https://<host>/mcp/wam_<agent token>
 *
 * Clients that can send headers may use `Authorization: Bearer wam_…` on
 * `/mcp` instead. Either way the token only ever reaches the nsemble server,
 * and the agent still can only read and propose.
 *
 *   WAM_URL=http://localhost:4000 MCP_PORT=4010 npm run http -w mcp
 */
import http from "node:http";
import { mcpHttpHandler } from "./http-handler.js";

const baseUrl = (process.env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
const port = Number(process.env.MCP_PORT ?? 4010);
const handle = mcpHttpHandler(baseUrl);

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "nsemble-mcp-http", upstream: baseUrl }));
    return;
  }
  void handle(req, res);
});

server.listen(port, () => {
  console.error(`[wam-mcp-http] listening on http://localhost:${port}/mcp/<agent token> → ${baseUrl}`);
});
