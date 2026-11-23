import { test } from "node:test";
import assert from "node:assert/strict";

import { detectConflicts } from "./conflicts";
import type { Proposal } from "./api";

let n = 0;
/** A proposal from `agentId` (or from no agent) touching `docKey`. */
function proposal(agentId: string | null, docKey?: string, status: Proposal["status"] = "pending"): Proposal {
  n++;
  return {
    id: `p${n}`,
    title: `Proposal ${n}`,
    rationale: "",
    action: { kind: "doc.append", content: "x", ...(docKey ? { docKey } : {}) },
    status,
    createdAt: new Date(0).toISOString(),
    decidedAt: null,
    decidedBy: null,
    agent: agentId ? { id: agentId, name: agentId, owner: { id: "u1", name: "Omar" } } : null,
  };
}

test("two agents with pending proposals on one doc conflict", () => {
  const a = proposal("agent-a", "notes");
  const b = proposal("agent-b", "notes");
  assert.deepEqual(detectConflicts([a, b]), [{ docKey: "notes", proposals: [a, b] }]);
});

test("a missing doc key counts as notes", () => {
  const a = proposal("agent-a");
  const b = proposal("agent-b", "notes");
  assert.equal(detectConflicts([a, b])[0]?.docKey, "notes");
});

test("one agent's several proposals are not a conflict", () => {
  assert.deepEqual(detectConflicts([proposal("agent-a", "notes"), proposal("agent-a", "notes")]), []);
});

test("different docs don't conflict", () => {
  assert.deepEqual(detectConflicts([proposal("agent-a", "notes"), proposal("agent-b", "plan")]), []);
});

test("decided proposals and proposals without an agent are ignored", () => {
  const decided = proposal("agent-b", "notes", "approved");
  const noAgent = proposal(null, "notes");
  assert.deepEqual(detectConflicts([proposal("agent-a", "notes"), decided, noAgent]), []);
});
