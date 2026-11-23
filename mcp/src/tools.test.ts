import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer } from "./tools.js";

/**
 * The bridge with the network replaced by a recorder: each test checks which
 * agent API request a tool call turns into. The real server end to end is
 * scripts/mcp-check.mjs.
 */

type Recorded = { url: string; method: string; auth: string | null; body: unknown };
let requests: Recorded[] = [];
let reply: { status: number; body: unknown } = { status: 200, body: { ok: true } };
const realFetch = globalThis.fetch;

beforeEach(() => {
  requests = [];
  reply = { status: 200, body: { ok: true } };
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init: RequestInit = {}) => {
    requests.push({
      url: String(input),
      method: init.method ?? "GET",
      auth: new Headers(init.headers).get("authorization"),
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify(reply.body), { status: reply.status, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

async function bridge() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ baseUrl: "http://nsemble.test", token: "wam_test_token" }).connect(serverSide);
  const client = new Client({ name: "tools-test", version: "0" });
  await client.connect(clientSide);
  return client;
}

const textOf = (result: Awaited<ReturnType<Client["callTool"]>>) =>
  (result.content as { type: string; text?: string }[]).map((c) => c.text ?? "").join("\n");

test("APPROVAL GATE: wam_propose queues a proposal and never writes the doc", async () => {
  const client = await bridge();
  await client.callTool({ name: "wam_propose", arguments: { title: "Add a note", content: "Hello" } });
  await client.close();
  assert.deepEqual(requests, [
    {
      url: "http://nsemble.test/api/agent/proposals",
      method: "POST",
      auth: "Bearer wam_test_token",
      body: { title: "Add a note", rationale: "", action: { kind: "doc.append", docKey: "notes", content: "Hello" } },
    },
  ]);
});

test("wam_propose passes through a replace to another doc", async () => {
  const client = await bridge();
  await client.callTool({
    name: "wam_propose",
    arguments: { title: "Rewrite", rationale: "Outdated", kind: "doc.replace", docKey: "plan", content: "New plan" },
  });
  await client.close();
  assert.deepEqual(requests[0].body, {
    title: "Rewrite",
    rationale: "Outdated",
    action: { kind: "doc.replace", docKey: "plan", content: "New plan" },
  });
});

test("reads default sensibly and encode what they send", async () => {
  const client = await bridge();
  await client.callTool({ name: "wam_read_doc", arguments: {} });
  await client.callTool({ name: "wam_read_doc", arguments: { key: "a b/c" } });
  await client.callTool({ name: "wam_read_events", arguments: {} });
  await client.close();
  assert.deepEqual(
    requests.map((r) => `${r.method} ${r.url}`),
    [
      "GET http://nsemble.test/api/agent/doc?key=notes",
      "GET http://nsemble.test/api/agent/doc?key=a%20b%2Fc",
      "GET http://nsemble.test/api/agent/events?since=-1",
    ]
  );
});

test("wam_post_message posts the text, attributed by the agent's token", async () => {
  const client = await bridge();
  await client.callTool({ name: "wam_post_message", arguments: { text: "Starting on the parser" } });
  await client.close();
  assert.equal(requests[0].url, "http://nsemble.test/api/agent/messages");
  assert.equal(requests[0].auth, "Bearer wam_test_token");
  assert.deepEqual(requests[0].body, { text: "Starting on the parser" });
});

test("an API refusal reaches the agent as a tool error with the server's reason", async () => {
  reply = { status: 403, body: { error: 'agent token lacks the "propose" scope' } };
  const client = await bridge();
  const result = await client.callTool({ name: "wam_propose", arguments: { title: "x", content: "y" } });
  await client.close();
  assert.equal(result.isError, true);
  assert.match(textOf(result), /lacks the "propose" scope/);
});

test("invalid arguments are refused before any request is made", async () => {
  const client = await bridge();
  let refused = false;
  try {
    const result = await client.callTool({ name: "wam_post_message", arguments: { text: "" } });
    refused = result.isError === true;
  } catch {
    refused = true;
  }
  await client.close();
  assert.equal(refused, true);
  assert.deepEqual(requests, []);
});
