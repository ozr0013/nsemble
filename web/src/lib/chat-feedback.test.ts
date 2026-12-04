import assert from "node:assert/strict";
import test from "node:test";
import type { LiveRun, Participant, WamEvent } from "./api";
import { chatFeedback } from "./chat-feedback";

const codex: Participant = { kind: "agent", id: "codex", name: "Codex" };
const user = { kind: "user", id: "luke", name: "Luke" } as const;
const time = Date.parse("2026-12-04T17:00:00Z");
const message = (id: string, actor: WamEvent["actor"], after: number, payload: WamEvent["payload"] = {}): WamEvent => ({
  id, actor, payload, type: "message.posted", createdAt: new Date(time + after).toISOString(), seq: after,
});
const run: LiveRun = { id: "run", agent: codex, startedAt: time + 1_000, status: "working", steps: [] };

test("a mention waits for a reply and independent terminal activity has its own row", () => {
  const request = message("request", user, 0, { mentions: [codex] });
  const feedback = chatFeedback([request], [run], [codex], time + 10_000);
  assert.deepEqual(feedback.waitingByMessage.get(request.id), [codex.name]);
  assert.deepEqual(feedback.unattached, [run]);
  assert.equal(feedback.runsByMessage.size, 0);
});

test("a reply clears the waiting label and anchors that turn's card", () => {
  const request = message("request", user, 0, { mentions: [codex] });
  const reply = message("reply", codex, 3_000);
  const newerReply = message("later", codex, 5_000);
  const feedback = chatFeedback([request, reply, newerReply], [run], [codex], time + 10_000);
  assert.equal(feedback.waitingByMessage.size, 0);
  assert.deepEqual(feedback.runsByMessage.get(reply.id), [run]);
  assert.equal(feedback.runsByMessage.has(newerReply.id), false);
  assert.deepEqual(feedback.unattached, []);
});

test("a finished turn leaves its reply in chat without a progress card", () => {
  const request = message("request", user, 0, { mentions: [codex] });
  const reply = message("reply", codex, 3_000);
  const finished: LiveRun = { ...run, status: "finished", endedAt: time + 4_000 };
  const finishedWithoutReply = { ...finished, id: "silent", startedAt: time + 5_000, endedAt: time + 6_000 };
  const feedback = chatFeedback([request, reply], [finished, finishedWithoutReply], [codex], time + 10_000);

  assert.equal(feedback.waitingByMessage.size, 0);
  assert.equal(feedback.runsByMessage.size, 0);
  assert.deepEqual(feedback.unattached, []);
  assert.deepEqual(feedback.openRuns, []);
});

test("the chat status still points to a quiet turn after newer messages", () => {
  const stale: LiveRun = { ...run, status: "stale" };
  const replies = [message("reply", codex, 2_000), message("new-message", user, 60_000)];
  const feedback = chatFeedback(replies, [stale, { ...run, id: "another", status: "finished", endedAt: time + 4_000 }], [codex], time + 120_000);
  assert.deepEqual(feedback.openRuns, [stale]);
  assert.ok(feedback.runsByMessage.get("reply")?.includes(stale));
});
