import { test } from "node:test";
import assert from "node:assert/strict";

import { HUES, HUE_NAMES, PICKABLE_HUES, hueFor, huesFor, tint, tintFor } from "./colors";

const members = ["archer", "luke", "omar", "mason"].map((id) => ({ id }));
const hues = huesFor(members);

test("each person gets their own hue, in join order, the same for everyone", () => {
  assert.deepEqual(members.map((m) => hueFor(hues, m.id)), HUES.slice(0, 4));
  assert.equal(new Set(HUES).size, HUES.length, "two people in a small team share a color");
});

test("an agent wears a lighter shade of its owner's color", () => {
  const owner = tintFor(hues, { person: { id: "luke" }, agent: null });
  const agent = tintFor(hues, { person: { id: "luke" }, agent: { id: "lukes-claude" } });
  assert.equal(agent.hue, owner.hue);
  const lightness = (c: string) => Number(c.match(/(\d+)%\)$/)?.[1]);
  assert.ok(lightness(agent.ink) > lightness(owner.ink), `${agent.ink} is not lighter than ${owner.ink}`);
});

test("someone who has left keeps a stable color", () => {
  assert.equal(hueFor(hues, "gone-user"), hueFor(hues, "gone-user"));
  assert.ok((HUES as readonly number[]).includes(hueFor(hues, "gone-user")));
});

test("a ninth member wraps around rather than going without", () => {
  const big = huesFor(Array.from({ length: 9 }, (_, i) => ({ id: `m${i}` })));
  assert.equal(hueFor(big, "m8"), HUES[0]);
});

test("a picked color is that person's, and nobody else's changes", () => {
  const picked = huesFor([{ id: "archer" }, { id: "luke", codeHue: 260 }, { id: "omar" }]);
  assert.equal(picked.get("luke"), 260);
  assert.equal(picked.get("archer"), HUES[0]);
  assert.equal(picked.get("omar"), HUES[2], "omar's join-order color moved when luke picked one");
});

test("someone whose join-order color was picked by another gets the next free one", () => {
  // Omar's join-order hue is HUES[2]; Archer picked it.
  const picked = huesFor([{ id: "archer", codeHue: HUES[2] }, { id: "luke" }, { id: "omar" }]);
  assert.equal(picked.get("archer"), HUES[2]);
  assert.equal(picked.get("luke"), HUES[1]);
  assert.notEqual(picked.get("omar"), HUES[2]);
  assert.equal(new Set(picked.values()).size, 3, "two people share a color");
});

test("colors stay off the accent orange and the danger red", () => {
  for (const hue of [...HUES, ...PICKABLE_HUES]) assert.ok(hue > 30 && hue < 345, `hue ${hue} reads as orange or red`);
  for (const hue of HUES) assert.ok((PICKABLE_HUES as readonly number[]).includes(hue), `join-order hue ${hue} can't be picked back`);
  for (const hue of PICKABLE_HUES) assert.ok(HUE_NAMES[hue], `hue ${hue} has no name for the picker`);
  assert.match(tint(205, false).wash, /\/ 0\.\d+\)$/, "the added-line wash should be translucent");
});
