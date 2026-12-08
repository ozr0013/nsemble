import { useState } from "react";
import { openCodeConfig } from "../lib/agent-setup";
import SetupCode from "./SetupCode";

export const starterPrompt = (serverName: string) => `Use the ${serverName} MCP server to read the workspace context.`;

export default function OpenCodeSetup({ token, serverURL, serverName = "nsemble", expanded = false, inline = false }: {
  token: string;
  serverURL: string;
  serverName?: string;
  expanded?: boolean;
  inline?: boolean;
}) {
  const [bridgePath, setBridgePath] = useState("");
  const absolutePath = /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(bridgePath.trim());
  const local = bridgePath.trim() && absolutePath ? bridgePath : undefined;
  const instructions = (
    <div className="space-y-2">
      <p>Merge this into your project's <code className="text-app-text">opencode.json</code>, keeping any existing settings. It runs the published bridge with <code className="text-app-text">npx</code>, so Node.js 22.13+ must be available to OpenCode. Keep the token-bearing config out of version control.</p>
      <SetupCode
        key={local ?? "npx"}
        title="opencode.json"
        value={openCodeConfig(token, serverURL, local, serverName)}
        preview={openCodeConfig("••••••••", serverURL, local, serverName)}
        copyLabel="Copy config"
      />
      <details className="rounded border border-white/10 px-3 py-2">
        <summary className="cursor-pointer">Use a local build instead</summary>
        <div className="mt-2 space-y-2">
          <p>In your nsemble checkout, run <code className="text-app-text">npm run build -w mcp</code>, then enter the bridge's path.</p>
          <label className="block">
            <span className="mb-1 block">Absolute path to the built MCP bridge</span>
            <input
              className="field w-full font-mono text-[11px]"
              placeholder="/absolute/path/to/nsemble/mcp/dist/index.js"
              value={bridgePath}
              onChange={(e) => setBridgePath(e.target.value)}
              spellCheck={false}
            />
          </label>
          {bridgePath && !absolutePath && <p className="text-app-accent">Enter an absolute path on the computer running OpenCode.</p>}
        </div>
      </details>
      <a className="btn-link" href="https://docs.opencode.ai/docs/mcp-servers/" target="_blank" rel="noreferrer">OpenCode MCP docs ↗</a>
    </div>
  );

  if (inline) return instructions;

  return (
    <details open={expanded || undefined} className="mt-3 text-[12px] text-app-muted">
      <summary className="cursor-pointer font-medium text-app-text">Connect OpenCode</summary>
      <div className="mt-2 space-y-2">
        {instructions}
        <p>Restart OpenCode and ask it to read the workspace context. The agent becomes active here after its first tool call.</p>
      </div>
    </details>
  );
}
