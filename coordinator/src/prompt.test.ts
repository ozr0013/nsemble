import { test } from "node:test";
import assert from "node:assert/strict";

import { describeEvent, systemPrompt, wakePrompt, type WorkspaceEvent } from "./prompt.js";

const human = { kind: "user" as const, id: "u1", name: "Omar" };
const agent = { kind: "agent" as const, id: "a1", name: "Claude" };
const event = (type: string, payload: Record<string, unknown>, actor: WorkspaceEvent["actor"] = human, seq = 7): WorkspaceEvent => ({
  seq,
  type,
  payload,
  createdAt: new Date(0).toISOString(),
  actor,
});

test("messages say who said what, and whether they are human", () => {
  assert.equal(describeEvent(event("message.posted", { text: "Hi" })), '#7 Omar (human) said: "Hi"');
  assert.equal(describeEvent(event("message.posted", { text: "On it" }, agent)), '#7 Claude (agent) said: "On it"');
});

test("long text is clipped and whitespace collapsed, so one event stays one line", () => {
  const line = describeEvent(event("message.posted", { text: `${"a".repeat(300)}\n\nend` }));
  assert.ok(line.endsWith('…"'), line);
  assert.ok(!line.includes("\n"));
  assert.ok(line.length < 320);
});

test("a decision names the human who decided and whose proposal it was", () => {
  const approved = event("proposal.approved", { title: "Fix", decidedBy: "Hernan" }, agent);
  assert.equal(describeEvent(approved), '#7 Hernan (human) approved Claude\'s proposal "Fix"');
  const rejected = event("proposal.rejected", { title: "Fix" }, agent);
  assert.equal(describeEvent(rejected), '#7 a member (human) rejected Claude\'s proposal "Fix"');
});

test("proposals say what they would write, and where", () => {
  const e = event("proposal.created", { title: "Add notes", action: { kind: "doc.append", docKey: "plan" } }, agent);
  assert.equal(describeEvent(e), '#7 Claude (agent) proposed "Add notes" (doc.append to plan)');
});

test("doc edits tell an approved proposal from a direct edit", () => {
  assert.equal(
    describeEvent(event("doc.updated", { docKey: "notes", via: "proposal" }, agent)),
    '#7 doc "notes" changed by Claude\'s approved proposal'
  );
  assert.equal(describeEvent(event("doc.updated", { via: "human" })), '#7 Omar (human) edited doc "notes" directly');
});

test("shared code changes and the repo link read as plain lines", () => {
  assert.equal(
    describeEvent(event("code.changed", { snapshotId: "s1", fileCount: 3, added: 40, removed: 8 }, agent)),
    "#7 Claude (agent) shared code changes: 3 file(s) +40 −8"
  );
  assert.equal(
    describeEvent(event("repo.linked", { repoUrl: "capstone.cs.utah.edu/ensemble/ensembleai", baseBranch: "main" })),
    "#7 Omar (human) linked the workspace to repo capstone.cs.utah.edu/ensemble/ensembleai (compared with main)"
  );
  assert.equal(describeEvent(event("repo.linked", { repoUrl: "", baseBranch: "main" })), "#7 Omar (human) unlinked the workspace's repo");
});

test("event types the coordinator doesn't know still produce a readable line", () => {
  const line = describeEvent(event("member.left", { reason: "account deleted" }, { kind: "system", id: "system", name: "system" }));
  assert.equal(line, '#7 system member.left {"reason":"account deleted"}');
});

test("the wake prompt counts events correctly", () => {
  assert.match(wakePrompt([event("goal.set", { goal: "Ship" })]), /\(1 event, oldest first\)/);
  assert.match(wakePrompt([event("goal.set", { goal: "a" }), event("plan.set", { plan: "b" }, human, 8)]), /\(2 events,/);
});

test("the system prompt carries notes from earlier wakes only when there are some", () => {
  assert.ok(!systemPrompt("Coordinator", []).includes("Your notes"));
  const withNotes = systemPrompt("Coordinator", ["Waiting on Hernan's review"]);
  assert.ok(withNotes.includes("- Waiting on Hernan's review"));
  assert.ok(withNotes.startsWith("You are Coordinator,"));
});
