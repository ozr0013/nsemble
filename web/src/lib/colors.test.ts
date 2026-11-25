import { test } from "node:test";
import assert from "node:assert/strict";

import { HUES, hueFor, tint, tintFor } from "./colors";

const members = ["archer", "luke", "omar", "mason"];

test("each person gets their own hue, in join order, the same for everyone", () => {
  assert.deepEqual(members.map((m) => hueFor(members, m)), HUES.slice(0, 4));
  assert.equal(new Set(HUES).size, HUES.length, "two people in a small team share a color");
});

test("an agent wears a lighter shade of its owner's color", () => {
  const owner = tintFor(members, { person: { id: "luke" }, agent: null });
  const agent = tintFor(members, { person: { id: "luke" }, agent: { id: "lukes-claude" } });
  assert.equal(agent.hue, owner.hue);
  const lightness = (c: string) => Number(c.match(/(\d+)%\)$/)?.[1]);
  assert.ok(lightness(agent.ink) > lightness(owner.ink), `${agent.ink} is not lighter than ${owner.ink}`);
});

test("someone who has left keeps a stable color", () => {
  assert.equal(hueFor(members, "gone-user"), hueFor(members, "gone-user"));
  assert.ok((HUES as readonly number[]).includes(hueFor(members, "gone-user")));
});

test("a ninth member wraps around rather than going without", () => {
  const big = Array.from({ length: 9 }, (_, i) => `m${i}`);
  assert.equal(hueFor(big, "m8"), HUES[0]);
});

test("colors stay off the accent orange and the danger red", () => {
  for (const hue of HUES) assert.ok(hue > 30 && hue < 345, `hue ${hue} reads as orange or red`);
  assert.match(tint(205, false).wash, /\/ 0\.\d+\)$/, "the added-line wash should be translucent");
});
