/**
 * The agent tools and the model provider table are copied by hand into
 * several packages (see CLAUDE.md). These tests fail the build when a copy
 * drifts from the canonical one, instead of an agent finding out at runtime.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createServer } from "../../mcp/src/tools.js";
import { PROVIDERS as DESKTOP_PROVIDERS } from "../../desktop/src/llm.js";
import { PROVIDERS as CONSOLE_PROVIDERS, TOOLS as CONSOLE_TOOLS } from "../../web/src/lib/agent-tools.js";
import { COORDINATOR_TOOLS } from "./brain.js";
import { normalizeRepoUrl as clientNormalize } from "../../mcp/src/changes.js";
import { normalizeRepoUrl as serverNormalize } from "../../server/src/lib/code-sessions.js";
import { COORDINATOR_PROVIDERS as SERVER_PROVIDERS } from "../../server/src/lib/coordinator-config.js";

type Schema = { properties?: Record<string, { enum?: unknown[] }>; required?: string[] };

/** The canonical tools, as an MCP client sees them. No network: nothing is called. */
async function canonicalTools() {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ baseUrl: "http://unused.invalid", token: "unused" }).connect(serverSide);
  const client = new Client({ name: "contracts-test", version: "0" });
  await client.connect(clientSide);
  const { tools } = await client.listTools();
  await client.close();
  return new Map(tools.map((t) => [t.name, t.inputSchema as Schema]));
}

const shape = (s: Schema) => ({
  properties: Object.keys(s.properties ?? {}).sort(),
  required: [...(s.required ?? [])].sort(),
});

test("the desktop console offers exactly the MCP tools, with the same arguments", async () => {
  const canonical = await canonicalTools();
  assert.deepEqual(CONSOLE_TOOLS.map((t) => t.name).sort(), [...canonical.keys()].sort());
  for (const tool of CONSOLE_TOOLS) {
    assert.deepEqual(shape(tool.parameters as Schema), shape(canonical.get(tool.name)!), `${tool.name} arguments differ`);
  }
});

test("both copies of wam_propose accept the same kinds of write", async () => {
  const canonical = (await canonicalTools()).get("wam_propose")!;
  const console = CONSOLE_TOOLS.find((t) => t.name === "wam_propose")!.parameters as Schema;
  assert.deepEqual(console.properties?.kind?.enum, canonical.properties?.kind?.enum);
});

test("the coordinator's claude-code allowlist is exactly the MCP tools", async () => {
  assert.deepEqual([...COORDINATOR_TOOLS].sort(), [...(await canonicalTools()).keys()].sort());
});

test("the web console and the desktop app list the same model providers", () => {
  assert.deepEqual(CONSOLE_PROVIDERS, DESKTOP_PROVIDERS);
});

test("the server offers the master agent the providers the model client can call, with the same defaults", () => {
  assert.deepEqual(Object.keys(SERVER_PROVIDERS).sort(), Object.keys(DESKTOP_PROVIDERS).sort());
  for (const [id, p] of Object.entries(SERVER_PROVIDERS)) {
    const desktop = DESKTOP_PROVIDERS[id as keyof typeof DESKTOP_PROVIDERS];
    assert.equal(p.defaultModel, desktop.defaultModel, `${id} default model differs`);
    assert.equal(p.needsKey, desktop.needsKey, `${id} needsKey differs`);
  }
});

test("the sharing clients and the server agree on what counts as the linked repo", () => {
  const remotes = [
    "git@capstone.cs.utah.edu:ensemble/ensembleai.git",
    "https://user:token@capstone.cs.utah.edu/ensemble/ensembleai",
    "ssh://git@capstone.cs.utah.edu:22/ensemble/ensembleai.git",
    "HTTPS://GitHub.com/ozr0013/WAM/",
    "git@github.com:ozr0013/WAM.git",
    "file:///C:/repos/local.git",
  ];
  for (const r of remotes) assert.equal(clientNormalize(r), serverNormalize(r), r);
});
