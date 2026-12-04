#!/usr/bin/env node
/**
 * nsemble resident coordinator.
 *
 * A long-running process that sits in one workspace as an ordinary agent
 * (its own token, read + propose) and keeps the team and its agents on one
 * plan: it greets agents as they connect, points them at their part, reads
 * what they propose, flags collisions, and proposes the next step when a
 * phase is done. It is the master agent from the first multi-agent run, minus
 * the requirement that someone keep a terminal session open.
 *
 * It never decides. Everything it writes is a proposal a human approves.
 *
 *   WAM_AGENT_TOKEN=wam_... WAM_URL=http://localhost:4000 npm run coordinator
 *
 * See README.md for engines, providers, and tuning.
 */
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Binding } from "../../mcp/src/tools.js";
import { PROVIDERS, type Provider } from "../../desktop/src/llm.js";
import type { BrainConfig } from "./brain.js";
import { DEFAULT_TUNING, runCoordinator } from "./loop.js";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, "../.env"), quiet: true });
const env = process.env;

const baseUrl = (env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
const token = env.WAM_AGENT_TOKEN;
if (!token) {
  console.error(
    "WAM_AGENT_TOKEN is required. In the workspace, attach an agent named \"Coordinator\" and use its token.\n" +
      "Or skip this: open the workspace's Team tab and add an API key under Master Agent, and the server runs it for you."
  );
  process.exit(1);
}
const binding: Binding = { baseUrl, token };

const log = (line: string) => console.log(`[coordinator ${new Date().toLocaleTimeString()}] ${line}`);

function brainConfig(stateDir: string): BrainConfig {
  const engine = env.COORDINATOR_ENGINE ?? "api";
  if (engine === "claude-code") return { engine, model: env.COORDINATOR_MODEL || undefined, stateDir };
  if (engine !== "api") throw new Error(`COORDINATOR_ENGINE must be "api" or "claude-code", not "${engine}"`);

  const keys: Record<Provider, string | undefined> = {
    anthropic: env.ANTHROPIC_API_KEY,
    openai: env.OPENAI_API_KEY,
    xai: env.XAI_API_KEY,
    ollama: undefined,
  };
  // Without an explicit choice, use whichever key is present, else the local GPU.
  const provider = (env.COORDINATOR_PROVIDER ??
    (["anthropic", "openai", "xai"] as const).find((p) => keys[p]) ??
    "ollama") as Provider;
  if (!(provider in PROVIDERS)) throw new Error(`unknown COORDINATOR_PROVIDER "${provider}"`);

  return {
    engine,
    provider,
    model: env.COORDINATOR_MODEL || PROVIDERS[provider].defaultModel,
    creds: { apiKey: keys[provider], ollamaHost: env.OLLAMA_HOST },
  };
}

const num = (v: string | undefined, fallback: number) => (v ? Number(v) : fallback);

runCoordinator({
  binding,
  brainConfig,
  stateRoot: env.COORDINATOR_STATE_DIR ?? path.join(here, "../.state"),
  log,
  tuning: {
    pollMs: num(env.COORDINATOR_POLL_MS, DEFAULT_TUNING.pollMs),
    quietMs: num(env.COORDINATOR_QUIET_MS, DEFAULT_TUNING.quietMs),
    maxWaitMs: num(env.COORDINATOR_MAX_WAIT_MS, DEFAULT_TUNING.maxWaitMs),
    maxWakesPerHour: num(env.COORDINATOR_MAX_WAKES_PER_HOUR, DEFAULT_TUNING.maxWakesPerHour),
  },
}).catch((e) => {
  console.error(`[coordinator] ${(e as Error).message}`);
  process.exit(1);
});
