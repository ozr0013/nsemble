import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The repo-root .env (one level up) can set NSEMBLE_API_TARGET.
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
  const preview = mode === "ui-preview";
  const env = loadEnv(mode, repoRoot, "NSEMBLE_");
  const apiTarget =
    process.env.NSEMBLE_API_TARGET || env.NSEMBLE_API_TARGET || "http://localhost:4000";
  const wsTarget = apiTarget.replace(/^http/, "ws");

  return {
    plugins: [react(), ...(preview ? [{
      name: "ui-preview-health",
      configureServer(server: import("vite").ViteDevServer) {
        server.middlewares.use("/__ui-preview", (_req, res) => {
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ service: "nsemble-ui-preview" }));
        });
      },
    }] : [])],
    server: {
      port: 5173,
      proxy: preview ? undefined : {
        "/api": { target: apiTarget, changeOrigin: true },
        "/ws": { target: wsTarget, ws: true },
        "/mcp": { target: apiTarget, changeOrigin: true },
      },
    },
  };
});
