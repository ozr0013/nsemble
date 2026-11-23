import { test } from "node:test";
import assert from "node:assert/strict";

import { publish, subscribe, type BusMessage } from "./bus.js";

test("a subscriber hears only its own workspace", () => {
  const heard: BusMessage[] = [];
  const stop = subscribe("ws-a", (m) => heard.push(m));
  publish({ type: "proposals", workspaceId: "ws-a" });
  publish({ type: "proposals", workspaceId: "ws-b" });
  stop();
  assert.deepEqual(heard, [{ type: "proposals", workspaceId: "ws-a" }]);
});

test("every subscriber to a workspace hears each message", () => {
  let first = 0;
  let second = 0;
  const stopFirst = subscribe("ws-c", () => first++);
  const stopSecond = subscribe("ws-c", () => second++);
  publish({ type: "agents", workspaceId: "ws-c" });
  stopFirst();
  stopSecond();
  assert.equal(first, 1);
  assert.equal(second, 1);
});

test("unsubscribing stops delivery", () => {
  let count = 0;
  const stop = subscribe("ws-d", () => count++);
  publish({ type: "agents", workspaceId: "ws-d" });
  stop();
  publish({ type: "agents", workspaceId: "ws-d" });
  assert.equal(count, 1);
});
