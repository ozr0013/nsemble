/**
 * The MCP Streamable HTTP handler, shared by the standalone bridge (`http.ts`)
 * and the nsemble server, which mounts it at `/mcp` so one public URL serves
 * the web app and every agent's MCP connection.
 *
 * Either way the handler is an ordinary agent client: each tool call goes to
 * the agent API at `baseUrl` with the agent's own token, so the approval gate
 * and scopes apply exactly as they do for the stdio bridge.
 *
 *   POST /mcp/wam_<agent token>                       token in the path
 *   POST /mcp   Authorization: Bearer wam_<token>     token in a header
 */
import type http from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { agentCall, createServer } from "./tools.js";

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
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(e);
      }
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

/**
 * Returns a handler for requests under `/mcp`. `parsedBody` is for hosts that
 * have already consumed the request stream (Express's json parser); without it
 * the handler reads the body itself.
 */
export function mcpHttpHandler(baseUrl: string) {
  const upstream = baseUrl.replace(/\/$/, "");
  return async (req: http.IncomingMessage, res: http.ServerResponse, parsedBody?: unknown) => {
    // Express strips a mount path from req.url; originalUrl keeps it.
    const raw = (req as { originalUrl?: string }).originalUrl ?? req.url ?? "/";
    const url = new URL(raw, "http://localhost");

    const token = tokenFrom(req, url.pathname);
    if (!token) return send(res, 404, { error: "use /mcp/<agent token> or Authorization: Bearer <agent token> on /mcp" });

    let body = parsedBody;
    if (body === undefined && req.method === "POST") {
      try {
        body = await readBody(req);
      } catch {
        return send(res, 400, { error: "body must be JSON" });
      }
    }

    // Check the token once per session, at initialize. It also marks the agent
    // as connected in the workspace, so the team sees ChatGPT (or whoever) arrive.
    const method = (body as { method?: string } | undefined)?.method;
    if (method === "initialize") {
      try {
        await agentCall({ baseUrl: upstream, token }, "/context");
      } catch (e) {
        return send(res, 401, { error: (e as Error).message });
      }
    }

    // Stateless: a fresh server + transport per request. No session ids, no
    // resumption; every call carries the token, and the workspace holds the state.
    const mcp = createServer({ baseUrl: upstream, token });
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
  };
}
