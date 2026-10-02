import "dotenv/config";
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

const app = express();
const PORT = Number(process.env.PORT ?? 4000);
const WEB_ORIGIN = process.env.WEB_ORIGIN ?? process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";

app.use(cors({ origin: WEB_ORIGIN, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "wam", version: "0.1.0" }));
app.use("/api/auth", authRouter);
app.use("/api/workspaces", workspacesRouter);
app.use("/api/agent", agentRouter);

// Serve the built frontend when it exists, so `npm run build && npm start`
// gives a single-process deployment.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDist = path.resolve(here, "../../web/dist");
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get(/^(?!\/api|\/ws).*/, (_req, res) => res.sendFile(path.join(webDist, "index.html")));
}

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[wam] unhandled", err);
  res.status(500).json({ error: "internal error" });
});

const server = http.createServer(app);
attachRealtime(server);

server.listen(PORT, () => {
  console.log(`[wam] api + ws listening on http://localhost:${PORT}`);
  if (!fs.existsSync(webDist)) console.log(`[wam] frontend dev server expected at ${WEB_ORIGIN}`);
});
