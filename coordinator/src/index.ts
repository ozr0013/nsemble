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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { agentCall, type Binding } from "../../mcp/src/tools.js";
import { PROVIDERS, type Provider } from "../../desktop/src/llm.js";
import { createBrain, type Brain, type BrainConfig } from "./brain.js";
import { describeEvent, introPrompt, systemPrompt, wakePrompt, type WorkspaceEvent } from "./prompt.js";

const here = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(here, "../.env"), quiet: true });
const env = process.env;

const baseUrl = (env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
const token = env.WAM_AGENT_TOKEN;
if (!token) {
  console.error("WAM_AGENT_TOKEN is required. In the workspace, attach an agent named \"Coordinator\" and use its token.");
  process.exit(1);
}
const binding: Binding = { baseUrl, token };

const POLL_MS = Number(env.COORDINATOR_POLL_MS ?? 3000);
/** Wait for this much quiet before waking, so a burst of events is one wake. */
const QUIET_MS = Number(env.COORDINATOR_QUIET_MS ?? 6000);
/** ...but never sit on new activity longer than this. */
const MAX_WAIT_MS = Number(env.COORDINATOR_MAX_WAIT_MS ?? 30_000);
/** Hard ceiling on model runs, so two chatty agents cannot run up a bill. */
const MAX_WAKES_PER_HOUR = Number(env.COORDINATOR_MAX_WAKES_PER_HOUR ?? 30);
/** How many of its own past wake summaries the coordinator carries forward. */
const MEMORY = 6;

const log = (line: string) => console.log(`[coordinator ${new Date().toLocaleTimeString()}] ${line}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

const DECISIONS = new Set(["proposal.approved", "proposal.rejected"]);

type State = { cursor: number; notes: string[] };

/** A member's directive, as the server attaches it to any response (server/src/lib/control.ts). */
type Control = { state: "running" | "paused" | "cancelled"; action: string; instruction?: string; seq: number };

/** The log after `since`, and any directive that came with it. A directive arrives once, on whichever call is next. */
async function eventsSince(since: number): Promise<{ events: WorkspaceEvent[]; control?: Control }> {
  const out: WorkspaceEvent[] = [];
  let control: Control | undefined;
  for (let cursor = since; ; ) {
    const body = await agentCall(binding, `/events?since=${cursor}`);
    control ??= body.control as Control | undefined;
    const page = (body.events ?? []) as WorkspaceEvent[];
    out.push(...page);
    if (page.length < 200) return { events: out, control };
    cursor = page[page.length - 1].seq;
  }
}

type Context = {
  workspace: { id: string; name: string };
  you: { agentId: string; name: string; scopes: string[] };
};

/**
 * A resident process often starts before the server does (both at logon on
 * the Windows box), so an unreachable server means wait, not exit. A rejected
 * token is final.
 */
async function connect(): Promise<Context> {
  for (let delay = 2000; ; delay = Math.min(delay * 2, 60_000)) {
    try {
      return (await agentCall(binding, "/context")) as Context;
    } catch (e) {
      const message = (e as Error).message;
      if (/token/i.test(message)) throw e;
      log(`waiting for ${baseUrl} (${message}), retrying in ${delay / 1000}s`);
      await sleep(delay);
    }
  }
}

async function main() {
  const ctx = await connect();
  const me = ctx.you;
  if (!me.scopes.includes("propose")) log(`warning: "${me.name}" has no propose scope, so it can only post messages`);
  if (me.scopes.includes("write")) log(`warning: "${me.name}" has the write scope; the coordinator never uses it, consider revoking it`);

  const stateDir = path.resolve(env.COORDINATOR_STATE_DIR ?? path.join(here, "../.state"), me.agentId);
  const statePath = path.join(stateDir, "state.json");
  fs.mkdirSync(stateDir, { recursive: true });
  const save = (s: State) => fs.writeFileSync(statePath, JSON.stringify(s, null, 2));

  const brain: Brain = await createBrain(brainConfig(stateDir), binding);
  log(`"${me.name}" in "${ctx.workspace.name}" at ${baseUrl}, thinking with ${brain.describe}`);

  const wakes: number[] = [];
  const wake = async (prompt: string, state: State) => {
    const hourAgo = Date.now() - 3_600_000;
    while (wakes.length && wakes[0] < hourAgo) wakes.shift();
    if (wakes.length >= MAX_WAKES_PER_HOUR) {
      log(`skipping a wake: ${MAX_WAKES_PER_HOUR} runs in the last hour (COORDINATOR_MAX_WAKES_PER_HOUR)`);
      return;
    }
    wakes.push(Date.now());
    const started = Date.now();
    try {
      const summary = await brain.run({ system: systemPrompt(me.name, state.notes), prompt }, log);
      log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${summary.replace(/\s+/g, " ").slice(0, 300)}`);
      state.notes = [...state.notes, `${new Date().toISOString()} ${summary.slice(0, 600)}`].slice(-MEMORY);
    } catch (e) {
      log(`wake failed: ${(e as Error).message}`);
    }
  };

  // Resume where it left off if it has run here before; otherwise start at
  // the head of the log and introduce itself instead of replaying history.
  let state: State;
  if (fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, "utf8")) as State;
    log(`resuming after seq ${state.cursor}`);
  } else {
    const { events: history } = await eventsSince(-1);
    state = { cursor: history.at(-1)?.seq ?? -1, notes: [] };
    save(state);
    await wake(introPrompt(), state);
    save(state);
  }

  // `seen` is how far it has read; the saved cursor stops short of events
  // still waiting to be batched, so a restart mid-batch replays them.
  let seen = state.cursor;
  let pending: WorkspaceEvent[] = [];
  let firstAt = 0;
  let lastAt = 0;
  let heldSeq = -1;

  for (;;) {
    try {
      const { events: fresh, control } = await eventsSince(seen);
      if (control?.action === "redirect" && control.instruction) {
        log("redirected by its owner");
        pending = [];
        await wake(`The person who runs you gave you a new task. Drop anything else and do this:\n\n${control.instruction}`, state);
      }
      if (fresh.length) {
        seen = fresh[fresh.length - 1].seq;
        // Its own messages, proposals, and connections never wake it. A
        // decision on its proposal does: that event is logged under the
        // proposing agent, but a human made it.
        // A directive to it arrives as `control` above, not as news.
        const others = fresh.filter(
          (e) =>
            (e.actor.id !== me.agentId || DECISIONS.has(e.type)) &&
            !(e.type === "agent.controlled" && e.payload.agentId === me.agentId)
        );
        if (others.length) {
          if (!pending.length) firstAt = Date.now();
          lastAt = Date.now();
          pending.push(...others);
          for (const e of others) log(`seen ${describeEvent(e)}`);
        }
        state.cursor = pending.length ? pending[0].seq - 1 : seen;
        save(state);
      }

      // Paused or cancelled: keep reading, but don't think. A cancel drops the
      // work that was waiting; a pause keeps it for when it's resumed.
      if (control && control.state !== "running") {
        if (heldSeq !== control.seq) log(`${control.state} by a member; not waking until resumed`);
        heldSeq = control.seq;
        if (control.state === "cancelled" && pending.length) {
          pending = [];
          state.cursor = seen;
          save(state);
        }
        await sleep(POLL_MS);
        continue;
      }

      const now = Date.now();
      if (pending.length && (now - lastAt >= QUIET_MS || now - firstAt >= MAX_WAIT_MS)) {
        const batch = pending;
        pending = [];
        log(`waking on ${batch.length} event${batch.length === 1 ? "" : "s"}`);
        await wake(wakePrompt(batch), state);
        state.cursor = seen;
        save(state);
      }
    } catch (e) {
      log(`poll failed: ${(e as Error).message}`);
    }
    await sleep(POLL_MS);
  }
}

main().catch((e) => {
  console.error(`[coordinator] ${(e as Error).message}`);
  process.exit(1);
});
