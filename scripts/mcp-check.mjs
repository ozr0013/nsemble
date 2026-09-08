/**
 * Checks the MCP bridge the way a teammate's assistant would use it: spawn the
 * stdio server with an agent token, list its tools, orient, then propose.
 *
 *   node scripts/mcp-check.mjs <agentToken>
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const agentToken = process.argv[2];
if (!agentToken) {
  console.error("usage: node scripts/mcp-check.mjs <agentToken>");
  process.exit(1);
}

let failures = 0;
const check = (label, ok, detail = "") => {
  console.log(`${ok ? "  ok  " : " FAIL "} ${label}${!ok && detail ? `\n        ${detail}` : ""}`);
  if (!ok) failures++;
};

console.log("\nWAM MCP bridge check\n");

const transport = new StdioClientTransport({
  command: "npx",
  args: ["tsx", "mcp/src/index.ts"],
  env: { ...process.env, WAM_AGENT_TOKEN: agentToken, WAM_URL: process.env.WAM_URL ?? "http://localhost:4000" },
});

const client = new Client({ name: "wam-check", version: "0.1.0" });
await client.connect(transport);
check("assistant connected to the WAM MCP server", true);

const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
check(
  "exposes the workspace toolset",
  ["wam_context", "wam_list_proposals", "wam_post_message", "wam_propose", "wam_read_doc", "wam_read_events"].every(
    (n) => names.includes(n)
  ),
  names.join(", ")
);

const ctx = await client.callTool({ name: "wam_context", arguments: {} });
const ctxText = ctx.content[0].text;
check("wam_context returns the workspace", ctxText.includes("workspace"), ctxText.slice(0, 200));

const proposed = await client.callTool({
  name: "wam_propose",
  arguments: {
    title: "Note from the MCP bridge",
    rationale: "Confirming an outside assistant can reach the approval gate.",
    kind: "doc.append",
    content: "Written through MCP.",
  },
});
const proposeText = proposed.content[0].text;
check("wam_propose queues a proposal", proposeText.includes("pending"), proposeText);
check(
  "the tool tells the assistant nothing was written yet",
  proposeText.includes("approval"),
  proposeText
);

const doc = await client.callTool({ name: "wam_read_doc", arguments: { key: "notes" } });
check(
  "APPROVAL GATE: the proposed text is not in the doc",
  !doc.content[0].text.includes("Written through MCP."),
  doc.content[0].text
);

await client.close();
console.log(`\n${failures === 0 ? "All MCP checks passed." : `${failures} check(s) FAILED.`}\n`);
process.exit(failures === 0 ? 0 : 1);
