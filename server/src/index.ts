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
import { runnerRouter } from "./routes/coordinator.js";
import { startCoordinatorRunner } from "./lib/runner-process.js";
import { jwtSecret } from "./lib/auth.js";
import { attachRealtime } from "./lib/realtime.js";
import { startSessionUpkeep } from "./lib/sessions.js";
import { MAX_BODY, MAX_SHARE_BODY } from "./lib/limits.js";

jwtSecret(); // Refuse to start with forgeable sessions.

const app = express();
// How many proxies sit in front of the server. Per-IP limits use the address
// this works out; trusting more hops than exist would let a client pick its
// own by sending X-Forwarded-For. Render has one.
app.set("trust proxy", Number(process.env.TRUST_PROXY ?? 0));
const PORT = Number(process.env.PORT ?? 4000);
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";

// Several UIs may talk to one server (local Vite, the Vercel build, a LAN
// address). WEB_ORIGIN takes a comma-separated list. Native clients (the Mac
// app) are not browsers and are unaffected by CORS.
const ORIGINS = WEB_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean);
app.use(cors({ origin: ORIGINS.length === 1 ? ORIGINS[0] : ORIGINS, credentials: true }));
// A code share carries up to 1 MB of patch, which JSON escaping makes larger,
// so its two routes get their own parser first (the general one then skips them).
const shareBody = express.json({ limit: MAX_SHARE_BODY });
app.use("/api/workspaces/:workspaceId/changes", shareBody);
app.use("/api/agent/changes", shareBody);
app.use(express.json({ limit: MAX_BODY }));
app.use(cookieParser());

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "wam", version: "0.1.0" }));
app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspacesRouter);
app.use("/api/agent", agentRouter);
app.use("/api/runner", runnerRouter);

// Serve the built frontend when it exists, so `npm run build && npm start`
// gives a single-process deployment.
const here = path.dirname(fileURLToPath(import.meta.url));
// WEB_DIST serves another build of it, so a demo can't disturb the one a running server is using.
const webDist = process.env.WEB_DIST ?? path.resolve(here, "../../web/dist");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api|\/ws).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.use((err: Error & { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  // Body parsing reports its own client errors: too large, malformed JSON.
  if (err.status && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({ error: err.status === 413 ? "request is too large" : "bad request" });
  }
  console.error("[wam] unhandled", err);
  res.status(500).json({ error: "internal error" });
});

const server = http.createServer(app);
attachRealtime(server);
await startSessionUpkeep();

// Node binds every interface (dual-stack) by default, so a LAN client reaches
// the server at http://<this machine's ip>:PORT. Set HOST to narrow that.
const HOST = process.env.HOST;
const onListening = () => {
  console.log(`[wam] api + ws listening on http://${HOST ?? "localhost"}:${PORT}`);
  startCoordinatorRunner(PORT);
  if (!fs.existsSync(webDist)) console.log(`[wam] frontend dev server expected at ${WEB_ORIGIN}`);
};
if (HOST) server.listen(PORT, HOST, onListening);
else server.listen(PORT, onListening);
