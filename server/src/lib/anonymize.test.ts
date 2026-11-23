import { test } from "node:test";
import assert from "node:assert/strict";

import { actorOf, DELETED_AGENT, DELETED_USER, NAME_COPYING_TYPES, scrubbed } from "./anonymize.js";

// The account being deleted, and the agent it owned.
const ME = "user-me";
const MY_AGENT = "agent-mine";
const ctx = (theirs: boolean) => ({ theirs, userId: ME, agentIds: new Set([MY_AGENT]) });

/** Every payload rewrite the rules promise, as [what, type, payload, made by them?, expected]. */
const REWRITES: [string, string, Record<string, unknown>, boolean, Record<string, unknown>][] = [
  ["their join", "member.joined", { name: "Omar" }, true, { name: DELETED_USER }],
  [
    "their approval",
    "proposal.approved",
    { proposalId: "p1", title: "Fix", decidedBy: "Omar" },
    true,
    { proposalId: "p1", title: "Fix", decidedBy: DELETED_USER },
  ],
  [
    "their rejection",
    "proposal.rejected",
    { proposalId: "p1", title: "Fix", decidedBy: "Omar" },
    true,
    { proposalId: "p1", title: "Fix", decidedBy: DELETED_USER },
  ],
  [
    "attaching their agent",
    "agent.attached",
    { agentName: "Omar's Claude", scopes: ["read"] },
    true,
    { agentName: DELETED_AGENT, scopes: ["read"] },
  ],
  ["their agent connecting", "agent.connected", { agentName: "Omar's Claude" }, true, { agentName: DELETED_AGENT }],
  [
    "a teammate's note to their agent",
    "message.posted",
    { text: "Thanks", toAgentId: MY_AGENT, toAgentName: "Omar's Claude" },
    false,
    { text: "Thanks", toAgentId: MY_AGENT, toAgentName: DELETED_AGENT },
  ],
  [
    "a hand-over that made them owner",
    "member.left",
    { reason: "account deleted", newOwnerId: ME, newOwnerName: "Omar" },
    false,
    { reason: "account deleted", newOwnerId: ME, newOwnerName: DELETED_USER },
  ],
];

for (const [what, type, payload, theirs, expected] of REWRITES) {
  test(`scrubbed rewrites ${what}`, () => {
    assert.deepEqual(scrubbed(type, payload, ctx(theirs)), expected);
  });
}

test("every type with a scrub rule is in NAME_COPYING_TYPES, or deletion would never look at it", () => {
  for (const [, type] of REWRITES) assert.ok(NAME_COPYING_TYPES.includes(type as never), `${type} is missing`);
});

test("scrubbed leaves teammates' own events alone", () => {
  assert.equal(scrubbed("member.joined", { name: "Hernan" }, ctx(false)), null);
  assert.equal(scrubbed("proposal.approved", { title: "Fix", decidedBy: "Hernan" }, ctx(false)), null);
  assert.equal(scrubbed("agent.attached", { agentName: "Hernan's Codex" }, ctx(false)), null);
});

test("scrubbed leaves a note to someone else's agent alone", () => {
  const payload = { text: "Thanks", toAgentId: "agent-other", toAgentName: "Hernan's Codex" };
  assert.equal(scrubbed("message.posted", payload, ctx(false)), null);
});

test("scrubbed keeps the text of their own messages (anonymize only, not delete)", () => {
  assert.equal(scrubbed("message.posted", { text: "Shipping it." }, ctx(true)), null);
});

test("scrubbed leaves a hand-over to someone else alone", () => {
  const payload = { reason: "account deleted", newOwnerId: "user-other", newOwnerName: "Hernan" };
  assert.equal(scrubbed("member.left", payload, ctx(false)), null);
});

test("scrubbed ignores event types that name nobody", () => {
  assert.equal(scrubbed("goal.set", { goal: "Ship Omar's feature" }, ctx(true)), null);
  assert.equal(scrubbed("session.created", { name: "Omar" }, ctx(true)), null);
});

test("scrubbed is idempotent and never mutates its input", () => {
  const payload = { name: "Omar" };
  const once = scrubbed("member.joined", payload, ctx(true));
  assert.deepEqual(payload, { name: "Omar" });
  assert.equal(scrubbed("member.joined", once!, ctx(true)), null);
});

const agents = new Map([["a1", { id: "a1", name: "Omar's Claude", ownerId: "u1" }]]);
const users = new Map([["u1", { id: "u1", name: "Omar" }]]);

test("actorOf names live agents and people", () => {
  assert.deepEqual(actorOf({ actorAgentId: "a1", actorUserId: "u1" }, agents, users), {
    kind: "agent",
    id: "a1",
    name: "Omar's Claude",
    ownerId: "u1",
  });
  assert.deepEqual(actorOf({ actorAgentId: null, actorUserId: "u1" }, agents, users), {
    kind: "user",
    id: "u1",
    name: "Omar",
  });
});

test("actorOf shows ids with no row behind them as deleted, not as system", () => {
  assert.deepEqual(actorOf({ actorAgentId: "gone", actorUserId: "gone-user" }, agents, users), {
    kind: "agent",
    id: "gone",
    name: DELETED_AGENT,
  });
  assert.deepEqual(actorOf({ actorAgentId: null, actorUserId: "gone-user" }, agents, users), {
    kind: "user",
    id: "gone-user",
    name: DELETED_USER,
  });
});

test("actorOf falls back to system only when there is no actor at all", () => {
  assert.deepEqual(actorOf({ actorAgentId: null, actorUserId: null }, agents, users), {
    kind: "system",
    id: "system",
    name: "system",
  });
});
