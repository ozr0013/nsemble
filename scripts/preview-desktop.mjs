/** Builds Electron, starts (or reuses) the isolated UI preview, then opens it. */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const root = fileURLToPath(new URL("..", import.meta.url));
const origin = "http://localhost:5174";
let vite;
let electron;

function launch(command, args, options = {}) {
  const child = spawn(command, args, { cwd: root, stdio: "inherit", ...options });
  child.on("error", (error) => { console.error(error.message); process.exitCode = 1; });
  return child;
}

function finished(child) {
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`Process exited ${signal ?? code}`)));
  });
}

async function ready() {
  try {
    const response = await fetch(`${origin}/__ui-preview`, { signal: AbortSignal.timeout(500) });
    return response.ok && (await response.json()).service === "nsemble-ui-preview";
  } catch { return false; }
}

function cleanup() {
  electron?.kill();
  vite?.kill();
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => { cleanup(); process.exit(0); });
}

try {
  // Use the invoking npm CLI so this works without relying on a global npm path.
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Start the preview with npm run desktop:preview.");
  await finished(launch(process.execPath, [npm, "run", "build", "-w", "desktop"]));
  if (!(await ready())) {
    const viteBin = path.join(path.dirname(require.resolve("vite/package.json")), "bin/vite.js");
    vite = launch(process.execPath, [viteBin, "--mode", "ui-preview", "--port", "5174", "--strictPort"], { cwd: path.join(root, "web") });
    let started = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (vite.exitCode !== null) throw new Error("Preview server could not start. Check whether port 5174 is in use.");
      if (await ready()) { started = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    if (!started) throw new Error("Timed out waiting for the UI preview.");
  }
  electron = launch(require("electron"), ["."], {
    cwd: path.join(root, "desktop"),
    env: {
      ...process.env,
      NSEMBLE_UI_PREVIEW: "1",
      NSEMBLE_DEV_URL: `${origin}/w/preview-workspace`,
      NSEMBLE_SERVER_URL: origin,
    },
  });
  await finished(electron);
} catch (error) {
  console.error(`[preview] ${error.message}`);
  process.exitCode = 1;
} finally {
  cleanup();
}
