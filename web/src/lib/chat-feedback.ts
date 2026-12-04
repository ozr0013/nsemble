import type { LiveRun, Participant, WamEvent } from "./api";

/** Anchor visible terminal runs to a chat reply made during that run. */
export function chatFeedback(events: WamEvent[], runs: LiveRun[], participants: Participant[], now: number) {
  const replies = new Map<string, WamEvent[]>();
  const waiting = new Map<string, WamEvent>();
  const names = new Map(participants.filter((p) => p.kind === "agent").map((p) => [p.id, p.name]));
  for (const event of events) {
    if (event.type !== "message.posted") continue;
    if (event.actor.kind === "agent") {
      const messages = replies.get(event.actor.id) ?? [];
      messages.push(event);
      replies.set(event.actor.id, messages);
      waiting.delete(event.actor.id);
    } else if (event.actor.kind === "user") {
      const { mentions = [], toAgentId } = event.payload as { mentions?: Participant[]; toAgentId?: string };
      for (const mention of mentions) {
        if (mention.kind === "agent") waiting.set(mention.id, event);
      }
      if (toAgentId) waiting.set(toAgentId, event);
    }
  }

  const waitingByMessage = new Map<string, string[]>();
  for (const [agentId, message] of waiting) {
    const name = names.get(agentId);
    if (!name || now - Date.parse(message.createdAt) > 10 * 60_000) continue;
    const awaiting = waitingByMessage.get(message.id) ?? [];
    waitingByMessage.set(message.id, [...awaiting, name]);
  }

  const runsByMessage = new Map<string, LiveRun[]>();
  const unattached: LiveRun[] = [];
  const ordered = runs.filter((run) => names.has(run.agent.id)).sort((a, b) => a.startedAt - b.startedAt);
  const openRuns = ordered.filter((run) => run.status === "working" || run.status === "stale").reverse();
  for (const run of ordered) {
    if (run.status === "finished") continue;
    const nextRun = ordered.find((next) => next.agent.id === run.agent.id && next.startedAt > run.startedAt);
    const message = replies.get(run.agent.id)?.find((reply) => {
      const time = Date.parse(reply.createdAt);
      return time >= run.startedAt && time <= (run.endedAt ?? now) && (!nextRun || time < nextRun.startedAt);
    });
    if (message) {
      const attached = runsByMessage.get(message.id) ?? [];
      runsByMessage.set(message.id, [...attached, run]);
    } else {
      unattached.push(run);
    }
  }
  return { waitingByMessage, runsByMessage, unattached, openRuns };
}
