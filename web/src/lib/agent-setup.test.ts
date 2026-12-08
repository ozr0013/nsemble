import assert from "node:assert/strict";
import { test } from "node:test";

import { cursorConfig, npxRegisterCommand, openCodeConfig, shellQuote } from "./agent-setup";

test("shellQuote keeps a single quote literal", () => {
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
});

test("Claude Code: --transport ends the --env list before the server name", () => {
  const cmd = npxRegisterCommand("claude", "nsemble-1", "wam_t", "https://x.test");
  assert.equal(
    cmd,
    "claude mcp add --env 'WAM_AGENT_TOKEN=wam_t' 'WAM_URL=https://x.test' 'WAM_REPLY_CLIENT=claude' --transport stdio --scope local 'nsemble-1' -- npx -y @nsemble/mcp",
  );
});

test("Codex: one --env per variable, name first", () => {
  const cmd = npxRegisterCommand("codex", "nsemble-1", "wam_t", "https://x.test");
  assert.equal(
    cmd,
    "codex mcp add 'nsemble-1' --env 'WAM_AGENT_TOKEN=wam_t' --env 'WAM_URL=https://x.test' --env 'WAM_REPLY_CLIENT=codex' -- npx -y @nsemble/mcp",
  );
});

test("a quote in the URL can't break out of the command", () => {
  const cmd = npxRegisterCommand("codex", "n", "wam_t", "https://x.test/'; rm -rf ~");
  assert.ok(cmd.includes(`'WAM_URL=https://x.test/'\\''; rm -rf ~'`));
});

test("Cursor config runs the published package", () => {
  const config = JSON.parse(cursorConfig("wam_t", "https://x.test", "nsemble-1"));
  assert.deepEqual(config.mcpServers["nsemble-1"], {
    command: "npx",
    args: ["-y", "@nsemble/mcp"],
    env: { WAM_AGENT_TOKEN: "wam_t", WAM_URL: "https://x.test" },
  });
});

test("OpenCode config: npx by default, a local build when given a path", () => {
  const npx = JSON.parse(openCodeConfig("wam_t", "https://x.test"));
  assert.deepEqual(npx.mcp.nsemble.command, ["npx", "-y", "@nsemble/mcp"]);
  assert.deepEqual(npx.mcp.nsemble.environment, { WAM_AGENT_TOKEN: "wam_t", WAM_URL: "https://x.test" });
  const local = JSON.parse(openCodeConfig("wam_t", "https://x.test", " /repo/mcp/dist/index.js "));
  assert.deepEqual(local.mcp.nsemble.command, ["node", "/repo/mcp/dist/index.js"]);
});
