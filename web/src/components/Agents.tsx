import { useState } from "react";
import { api, type AgentInfo } from "../lib/api";

/** Attach your own assistant. The token is shown once, at creation. */
export default function Agents({
  workspaceId,
  agents,
  meId,
  onChanged,
}: {
  workspaceId: string;
  agents: AgentInfo[];
  meId: string;
  onChanged: () => void;
}) {
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const scopes = canWrite ? ["read", "propose", "write"] : ["read", "propose"];
    const { token } = await api.createAgent(workspaceId, name.trim(), scopes);
    setIssued(token);
    setName("");
    onChanged();
  }

  return (
    <div className="card p-4">
      <h2 className="text-sm font-semibold">Attached agents</h2>
      <p className="mt-0.5 text-xs text-neutral-500">
        Each member brings their own assistant over MCP. Nobody shares an account.
      </p>

      <div className="mt-3 space-y-1">
        {agents.length === 0 && <p className="text-sm text-neutral-500">None attached yet.</p>}
        {agents.map((a) => (
          <div key={a.id} className="flex items-center justify-between text-sm">
            <span>
              <span className="text-fuchsia-300">{a.name}</span>
              <span className="ml-2 text-xs text-neutral-600">{a.scopes.join(", ")}</span>
            </span>
            {a.ownerId === meId && (
              <button
                className="text-xs text-neutral-500 hover:text-red-400"
                onClick={async () => {
                  await api.revokeAgent(workspaceId, a.id);
                  onChanged();
                }}
              >
                revoke
              </button>
            )}
          </div>
        ))}
      </div>

      <form onSubmit={create} className="mt-4 space-y-2">
        <input
          className="input"
          placeholder="Agent name, e.g. Omar's Claude"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label className="flex items-center gap-2 text-xs text-neutral-400">
          <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
          grant direct write (skips the approval gate)
        </label>
        <button className="btn-ghost w-full">Attach agent</button>
      </form>

      {issued && (
        <div className="mt-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
          <p className="text-xs text-emerald-400">Token, shown once. Point your assistant at it:</p>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-neutral-300">
            {`WAM_AGENT_TOKEN=${issued} npx wam-mcp`}
          </pre>
          <button className="mt-2 text-xs text-neutral-500 hover:text-neutral-300" onClick={() => setIssued(null)}>
            dismiss
          </button>
        </div>
      )}
    </div>
  );
}
