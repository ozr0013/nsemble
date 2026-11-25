import { test } from "node:test";
import assert from "node:assert/strict";

import { workspaceSection, workspaceSections } from "./workspace-navigation";

test("every known section round-trips from the ?view= value", () => {
  for (const section of Object.keys(workspaceSections)) assert.equal(workspaceSection(section), section);
});

test("a missing or unknown ?view= falls back to chat", () => {
  assert.equal(workspaceSection(null), "chat");
  assert.equal(workspaceSection(""), "chat");
  assert.equal(workspaceSection("settings"), "chat");
});

test("object prototype names in the URL aren't mistaken for sections", () => {
  assert.equal(workspaceSection("toString"), "chat");
  assert.equal(workspaceSection("__proto__"), "chat");
  assert.equal(workspaceSection("constructor"), "chat");
});
