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
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { agentCall, createServer } from "./tools.js";

const baseUrl = (process.env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
const port = Number(process.env.MCP_PORT ?? 4010);

function send(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve(undefined);
      try { resolve(JSON.parse(raw)); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

function tokenFrom(req: http.IncomingMessage, pathname: string): string | null {
  const m = pathname.match(/^\/mcp\/(wam_[A-Za-z0-9]+)\/?$/);
  if (m) return m[1];
  const header = req.headers.authorization;
  if (pathname.replace(/\/$/, "") === "/mcp" && header?.startsWith("Bearer ")) return header.slice(7);
  return null;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");

  if (url.pathname === "/health") return send(res, 200, { ok: true, service: "nsemble-mcp-http", upstream: baseUrl });

  const token = tokenFrom(req, url.pathname);
  if (!token) return send(res, 404, { error: "use /mcp/<agent token> or Authorization: Bearer <agent token> on /mcp" });

  let body: unknown;
  try {
    body = req.method === "POST" ? await readBody(req) : undefined;
  } catch {
    return send(res, 400, { error: "body must be JSON" });
  }

  // Check the token once per session, at initialize. It also marks the agent
  // as connected in the workspace, so the team sees ChatGPT (or whoever) arrive.
  const method = (body as { method?: string } | undefined)?.method;
  if (method === "initialize") {
    try {
      await agentCall({ baseUrl, token }, "/context");
    } catch (e) {
      return send(res, 401, { error: (e as Error).message });
    }
  }

  // Stateless: a fresh server + transport per request. No session ids, no
  // resumption; every call carries the token, and the workspace holds the state.
  const mcp = createServer({ baseUrl, token });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void mcp.close();
  });
  try {
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    console.error("[wam-mcp-http] request failed", e);
    if (!res.headersSent) send(res, 500, { error: "internal error" });
  }
});

server.listen(port, () => {
  console.error(`[wam-mcp-http] listening on http://localhost:${port}/mcp/<agent token> → ${baseUrl}`);
});
