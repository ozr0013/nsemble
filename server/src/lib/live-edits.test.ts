import assert from "node:assert/strict";
import test from "node:test";
import { liveEditSchema, liveFeedback, updateLiveEdit } from "./live-edits.js";

const session = "a".repeat(64);
const turn = "b".repeat(64);
const id = "c".repeat(64);
const agent = { id: "codex", name: "Codex" };
const paths = ["src/Editor.tsx"];

test("tracks a terminal turn from start through approval and a confirmed edit", () => {
  const workspace = "live-feedback";
  updateLiveEdit(workspace, agent, { phase: "started", session, turn });
  const startedAt = liveFeedback(workspace).runs[0].startedAt;
  updateLiveEdit(workspace, agent, { phase: "editing", session, turn, id, paths });
  updateLiveEdit(workspace, agent, { phase: "approval", session, turn, id, paths });
  const waiting = liveFeedback(workspace);
  assert.equal(waiting.edits[0].runId, waiting.runs[0].id);
  assert.deepEqual(waiting.runs[0].steps, [{ id, phase: "approval", paths }]);
  updateLiveEdit(workspace, agent, { phase: "finished", session, turn, id, applied: true });
  updateLiveEdit(workspace, agent, { phase: "clear", session, turn, outcome: "finished" });
  const finished = liveFeedback(workspace);
  assert.deepEqual(finished.edits, []);
  assert.deepEqual(finished.runs[0].steps, [{ id, phase: "applied", paths }]);
  assert.equal(finished.runs[0].status, "finished");
  assert.equal(finished.runs[0].startedAt, startedAt);
  assert.ok(finished.runs[0].endedAt! >= startedAt);
  assert.deepEqual(liveFeedback("another-workspace").runs, []);
});

test("interrupting a turn clears only its edits and ignores delayed updates for it", () => {
  const workspace = "interrupt-feedback";
  const nextTurn = "d".repeat(64);
  const nextEdit = "e".repeat(64);
  updateLiveEdit(workspace, agent, { phase: "editing", session, turn, id, paths });
  updateLiveEdit(workspace, agent, { phase: "editing", session, turn: nextTurn, id: nextEdit, paths });
  updateLiveEdit(workspace, agent, { phase: "clear", session, turn, outcome: "interrupted" });
  updateLiveEdit(workspace, agent, { phase: "editing", session, turn, id, paths });
  const { runs, edits } = liveFeedback(workspace);
  assert.deepEqual(runs.map((run) => run.status), ["interrupted", "working"]);
  assert.equal(runs[0].steps[0].phase, "unconfirmed");
  assert.deepEqual(edits.map((edit) => edit.id), [`${agent.id}:${nextEdit}`]);
});

test("preserves the earlier edit protocol and validates paths in finish reports", () => {
  const workspace = "legacy-feedback";
  updateLiveEdit(workspace, agent, { phase: "editing", session, id, paths });
  assert.equal(liveFeedback(workspace).edits.length, 1);
  assert.deepEqual(liveFeedback(workspace).runs, []);
  updateLiveEdit(workspace, agent, { phase: "clear", session });
  assert.deepEqual(liveFeedback(workspace).edits, []);
  assert.equal(liveEditSchema.safeParse({ phase: "finished", session, turn, id, applied: true, paths: ["../secret"] }).success, false);
});

test("quiet turns remain visible and model activity refreshes them without any edits", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const workspace = "quiet-feedback";
  updateLiveEdit(workspace, agent, { phase: "started", session, turn });
  const startedAt = liveFeedback(workspace).runs[0].startedAt;
  t.mock.timers.tick(30 * 60_000);
  assert.equal(liveFeedback(workspace).runs[0].status, "stale");
  assert.equal(liveFeedback(workspace).runs[0].endedAt, undefined);

  updateLiveEdit(workspace, agent, { phase: "heartbeat", session, turn });
  assert.equal(liveFeedback(workspace).runs[0].status, "working");
  assert.equal(liveFeedback(workspace).runs[0].startedAt, startedAt);
  assert.deepEqual(liveFeedback(workspace).runs[0].steps, []);

  updateLiveEdit(workspace, agent, { phase: "clear", session, turn, outcome: "finished" });
  updateLiveEdit(workspace, agent, { phase: "heartbeat", session, turn });
  assert.equal(liveFeedback(workspace).runs[0].status, "finished");
  t.mock.timers.tick(15 * 60_000);
  assert.deepEqual(liveFeedback(workspace).runs, []);
});

test("a new prompt replaces the same terminal session's unresolved turn", () => {
  const workspace = "replacement-feedback";
  const nextTurn = "d".repeat(64);
  updateLiveEdit(workspace, agent, { phase: "editing", session, turn, id, paths });
  updateLiveEdit(workspace, agent, { phase: "started", session, turn: nextTurn });
  updateLiveEdit(workspace, agent, { phase: "heartbeat", session, turn });
  assert.deepEqual(liveFeedback(workspace).runs.map((run) => run.status), ["superseded", "working"]);
  assert.deepEqual(liveFeedback(workspace).edits, []);
});
