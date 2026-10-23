import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The repo-root .env (one level up) can set NSEMBLE_API_TARGET.
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, repoRoot, "NSEMBLE_");
  const apiTarget =
    process.env.NSEMBLE_API_TARGET || env.NSEMBLE_API_TARGET || "http://localhost:4000";
  const wsTarget = apiTarget.replace(/^http/, "ws");

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        "/api": { target: apiTarget, changeOrigin: true },
        "/ws": { target: wsTarget, ws: true },
      },
    },
  };
});
