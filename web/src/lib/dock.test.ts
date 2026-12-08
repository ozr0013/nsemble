import { test } from "node:test";
import assert from "node:assert/strict";

import { docking, type Layout } from "./dock";

// The workspace's panels: the document in the middle, the cards and tabs on the right.
type V = "doc" | "start" | "review" | "chat" | "activity" | "replay" | "team" | "console";
const d = docking<V>(
  { left: [], center: ["doc"], right: ["start", "review", "chat", "activity", "replay", "team", "console"], bottom: [] },
  ["start", "review"],
);
const start = () => d.defaults();
const ALL = [...d.views].sort().join();
const everyPanelOnce = (l: Layout<V>) => [...l.docks.left, ...l.docks.center, ...l.docks.right, ...l.docks.bottom].sort().join() === ALL;

test("by default the document is in the middle, everything else on the right, each dock showing its first tab", () => {
  const l = start();
  assert.deepEqual(l.docks.center, ["doc"]);
  assert.equal(l.active.center, "doc");
  assert.equal(l.active.right, "chat", "a pinned card is never a dock's tab");
  assert.equal(l.active.left, null);
  assert.equal(l.active.bottom, null);
});

test("moving a tab to another dock shows it there, and its old dock shows the next tab", () => {
  const l = d.move(start(), "chat", "left");
  assert.deepEqual(l.docks.left, ["chat"]);
  assert.equal(l.active.left, "chat");
  assert.equal(l.active.right, "activity", "the right dock should show the tab that took chat's place");
  assert.ok(everyPanelOnce(l));
});

test("the last tab out of a dock falls back to the one before it, never to a card", () => {
  const l = d.move(d.activate(start(), "console"), "console", "bottom");
  assert.equal(l.active.right, "team");
  const onlyCards = ["chat", "activity", "replay", "team", "console"].reduce((acc, v) => d.move(acc, v as V, "left"), start());
  assert.deepEqual(onlyCards.docks.right, ["start", "review"]);
  assert.equal(onlyCards.active.right, null, "a dock with only cards shows no tab");
});

test("the document can leave the middle, and anything can go there", () => {
  const l = d.move(d.move(start(), "doc", "left"), "chat", "center");
  assert.deepEqual(l.docks.left, ["doc"]);
  assert.deepEqual(l.docks.center, ["chat"]);
  assert.equal(l.active.center, "chat");
  assert.ok(everyPanelOnce(l));
});

test("moving a card puts it in the dock without changing what any dock shows", () => {
  const l = d.move(start(), "review", "left");
  assert.deepEqual(l.docks.left, ["review"]);
  assert.equal(l.active.left, null);
  assert.equal(l.active.right, "chat");
  assert.ok(d.isShowing(l, "review"), "a card is on screen wherever it is");
  assert.equal(d.activate(l, "review"), l, "a card can't be made a dock's tab");
});

test("moving a tab that wasn't showing leaves its old dock showing what it was", () => {
  assert.equal(d.move(start(), "console", "bottom").active.right, "chat");
});

test("dropping between two tabs puts it there, counting panels as they were before the move", () => {
  // right is [start, review, chat, activity, replay, team, console]; drop chat (2) before team (5).
  assert.deepEqual(d.move(start(), "chat", "right", 5).docks.right, ["start", "review", "activity", "replay", "chat", "team", "console"]);
  assert.deepEqual(d.move(start(), "console", "right", 2).docks.right, ["start", "review", "console", "chat", "activity", "replay", "team"]);
  // Dropping a tab on its own place changes nothing.
  assert.deepEqual(d.move(start(), "replay", "right", 4).docks.right, start().docks.right);
  assert.deepEqual(d.move(start(), "replay", "right", 5).docks.right, start().docks.right);
  assert.deepEqual(d.move(d.move(start(), "chat", "left"), "team", "left", 99).docks.left, ["chat", "team"]);
});

test("a whole panel moves together, still showing what it showed, and leaves its cards", () => {
  const l = d.moveDock(d.activate(start(), "team"), "right", "left");
  assert.deepEqual(l.docks.left, ["chat", "activity", "replay", "team", "console"]);
  assert.equal(l.active.left, "team");
  assert.deepEqual(l.docks.right, ["start", "review"], "cards move on their own");
  assert.equal(l.active.right, null);
  assert.ok(everyPanelOnce(l));
});

test("a panel moved onto another joins its tabs, and the one it joins shows the moved panel's tab", () => {
  // Document and Replay grouped in the middle, then the group moved under the right panel's tabs.
  const grouped = d.move(start(), "replay", "center");
  const l = d.moveDock(grouped, "center", "right");
  assert.deepEqual(l.docks.right, ["start", "review", "chat", "activity", "team", "console", "doc", "replay"]);
  assert.equal(l.active.right, "replay");
  assert.deepEqual(l.docks.center, []);
  assert.equal(l.active.center, null);
});

test("moving a panel onto itself, or one with no tabs, changes nothing", () => {
  const s = start();
  assert.equal(d.moveDock(s, "right", "right"), s);
  assert.equal(d.moveDock(s, "left", "right"), s);
});

test("activating a tab shows it in its own dock only", () => {
  const l = d.activate(d.move(start(), "chat", "left"), "team");
  assert.equal(l.active.right, "team");
  assert.equal(l.active.left, "chat");
  assert.ok(d.isShowing(l, "team") && d.isShowing(l, "chat") && !d.isShowing(l, "activity"));
});

test("hiding a tab shows the one asked for, else the dock's first other tab", () => {
  const replaying = d.activate(start(), "replay");
  assert.equal(d.hide(replaying, "replay", "chat").active.right, "chat");
  assert.equal(d.hide(replaying, "replay", "doc").active.right, "chat", "doc isn't in that dock, so its first other tab");
  const s = start();
  assert.equal(d.hide(s, "replay"), s, "hiding a tab that isn't showing changes nothing");
});

test("hiding a tab alone in its dock tucks it behind another dock's tabs", () => {
  const alone = d.move(start(), "replay", "bottom");
  const l = d.hide(alone, "replay");
  assert.deepEqual(l.docks.bottom, []);
  assert.equal(l.active.bottom, null);
  assert.notEqual(d.dockOf(l, "replay"), "bottom");
  assert.equal(l.active.center, alone.active.center);
  assert.equal(l.active.right, alone.active.right, "the dock it joined should keep showing what it showed");
  assert.ok(!d.isShowing(l, "replay"));
});

test("a tab hidden from a dock of its own goes beside the tab shown instead, not into the first dock found", () => {
  // The middle comes first, but Replay belongs with Chat, away from the document it plays in.
  const l = d.hide(d.move(start(), "replay", "left"), "replay", "chat");
  assert.equal(d.dockOf(l, "replay"), "right");
  assert.deepEqual(l.docks.center, ["doc"]);
});

test("a remembered layout is used as saved", () => {
  const saved = d.move(d.move(d.move(start(), "team", "left"), "console", "bottom"), "review", "center");
  assert.deepEqual(d.normalize(JSON.parse(JSON.stringify(saved))), saved);
});

test("a remembered layout is repaired rather than trusted", () => {
  const l = d.normalize({ docks: { left: ["team", "team", "gone"], right: ["chat"], bottom: 7 }, active: { left: "chat", right: "review" } });
  assert.deepEqual(l.docks.left, ["team"], "duplicates and unknown panels should be dropped");
  assert.deepEqual(l.docks.center, ["doc"], "a panel it didn't mention should go where it starts");
  assert.deepEqual(l.docks.right, ["chat", "start", "review", "activity", "replay", "console"]);
  assert.equal(l.active.left, "team", "a dock can't show a panel that isn't in it");
  assert.equal(l.active.right, "chat", "a dock can't show a card as its tab");
  assert.equal(l.active.bottom, null);
  assert.ok(everyPanelOnce(l));
  for (const junk of [null, "x", 3, [], { docks: null }]) assert.deepEqual(d.normalize(junk), start());
});

test("a layout saved before the document could move gets the document back in the middle", () => {
  const before = { docks: { left: ["chat"], right: ["activity", "replay", "team", "console"], bottom: [] }, active: { left: "chat", right: "team", bottom: null } };
  const l = d.normalize(before);
  assert.deepEqual(l.docks.center, ["doc"]);
  assert.equal(l.active.right, "team");
  assert.ok(everyPanelOnce(l));
});
