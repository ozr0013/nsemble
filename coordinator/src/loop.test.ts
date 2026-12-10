/**
 * The master agent's start, against a fake nsemble server and a fake model
 * (both one local HTTP server; Ollama speaks the same protocol as OpenAI).
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

import { setRetryWaits } from "../../desktop/src/llm.js";
import { runCoordinator, Stopped, type LoopStatus } from "./loop.js";

/** What the model answers with: an HTTP status each time, then 200s. */
let failures: number[] = [];
let prompts: string[] = [];
let server: http.Server;
let base = "";
let stateRoot = "";

beforeEach(async () => {
  failures = [];
  prompts = [];
  setRetryWaits([1, 1]);
  stateRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nsemble-loop-test-"));
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const reply = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url?.startsWith("/api/agent/context")) {
        return reply(200, { workspace: { id: "w", name: "Test" }, you: { agentId: "a", name: "Coordinator", scopes: ["read", "propose"] } });
      }
      if (req.url?.startsWith("/api/agent/events")) return reply(200, { events: [] });
      prompts.push((JSON.parse(raw) as { messages: { content: string }[] }).messages[1].content);
      const status = failures.shift();
      if (status) return reply(status, { error: { message: "nope" } });
      reply(200, { choices: [{ message: { role: "assistant", content: "Hello." }, finish_reason: "stop" }] });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  fs.rmSync(stateRoot, { recursive: true, force: true });
});

/** Runs the loop until it says it's running or in trouble, then stops it. */
async function untilSettled() {
  const controller = new AbortController();
  const seen: LoopStatus[] = [];
  await assert.rejects(
    runCoordinator({
      binding: { baseUrl: base, token: "wam_test" },
      brainConfig: () => ({ engine: "api", provider: "ollama", model: "fake", creds: { ollamaHost: base } }),
      stateRoot,
      log: () => {},
      signal: controller.signal,
      onStatus: (status) => {
        seen.push(status);
        if (status !== "starting") controller.abort();
      },
      tuning: { pollMs: 5 },
    }),
    Stopped
  );
  return seen.at(-1);
}

test("a rejected key is still checked after the key is replaced", async () => {
  failures = [401];
  assert.equal(await untilSettled(), "error");
  // A new key restarts the loop. It must try the key, not just say "running".
  prompts = [];
  assert.equal(await untilSettled(), "running");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /just started/);
});

test("it introduces itself once, not after every restart", async () => {
  assert.equal(await untilSettled(), "running");
  prompts = [];
  assert.equal(await untilSettled(), "running");
  assert.equal(prompts.length, 0);
});

test("an overloaded model is tried again before anyone is told", async () => {
  failures = [529, 503];
  assert.equal(await untilSettled(), "running");
  assert.equal(prompts.length, 3);
});

test("a rejected key isn't retried", async () => {
  failures = [401];
  assert.equal(await untilSettled(), "error");
  assert.equal(prompts.length, 1);
});
