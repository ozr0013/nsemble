import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Starts the coordinator runner (coordinator/src/runner.ts) next to the server,
 * so a master agent a member sets up in a workspace just runs, with nothing
 * for anyone to start by hand.
 *
 * It is a separate process, not code in this one: the server still never
 * calls a model (CLAUDE.md, invariant 5). The runner is an agent client like
 * any other; besides the agent API it uses only /api/runner, to learn which
 * master agents to run.
 *
 *   COORDINATOR_RUNNER=off     don't start it (run it elsewhere, or not at all)
 *   WAM_RUNNER_SECRET=...      set on both sides to run it on another machine;
 *                              left unset, a fresh one is made at every boot
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const runnerEntry = path.resolve(here, "../../../coordinator/src/runner.ts");

let child: ChildProcess | null = null;
let stopping = false;

export function startCoordinatorRunner(port: number) {
  if (process.env.COORDINATOR_RUNNER === "off") {
    console.log("[wam] coordinator runner off (COORDINATOR_RUNNER=off)");
    return;
  }
  if (!fs.existsSync(runnerEntry)) {
    console.log("[wam] coordinator runner not found; workspaces' master agents won't run here");
    return;
  }
  process.env.WAM_RUNNER_SECRET ||= randomBytes(32).toString("hex");

  let delay = 2000;
  const launch = () => {
    const started = Date.now();
    child = spawn(process.execPath, ["--import", "tsx", runnerEntry], {
      env: {
        ...process.env,
        WAM_URL: `http://127.0.0.1:${port}`,
        WAM_RUNNER_SECRET: process.env.WAM_RUNNER_SECRET,
      },
      // The IPC channel lets the runner notice this process is gone and exit with it.
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    child.on("exit", (code, signal) => {
      child = null;
      if (stopping) return;
      // Back off if it keeps dying at startup; reset once it has run a while.
      delay = Date.now() - started > 60_000 ? 2000 : Math.min(delay * 2, 60_000);
      console.error(`[wam] coordinator runner exited (${signal ?? code}); restarting in ${delay / 1000}s`);
      setTimeout(launch, delay).unref();
    });
  };
  launch();

  const stop = () => {
    stopping = true;
    child?.kill();
  };
  process.once("exit", stop);
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.once(sig, () => {
      stop();
      process.exit(0);
    });
  }
}
