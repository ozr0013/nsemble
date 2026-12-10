/**
 * One master agent's watch loop: cursor, batching, rate limit, state. Shared
 * by the single-workspace command (index.ts, configured from the environment)
 * and the runner (runner.ts, which runs one loop per workspace that has a
 * master agent set up in the app).
 *
 * It never decides. Everything it writes is a proposal a human approves.
 */
import fs from "node:fs";
import path from "node:path";

import { agentCall, type Binding } from "../../mcp/src/tools.js";
import { createBrain, type Brain, type BrainConfig } from "./brain.js";
import { describeEvent, introPrompt, systemPrompt, wakePrompt, type WorkspaceEvent } from "./prompt.js";

export type LoopStatus = "starting" | "running" | "paused" | "error";

export type Tuning = {
  pollMs: number;
  /** Wait for this much quiet before waking, so a burst of events is one wake. */
  quietMs: number;
  /** ...but never sit on new activity longer than this. */
  maxWaitMs: number;
  /** Hard ceiling on model runs, so two chatty agents cannot run up a bill. */
  maxWakesPerHour: number;
};

export const DEFAULT_TUNING: Tuning = { pollMs: 3000, quietMs: 6000, maxWaitMs: 30_000, maxWakesPerHour: 30 };

export type LoopOptions = {
  binding: Binding;
  /** Called once the agent is known, with the directory its state lives in. */
  brainConfig: (stateDir: string) => BrainConfig;
  /** State goes in `<stateRoot>/<agentId>/`. */
  stateRoot: string;
  log: (line: string) => void;
  /** Stops the loop at its next pause. */
  signal?: AbortSignal;
  /** Told when the loop's condition changes, for the workspace's Master Agent panel. */
  onStatus?: (status: LoopStatus, message: string) => void;
  tuning?: Partial<Tuning>;
};

/** How many of its own past wake summaries the coordinator carries forward. */
const MEMORY = 6;
const DECISIONS = new Set(["proposal.approved", "proposal.rejected"]);

type State = {
  cursor: number;
  notes: string[];
  /** False until a run has worked. Missing in state saved before this existed, which counts as true. */
  introduced?: boolean;
};

/** A member's directive, as the server attaches it to any response (server/src/lib/control.ts). */
type Control = { state: "running" | "paused" | "cancelled"; action: string; instruction?: string; seq: number };

type Context = {
  workspace: { id: string; name: string };
  you: { agentId: string; name: string; scopes: string[] };
};

export class Stopped extends Error {
  constructor() {
    super("stopped");
  }
}

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Stopped());
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new Stopped());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Turns a model error into something a member can act on. Provider messages
 * vary; the status code is what's reliable.
 */
export function explainModelError(message: string): string {
  if (/HTTP 401|HTTP 403|invalid.*api.?key|authentication/i.test(message)) {
    return "The model provider rejected the API key. Check it, or add a new one.";
  }
  if (/HTTP 402|quota|billing|credit/i.test(message)) {
    return "The model provider says the account is out of credit or over its quota.";
  }
  if (/HTTP 404|model.*not.*found|does not exist/i.test(message)) {
    return "The model provider doesn't know that model name. Pick another model.";
  }
  if (/HTTP 529|overloaded/i.test(message)) return "The model provider is overloaded right now. It will try again.";
  if (/HTTP 429|rate.?limit/i.test(message)) return "The model provider is rate limiting this key. It will try again.";
  return `The last run failed: ${message}`;
}

export async function runCoordinator(opts: LoopOptions): Promise<void> {
  const { binding, log, signal } = opts;
  const t = { ...DEFAULT_TUNING, ...opts.tuning };
  const status = (s: LoopStatus, message = "") => opts.onStatus?.(s, message);
  const checkStop = () => {
    if (signal?.aborted) throw new Stopped();
  };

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

  /**
   * A resident process often starts before the server does (both at logon on
   * the Windows box), so an unreachable server means wait, not exit. A rejected
   * token is final.
   */
  async function connect(): Promise<Context> {
    for (let delay = 2000; ; delay = Math.min(delay * 2, 60_000)) {
      checkStop();
      try {
        return (await agentCall(binding, "/context")) as Context;
      } catch (e) {
        const message = (e as Error).message;
        if (/token/i.test(message)) throw e;
        log(`waiting for ${binding.baseUrl} (${message}), retrying in ${delay / 1000}s`);
        await sleep(delay, signal);
      }
    }
  }

  status("starting");
  const ctx = await connect();
  const me = ctx.you;
  if (!me.scopes.includes("propose")) log(`warning: "${me.name}" has no propose scope, so it can only post messages`);
  if (me.scopes.includes("write")) log(`warning: "${me.name}" has the write scope; the coordinator never uses it, consider revoking it`);

  const stateDir = path.resolve(opts.stateRoot, me.agentId);
  const statePath = path.join(stateDir, "state.json");
  fs.mkdirSync(stateDir, { recursive: true });
  const save = (s: State) => fs.writeFileSync(statePath, JSON.stringify(s, null, 2));

  const brain: Brain = await createBrain(opts.brainConfig(stateDir), binding);
  log(`"${me.name}" in "${ctx.workspace.name}" at ${binding.baseUrl}, thinking with ${brain.describe}`);

  const wakes: number[] = [];
  const wake = async (prompt: string, state: State) => {
    checkStop();
    const hourAgo = Date.now() - 3_600_000;
    while (wakes.length && wakes[0] < hourAgo) wakes.shift();
    if (wakes.length >= t.maxWakesPerHour) {
      log(`skipping a wake: ${t.maxWakesPerHour} runs in the last hour (COORDINATOR_MAX_WAKES_PER_HOUR)`);
      status("running", `Resting: it has already run ${t.maxWakesPerHour} times this hour.`);
      return;
    }
    wakes.push(Date.now());
    const started = Date.now();
    try {
      const summary = await brain.run({ system: systemPrompt(me.name, state.notes), prompt }, log);
      log(`done in ${((Date.now() - started) / 1000).toFixed(1)}s: ${summary.replace(/\s+/g, " ").slice(0, 300)}`);
      state.notes = [...state.notes, `${new Date().toISOString()} ${summary.slice(0, 600)}`].slice(-MEMORY);
      state.introduced = true;
      status("running");
    } catch (e) {
      const message = (e as Error).message;
      log(`wake failed: ${message}`);
      status("error", explainModelError(message));
    }
  };

  /**
   * Its first run, which is also what proves the key works. One that failed
   * (a mistyped key, say) is still owed after a restart, rather than the loop
   * resuming as "running" on a key that never worked.
   */
  const introduce = async (state: State) => {
    await wake(introPrompt(), state);
    save(state);
  };

  // Resume where it left off if it has run here before; otherwise start at
  // the head of the log and introduce itself instead of replaying history.
  let state: State;
  if (fs.existsSync(statePath)) {
    state = JSON.parse(fs.readFileSync(statePath, "utf8")) as State;
    log(`resuming after seq ${state.cursor}`);
    if (state.introduced === false) await introduce(state);
    else status("running");
  } else {
    const { events: history } = await eventsSince(-1);
    state = { cursor: history.at(-1)?.seq ?? -1, notes: [], introduced: false };
    save(state);
    await introduce(state);
  }

  // `seen` is how far it has read; the saved cursor stops short of events
  // still waiting to be batched, so a restart mid-batch replays them.
  let seen = state.cursor;
  let pending: WorkspaceEvent[] = [];
  let firstAt = 0;
  let lastAt = 0;
  let heldSeq = -1;

  for (;;) {
    checkStop();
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
        if (heldSeq !== control.seq) {
          log(`${control.state} by a member; not waking until resumed`);
          status("paused", control.state === "cancelled" ? "Cancelled by a member. Resume it from the agent list." : "Paused by a member.");
        }
        heldSeq = control.seq;
        if (control.state === "cancelled" && pending.length) {
          pending = [];
          state.cursor = seen;
          save(state);
        }
        await sleep(t.pollMs, signal);
        continue;
      }
      if (control?.state === "running" && heldSeq !== -1) {
        heldSeq = -1;
        status("running");
      }

      const now = Date.now();
      if (pending.length && (now - lastAt >= t.quietMs || now - firstAt >= t.maxWaitMs)) {
        const batch = pending;
        pending = [];
        log(`waking on ${batch.length} event${batch.length === 1 ? "" : "s"}`);
        await wake(wakePrompt(batch), state);
        state.cursor = seen;
        save(state);
      }
    } catch (e) {
      if (e instanceof Stopped) throw e;
      log(`poll failed: ${(e as Error).message}`);
    }
    await sleep(t.pollMs, signal);
  }
}
