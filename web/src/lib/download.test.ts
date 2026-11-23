import { test } from "node:test";
import assert from "node:assert/strict";

import { slug } from "./download";

test("slug makes a lowercase, dash-separated file name", () => {
  assert.equal(slug("Q3 Launch Plan!"), "q3-launch-plan");
  assert.equal(slug("Website   redesign"), "website-redesign");
});

test("slug trims dashes from the ends", () => {
  assert.equal(slug("  --Hello--  "), "hello");
});

test("slug falls back to 'workspace' when nothing usable is left", () => {
  assert.equal(slug(""), "workspace");
  assert.equal(slug("!!!"), "workspace");
  assert.equal(slug("日本語"), "workspace");
});
