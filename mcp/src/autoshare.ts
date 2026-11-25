/**
 * The MCP bridge's code sharing: while an agent's bridge runs in a clone that
 * opted in as that agent (`wam-share setup --as agent`), its changes are
 * shared every so often, credited to the agent and its owner.
 *
 * Quiet by design: a clone that didn't opt in costs nothing (no git, no
 * network), git is checked locally every interval, and the server is only
 * called when the diff actually changed. Every agent call counts as activity,
 * so pinging the server on a timer would fill Activity with "connected"
 * entries for an idle agent.
 */
import { readConfig, shareChanges, stopSharing } from "./changes.js";

export function startAutoShare(opts: {
  cwd: string;
  baseUrl: string;
  token: string;
  intervalMs?: number;
  log?: (line: string) => void;
}) {
  const log = opts.log ?? ((line: string) => console.error(`[wam-mcp] ${line}`));
  const auth = { kind: "agent" as const, token: opts.token };
  let baseBranch: string | null = null; // from the workspace's repo link, fetched once
  let lastHash: string | undefined;
  let sharing = false;
  let lastProblem = "";
  let busy = false;

  const problem = (message: string) => {
    if (message !== lastProblem) log(`code sharing: ${message}`); // say each problem once, not every tick
    lastProblem = message;
  };

  async function link(): Promise<string | null> {
    if (baseBranch) return baseBranch;
    const res = await fetch(`${opts.baseUrl}/api/agent/context`, { headers: { authorization: `Bearer ${opts.token}` } });
    if (!res.ok) throw new Error(`couldn't read the workspace (${res.status})`);
    const { repo } = (await res.json()) as { repo: { url: string; baseBranch: string } | null };
    baseBranch = repo?.baseBranch ?? null;
    return baseBranch;
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const config = await readConfig(opts.cwd);
      const optedIn = Boolean(config?.share && config.as === "agent");
      if (!optedIn) {
        if (sharing) {
          // Sharing was turned off while we ran: take back what we shared.
          const removed = await stopSharing({ cwd: opts.cwd, baseUrl: opts.baseUrl, auth });
          log(`code sharing stopped; removed ${removed} shared session(s)`);
          sharing = false;
          lastHash = undefined;
        }
        return;
      }
      const base = await link();
      if (!base) return problem("the workspace isn't linked to a repo yet");
      const result = await shareChanges({ cwd: opts.cwd, baseUrl: opts.baseUrl, auth, baseBranch: base, via: "mcp", lastHash });
      if (result.ok) {
        if (result.status !== "unchanged" || !sharing) log(`shared ${result.summary} (${result.status})`);
        lastHash = result.diffHash;
        sharing = true;
        lastProblem = "";
      } else if (result.status === 409) {
        baseBranch = null; // the link may have changed; read it again next time
        problem(result.error);
      } else if (result.status !== 429) {
        problem(result.error);
      }
    } catch (err) {
      problem((err as Error).message);
    } finally {
      busy = false;
    }
  }

  const every = opts.intervalMs ?? 30_000;
  const first = setTimeout(() => void tick(), Math.min(2000, every));
  const timer = setInterval(() => void tick(), every);
  // Never keep the bridge alive on our account: it exits when its client does.
  first.unref();
  timer.unref();
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
