import { useEffect, useState } from "react";
import { api, API_BASE, type AgentInfo } from "../lib/api";
import { desktop } from "../lib/desktop";
import OpenCodeSetup from "./OpenCodeSetup";

type Connection = { id: string; token: string };

export default function OpenCodeConsole({ workspaceId, meId, meName, agents, onChanged }: {
  workspaceId: string;
  meId: string;
  meName: string;
  agents: AgentInfo[];
  onChanged: () => void;
}) {
  const serverURL = desktop?.serverURL ?? (API_BASE || location.origin);
  const secretKey = `opencode.agent.${JSON.stringify([serverURL, meId, workspaceId])}`;
  const [connection, setConnection] = useState<Connection | null>(null);
  const [loading, setLoading] = useState(Boolean(desktop));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let current = true;
    void desktop?.secrets.get(secretKey).then((value) => {
      if (!current || !value) return;
      const saved: unknown = JSON.parse(value);
      if (saved && typeof saved === "object" && "id" in saved && "token" in saved && typeof saved.id === "string" && typeof saved.token === "string") {
        setConnection({ id: saved.id, token: saved.token });
      }
    }).catch((err: Error) => { if (current) setError(err.message); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [secretKey]);

  const agent = agents.find((a) => a.id === connection?.id);
  const attached = Boolean(connection && agent);

  async function attach() {
    setBusy(true);
    setError("");
    try {
      const result = await api.createAgent(workspaceId, `${meName}'s OpenCode`, ["read", "propose"]);
      const next = { id: result.agent.id, token: result.token };
      setConnection(next);
      onChanged();
      await desktop?.secrets.set(secretKey, JSON.stringify(next));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!connection) return;
    setBusy(true);
    setError("");
    try {
      if (agent) await api.revokeAgent(workspaceId, connection.id);
      await desktop?.secrets.set(secretKey, null);
      setConnection(null);
      onChanged();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="scroll min-h-0 flex-1 overflow-y-auto p-4 text-[12.5px] leading-relaxed">
      <h3 className="font-medium text-app-text">OpenCode in your workspace</h3>
      <p className="mt-1 text-app-muted">Connect your OpenCode session through MCP. Read shared context and send proposed changes to your team for approval.</p>
      <div className="my-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-app-muted" role="status">{loading ? "Loading connection…" : attached ? agent?.lastSeenAt ? "Connected · OpenCode has called a workspace tool" : "Ready for setup · waiting for the first tool call" : "No OpenCode connection"}</p>
        {attached ? (
          <button className="btn-link" disabled={busy} onClick={() => void disconnect()}>Disconnect</button>
        ) : (
          <button className="btn-go" disabled={loading || busy} onClick={() => void attach()}>{busy ? "Connecting…" : "Connect OpenCode"}</button>
        )}
      </div>
      {error && <p role="alert" className="mb-3 text-red-400">{error}</p>}
      {connection && <OpenCodeSetup key={connection.id} token={connection.token} serverURL={serverURL} expanded />}
      <p className="mt-4 border-t border-white/[.06] pt-3 text-app-muted">Run tasks and choose models in OpenCode. Its workspace activity and proposals appear in Ensemble's Activity panel.</p>
    </div>
  );
}
