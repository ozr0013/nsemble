import "./env.js";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

import express from "express";
import cookieParser from "cookie-parser";
import cors from "cors";

import { authRouter } from "./routes/auth.js";
import { workspacesRouter } from "./routes/workspaces.js";
import { agentRouter } from "./routes/agent.js";
import { attachRealtime } from "./lib/realtime.js";
import { startSessionUpkeep } from "./lib/sessions.js";
import { mcpHttpHandler } from "../../mcp/src/http-handler.js";

const app = express();
const PORT = Number(process.env.PORT ?? 4000);
// Node binds every interface (dual-stack) by default, so a LAN client reaches
// the server at http://<this machine's ip>:PORT. Set HOST to narrow that.
const HOST = process.env.HOST;
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";

// Several UIs may talk to one server (local Vite, the Vercel build, a LAN
// address). WEB_ORIGIN takes a comma-separated list. Native clients (the Mac
// app) are not browsers and are unaffected by CORS.
const ORIGINS = WEB_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean);
app.use(cors({ origin: ORIGINS.length === 1 ? ORIGINS[0] : ORIGINS, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "wam", version: "0.1.0" }));
app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspacesRouter);
app.use("/api/agent", agentRouter);

// MCP over Streamable HTTP at /mcp/<agent token>, so one public URL serves the
// web app and every agent (`claude mcp add --transport http …`). The handler is
// an agent client of this same server: it calls /api/agent over loopback with
// the agent's own token, so scopes and the approval gate apply unchanged.
const selfUrl = `http://${HOST && HOST !== "0.0.0.0" && HOST !== "::" ? HOST : "127.0.0.1"}:${PORT}`;
const mcp = mcpHttpHandler(selfUrl);
app.all(["/mcp", "/mcp/*"], (req, res) => void mcp(req, res, req.method === "POST" ? req.body : undefined));

// Serve the built frontend when it exists, so `npm run build && npm start`
// gives a single-process deployment.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, "../../web/dist");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api|\/ws|\/mcp).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[wam] unhandled", err);
  res.status(500).json({ error: "internal error" });
});

const server = http.createServer(app);
attachRealtime(server);
await startSessionUpkeep();

const onListening = () => {
  console.log(`[wam] api + ws listening on http://${HOST ?? "localhost"}:${PORT}`);
  if (!fs.existsSync(webDist)) console.log(`[wam] frontend dev server expected at ${WEB_ORIGIN}`);
};
if (HOST) server.listen(PORT, HOST, onListening);
else server.listen(PORT, onListening);
