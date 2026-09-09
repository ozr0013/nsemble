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
    <div className="card p-5">
      <h2 className="eyebrow">Attached agents</h2>
      <p className="mt-1 text-sm text-landing-ink2">
        Each member brings their own assistant over MCP. Nobody shares an account.
      </p>

      <div className="mt-3 space-y-1">
        {agents.length === 0 && <p className="text-sm text-landing-ink3">None attached yet.</p>}
        {agents.map((a) => (
          <div key={a.id} className="flex items-center justify-between text-sm">
            <span>
              <span className="agent-dot" />
              <span className="font-medium text-landing-ink">{a.name}</span>
              <span className="ml-2 text-xs text-landing-ink3">{a.scopes.join(", ")}</span>
            </span>
            {a.ownerId === meId && (
              <button
                className="text-xs text-landing-ink3 hover:text-red-600"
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
        <label className="flex items-center gap-2 text-xs text-landing-ink2">
          <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
          grant direct write (skips the approval gate)
        </label>
        <button className="btn-ghost w-full">Attach agent</button>
      </form>

      {issued && (
        <div className="mt-3 border border-emerald-500/40 bg-emerald-50 p-3">
          <p className="text-xs font-medium text-emerald-700">Token, shown once. Point your assistant at it:</p>
          <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] text-landing-ink2">
            {`WAM_AGENT_TOKEN=${issued} npx wam-mcp`}
          </pre>
          <button className="mt-2 text-xs text-landing-ink3 hover:text-landing-ink" onClick={() => setIssued(null)}>
            dismiss
          </button>
        </div>
      )}
    </div>
  );
}
