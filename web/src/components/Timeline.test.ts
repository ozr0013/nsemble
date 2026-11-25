import { test } from "node:test";
import assert from "node:assert/strict";

import { detail } from "./Timeline";
import type { WamEvent } from "../lib/api";

const event = (type: string, payload: Record<string, unknown>): WamEvent => ({
  id: "e1",
  seq: 0,
  type,
  payload,
  createdAt: new Date(0).toISOString(),
  actor: { kind: "user", id: "u1", name: "Omar" },
});

test("a message shows its text, and who it was addressed to", () => {
  assert.equal(detail(event("message.posted", { text: "Hi all" })), "Hi all");
  assert.equal(detail(event("message.posted", { text: "Go ahead", toAgentName: "Claude" })), "→ Claude: Go ahead");
});

test("proposals show their title", () => {
  for (const type of ["proposal.created", "proposal.approved", "proposal.rejected"]) {
    assert.equal(detail(event(type, { title: "Fix the viewport" })), "Fix the viewport");
  }
});

test("a doc edit names the doc, defaulting to notes", () => {
  assert.equal(detail(event("doc.updated", { docKey: "plan" })), "plan");
  assert.equal(detail(event("doc.updated", {})), "notes");
});

test("a member leaving names the new owner only when ownership moved", () => {
  assert.equal(detail(event("member.left", { newOwnerName: "Hernan" })), "Hernan now owns the workspace");
  assert.equal(detail(event("member.left", { reason: "account deleted" })), "");
});

test("shared code changes show their size; the repo link shows the repo", () => {
  assert.equal(detail(event("code.changed", { snapshotId: "s1", fileCount: 3, added: 40, removed: 8 })), "3 files +40 −8");
  assert.equal(detail(event("code.changed", { snapshotId: "s1", fileCount: 1, added: 2, removed: 0 })), "1 file +2 −0");
  assert.equal(
    detail(event("repo.linked", { repoUrl: "capstone.cs.utah.edu/ensemble/ensembleai", baseBranch: "main" })),
    "capstone.cs.utah.edu/ensemble/ensembleai · compared with main"
  );
});

test("events with nothing more to say show no detail", () => {
  assert.equal(detail(event("workspace.exported", {})), "");
  assert.equal(detail(event("agent.connected", { agentName: "Claude" })), "");
});
