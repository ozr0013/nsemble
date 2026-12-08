/**
 * Setup snippets for Add agent. They run the published bridge with
 * `npx -y @nsemble/mcp`, so connecting an agent doesn't need a clone of this
 * repo. Kept apart from the components so the quoting is unit tested: these
 * strings carry a live agent token into someone's shell or config file.
 */

export const MCP_PACKAGE = "@nsemble/mcp";
export const NPX_BRIDGE = ["npx", "-y", MCP_PACKAGE] as const;

export type SetupClient = "codex" | "claude" | "cursor" | "opencode";

/** A single-quoted POSIX shell word. */
export function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/** The bridge's environment. Codex and Claude Code also answer @mentions in chat while open. */
export function bridgeEnv(token: string, serverURL: string, replyClient?: "codex" | "claude"): Record<string, string> {
  return {
    WAM_AGENT_TOKEN: token,
    WAM_URL: serverURL,
    ...(replyClient ? { WAM_REPLY_CLIENT: replyClient } : {}),
  };
}

/**
 * One command that registers the published bridge with Codex or Claude Code.
 * The argument order matches `registerConnection` in `mcp/src/agent-connections.ts`:
 * Claude Code's `--env` takes several values, so `--transport` ends that list
 * before the server name.
 */
export function npxRegisterCommand(client: "codex" | "claude", serverName: string, token: string, serverURL: string): string {
  const env = Object.entries(bridgeEnv(token, serverURL, client)).map(([key, value]) => shellQuote(`${key}=${value}`));
  const bridge = NPX_BRIDGE.join(" ");
  if (client === "codex") {
    return `codex mcp add ${shellQuote(serverName)} ${env.map((e) => `--env ${e}`).join(" ")} -- ${bridge}`;
  }
  return `claude mcp add --env ${env.join(" ")} --transport stdio --scope local ${shellQuote(serverName)} -- ${bridge}`;
}

/** `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (every project). */
export function cursorConfig(token: string, serverURL: string, serverName = "nsemble"): string {
  return JSON.stringify({
    mcpServers: {
      [serverName]: { command: NPX_BRIDGE[0], args: NPX_BRIDGE.slice(1), env: bridgeEnv(token, serverURL) },
    },
  }, null, 2);
}

/**
 * OpenCode uses `mcp` and `environment`, rather than `mcpServers` and `env`.
 * Without a path it runs the published package; with one, a local build.
 */
export function openCodeConfig(token: string, serverURL: string, bridgePath?: string, serverName = "nsemble"): string {
  const command = bridgePath?.trim() ? ["node", bridgePath.trim()] : [...NPX_BRIDGE];
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    mcp: {
      [serverName]: {
        type: "local",
        command,
        enabled: true,
        environment: bridgeEnv(token, serverURL),
      },
    },
  }, null, 2);
}
