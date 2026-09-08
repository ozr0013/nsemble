#!/usr/bin/env node
/**
 * WAM MCP server — the "bring your own agent" bridge.
 *
 * A team member points their own assistant (Claude Desktop, Claude Code,
 * Cursor, anything that speaks MCP) at this stdio server with an agent token.
 * The workspace, not the assistant, is the MCP server: many agents mediate
 * over the same shared state, and every write goes through the approval gate.
 *
 *   WAM_AGENT_TOKEN=wam_... WAM_URL=http://localhost:4000 wam-mcp
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const BASE = (process.env.WAM_URL ?? "http://localhost:4000").replace(/\/$/, "");
const TOKEN = process.env.WAM_AGENT_TOKEN;

if (!TOKEN) {
  console.error("WAM_AGENT_TOKEN is required. Create an agent in the workspace UI to get one.");
  process.exit(1);
}

async function call(path: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE}/api/agent${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${TOKEN}`,
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `WAM returned ${res.status}`);
  return body as Record<string, unknown>;
}

const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
});

const server = new McpServer({ name: "wam", version: "0.1.0" });

server.tool(
  "wam_context",
  "Orient yourself in the shared WAM workspace: the goal, who else is here, " +
    "how many proposals are waiting, and the last 25 events. Call this first.",
  {},
  async () => text(await call("/context"))
);

server.tool(
  "wam_read_doc",
  "Read the current contents of a shared document in the workspace.",
  { key: z.string().default("notes").describe("Document key, defaults to 'notes'") },
  async ({ key }) => text(await call(`/doc?key=${encodeURIComponent(key)}`))
);

server.tool(
  "wam_read_events",
  "Read the attributed event log from a sequence number forward, to catch up " +
    "on what teammates and their agents did while you were away.",
  { since: z.number().default(-1).describe("Return events with seq greater than this") },
  async ({ since }) => text(await call(`/events?since=${since}`))
);

server.tool(
  "wam_post_message",
  "Say something in the shared timeline, attributed to you. Use this to " +
    "explain what you are about to do so teammates can follow along.",
  { text: z.string().min(1) },
  async ({ text: body }) =>
    text(await call("/messages", { method: "POST", body: JSON.stringify({ text: body }) }))
);

server.tool(
  "wam_propose",
  "Propose a change to a shared document. This does NOT write anything: the " +
    "proposal appears in the workspace for a human teammate to approve, edit, " +
    "or reject. This is the only way to change shared state without the write scope.",
  {
    title: z.string().min(1).describe("One line describing the change"),
    rationale: z.string().default("").describe("Why this change, for the human reviewing it"),
    kind: z.enum(["doc.append", "doc.replace"]).default("doc.append"),
    docKey: z.string().default("notes"),
    content: z.string().min(1).describe("The text to append, or the full replacement text"),
  },
  async ({ title, rationale, kind, docKey, content }) =>
    text(
      await call("/proposals", {
        method: "POST",
        body: JSON.stringify({ title, rationale, action: { kind, docKey, content } }),
      })
    )
);

server.tool(
  "wam_list_proposals",
  "List proposals in the workspace and their approval status.",
  {},
  async () => text(await call("/proposals"))
);

const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[wam-mcp] connected to ${BASE}`);
