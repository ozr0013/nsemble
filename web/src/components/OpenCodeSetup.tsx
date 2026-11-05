import { useState } from "react";

/** OpenCode uses `mcp` and `environment`, rather than `mcpServers` and `env`. */
export function openCodeConfig(token: string, serverURL: string, bridgePath: string) {
  return JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    mcp: {
      nsemble: {
        type: "local",
        command: ["node", bridgePath.trim()],
        enabled: true,
        environment: { WAM_AGENT_TOKEN: token, WAM_URL: serverURL },
      },
    },
  }, null, 2);
}

export default function OpenCodeSetup({ token, serverURL, expanded = false }: { token: string; serverURL: string; expanded?: boolean }) {
  const [bridgePath, setBridgePath] = useState("");
  const [status, setStatus] = useState("");
  const absolutePath = /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(bridgePath.trim());
  const config = openCodeConfig(token, serverURL, bridgePath);

  async function copy() {
    try {
      await navigator.clipboard.writeText(config);
      setStatus("OpenCode config copied.");
    } catch {
      setStatus("Could not copy. Select and copy the config below.");
    }
  }

  return (
    <details open={expanded || undefined} className="mt-3 text-[12px] text-app-muted">
      <summary className="cursor-pointer font-medium text-app-text">Connect OpenCode</summary>
      <div className="mt-2 space-y-2">
        <p>In your Ensemble checkout, run <code className="text-app-text">npm run build -w mcp</code>. Node.js 22.13+ must be available to OpenCode.</p>
        <label className="block">
          <span className="mb-1 block">Absolute path to the built MCP bridge</span>
          <input
            className="field w-full font-mono text-[11px]"
            placeholder="/absolute/path/to/ensemble/mcp/dist/index.js"
            value={bridgePath}
            onChange={(e) => { setBridgePath(e.target.value); setStatus(""); }}
            spellCheck={false}
          />
        </label>
        {bridgePath && !absolutePath && <p className="text-app-accent">Enter an absolute path on the computer running OpenCode.</p>}
        <p>Merge this into your project's <code className="text-app-text">opencode.json</code>, keeping any existing settings. It includes your agent token; keep it out of version control.</p>
        <pre className="max-h-52 overflow-auto rounded bg-black/20 p-2 font-mono text-[10px] text-app-text">{absolutePath ? config : "Enter the bridge path to generate your config."}</pre>
        <button className="btn-quiet py-1" disabled={!absolutePath} onClick={() => void copy()}>Copy OpenCode config</button>
        <p role="status">{status}</p>
        <p>Restart OpenCode, then ask: <span className="text-app-text">Use nsemble to read the workspace context.</span> The agent becomes active here after its first tool call.</p>
        <a className="btn-link" href="https://docs.opencode.ai/docs/mcp-servers/" target="_blank" rel="noreferrer">OpenCode MCP docs ↗</a>
      </div>
    </details>
  );
}
