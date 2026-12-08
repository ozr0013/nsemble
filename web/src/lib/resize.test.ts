import { test } from "node:test";
import assert from "node:assert/strict";

import { clampSize, KEY_STEP, KEY_STEP_LARGE, parseStoredSize, sizeForDrag, sizeForKey } from "./resize";

const bounds = { min: 200, max: 800 };

test("sizes stay within bounds", () => {
  assert.equal(clampSize(500, bounds), 500);
  assert.equal(clampSize(50, bounds), 200);
  assert.equal(clampSize(5000, bounds), 800);
});

test("a window too small for both panes keeps the minimum, not a negative size", () => {
  assert.equal(clampSize(500, { min: 200, max: -40 }), 200);
});

test("an unmeasured container doesn't cap a pane", () => {
  assert.equal(clampSize(1200, { min: 200, max: Infinity }), 1200);
});

test("dragging a pane on the near side grows it as the divider moves away", () => {
  // The divider sits right of (or below) the pane: moving it right grows the pane.
  assert.equal(sizeForDrag(400, 1000, 1100, 1, bounds), 500);
  assert.equal(sizeForDrag(400, 1000, 900, 1, bounds), 300);
});

test("dragging a pane on the far side grows it as the divider moves toward it", () => {
  // The side column is right of its divider: moving the divider left widens it.
  assert.equal(sizeForDrag(400, 1000, 900, -1, bounds), 500);
  assert.equal(sizeForDrag(400, 1000, 1300, -1, bounds), 200, "clamped at the minimum");
});

test("arrow keys nudge along the divider's axis only", () => {
  assert.equal(sizeForKey("ArrowRight", false, 400, "x", 1, bounds), 400 + KEY_STEP);
  assert.equal(sizeForKey("ArrowLeft", true, 400, "x", 1, bounds), 400 - KEY_STEP_LARGE);
  assert.equal(sizeForKey("ArrowLeft", false, 400, "x", -1, bounds), 400 + KEY_STEP, "a far-side pane grows toward the left");
  assert.equal(sizeForKey("ArrowDown", false, 400, "y", 1, bounds), 400 + KEY_STEP);
  assert.equal(sizeForKey("ArrowUp", false, 400, "x", 1, bounds), null, "up does nothing to a side-by-side divider");
});

test("Home and End go to the limits, Enter resets, other keys are ignored", () => {
  assert.equal(sizeForKey("Home", false, 400, "x", 1, bounds), 200);
  assert.equal(sizeForKey("End", false, 400, "x", 1, bounds), 800);
  assert.equal(sizeForKey("End", false, 400, "x", 1, { min: 200, max: Infinity }), 400, "no largest size before measuring");
  assert.equal(sizeForKey("Enter", false, 400, "y", 1, bounds), "reset");
  assert.equal(sizeForKey("a", false, 400, "x", 1, bounds), null);
});

test("only sensible remembered sizes are used", () => {
  assert.equal(parseStoredSize("420"), 420);
  assert.equal(parseStoredSize("419.6"), 420);
  for (const bad of [null, "", "abc", "-5", "0", "Infinity", "1e9"]) assert.equal(parseStoredSize(bad), null, String(bad));
});
