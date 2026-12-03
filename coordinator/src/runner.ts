#!/usr/bin/env node
/**
 * nsemble coordinator runner: runs the master agent of every workspace that
 * has one set up in the app (Team tab → Master Agent), on that workspace's
 * own model and API key.
 *
 * The server starts it (server/src/lib/runner-process.ts), so there is
 * nothing to run by hand. Every few seconds it asks the server which master
 * agents should be running, starts a loop (loop.ts) for each new one, restarts
 * one whose settings changed, and stops one that was turned off. It reports
 * each loop's condition back, which the workspace shows.
 *
 * It is an agent client like any other: each loop talks to its workspace only
 * through the agent API, with that workspace's Coordinator token. The one
 * other endpoint it uses is /api/runner, authenticated by WAM_RUNNER_SECRET.
 *
 * To run it on another machine (say, one with a GPU for Ollama), set the same
 * WAM_RUNNER_SECRET on both, COORDINATOR_RUNNER=off on the server, and:
 *
 *   WAM_URL=https://... WAM_RUNNER_SECRET=... npm run coordinator:runner
 */
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { DEFAULT_TUNING, runCoordinator, Stopped, type LoopStatus } from "./loop.js";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, "../.env"), quiet: true });
const env = process.env;

const baseUrl = (env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
const secret = env.WAM_RUNNER_SECRET;
if (!secret) {
  console.error("WAM_RUNNER_SECRET is required (the server sets it when it starts the runner itself).");
  process.exit(1);
}

const REFRESH_MS = Number(env.COORDINATOR_REFRESH_MS ?? 5000);
/** How long to wait before restarting a loop that stopped on an error. */
const RETRY_MS = Number(env.COORDINATOR_RETRY_MS ?? 60_000);
/** Only run master agents on these providers (comma-separated); others wait. Unset: all. */
const ONLY_PROVIDERS = env.COORDINATOR_RUNNER_PROVIDERS?.split(",").map((p) => p.trim()).filter(Boolean);
const stateRoot = env.COORDINATOR_STATE_DIR ?? path.join(here, "../.state");
const num = (v: string | undefined, fallback: number) => (v ? Number(v) : fallback);
const tuning = {
  pollMs: num(env.COORDINATOR_POLL_MS, DEFAULT_TUNING.pollMs),
  quietMs: num(env.COORDINATOR_QUIET_MS, DEFAULT_TUNING.quietMs),
  maxWaitMs: num(env.COORDINATOR_MAX_WAIT_MS, DEFAULT_TUNING.maxWaitMs),
  maxWakesPerHour: num(env.COORDINATOR_MAX_WAKES_PER_HOUR, DEFAULT_TUNING.maxWakesPerHour),
};

const log = (line: string) => console.log(`[coordinator-runner ${new Date().toLocaleTimeString()}] ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Started by the server over IPC: go when it goes.
if (process.send) process.on("disconnect", () => process.exit(0));

type Assignment = {
  workspaceId: string;
  agentId: string;
  agentToken: string;
  provider: "anthropic" | "openai" | "xai" | "ollama";
  model: string;
  apiKey: string | null;
  version: string;
};

type Running = {
  version: string;
  controller: AbortController;
  /** Set when the loop ended on an error; it is started again after RETRY_MS. */
  failedAt?: number;
  lastStatus?: string;
};

const loops = new Map<string, Running>();

async function runnerCall(pathname: string, init: RequestInit = {}) {
  const res = await fetch(`${baseUrl}/api/runner${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${secret}`, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(`${(body.error as string) ?? "request failed"} (HTTP ${res.status})`);
  return body;
}

async function report(a: Assignment, running: Running, status: LoopStatus, message: string) {
  const key = `${status}:${message}`;
  if (running.lastStatus === key) return;
  running.lastStatus = key;
  try {
    await runnerCall(`/coordinators/${a.workspaceId}/status`, {
      method: "POST",
      body: JSON.stringify({ version: a.version, status, message }),
    });
  } catch (e) {
    running.lastStatus = undefined; // try again next time
    log(`couldn't report status for ${a.workspaceId.slice(0, 8)}: ${(e as Error).message}`);
  }
}

function start(a: Assignment) {
  const controller = new AbortController();
  const running: Running = { version: a.version, controller };
  loops.set(a.workspaceId, running);
  const tag = `[${a.workspaceId.slice(0, 8)}]`;
  log(`${tag} starting the master agent on ${a.provider} ${a.model}`);

  runCoordinator({
    binding: { baseUrl, token: a.agentToken },
    brainConfig: () => ({
      engine: "api",
      provider: a.provider,
      model: a.model,
      creds: { apiKey: a.apiKey ?? undefined, ollamaHost: env.OLLAMA_HOST },
    }),
    stateRoot,
    log: (line) => log(`${tag} ${line}`),
    signal: controller.signal,
    onStatus: (status, message) => void report(a, running, status, message),
    tuning,
  }).catch((e) => {
    if (e instanceof Stopped) return;
    const message = (e as Error).message;
    log(`${tag} stopped: ${message}`);
    running.failedAt = Date.now();
    void report(a, running, "error", `Stopped: ${message}. Trying again in a minute.`);
  });
}

function stop(workspaceId: string, why: string) {
  const running = loops.get(workspaceId);
  if (!running) return;
  running.controller.abort();
  loops.delete(workspaceId);
  log(`[${workspaceId.slice(0, 8)}] stopped the master agent (${why})`);
}

async function main() {
  log(`watching ${baseUrl} for workspaces' master agents`);
  for (let delay = REFRESH_MS; ; ) {
    try {
      const { coordinators: all } = (await runnerCall("/coordinators")) as { coordinators: Assignment[] };
      const coordinators = ONLY_PROVIDERS ? all.filter((a) => ONLY_PROVIDERS.includes(a.provider)) : all;
      const wanted = new Map(coordinators.map((a) => [a.workspaceId, a]));
      for (const workspaceId of [...loops.keys()]) {
        if (!wanted.has(workspaceId)) stop(workspaceId, "turned off");
      }
      for (const a of coordinators) {
        const running = loops.get(a.workspaceId);
        if (running && running.version !== a.version) stop(a.workspaceId, "settings changed");
        else if (running?.failedAt && Date.now() - running.failedAt >= RETRY_MS) stop(a.workspaceId, "retrying");
        if (!loops.has(a.workspaceId)) start(a);
      }
      delay = REFRESH_MS;
    } catch (e) {
      // The server may not be up yet, or be restarting.
      log(`couldn't reach ${baseUrl}: ${(e as Error).message}; retrying in ${delay / 1000}s`);
      delay = Math.min(delay * 2, 60_000);
    }
    await sleep(delay);
  }
}

main().catch((e) => {
  console.error(`[coordinator-runner] ${(e as Error).message}`);
  process.exit(1);
});
