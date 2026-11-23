import { useEffect, useState } from "react";
import { api, type AgentInfo, type ControlAction, type WamEvent } from "../lib/api";
import { desktop } from "../lib/desktop";
import Panel, { clock } from "./Panel";
import { detail as describe } from "./Timeline";
import OpenCodeSetup from "./OpenCodeSetup";

/** Attach your own assistant. The token is shown once, at creation. */
export default function Agents({
  workspaceId,
  agents,
  meId,
  events,
  onChanged,
  readOnly = false,
  isOwner = false,
}: {
  workspaceId: string;
  agents: AgentInfo[];
  meId: string;
  events: WamEvent[];
  onChanged: () => void;
  readOnly?: boolean;
  /** Whether I own the workspace, which lets me change any agent's trust. */
  isOwner?: boolean;
}) {
  const [name, setName] = useState("");
  const [canWrite, setCanWrite] = useState(false);
  const [issued, setIssued] = useState<string | null>(null);
  // Who the shown token belongs to, and when, so the box can watch for its first call.
  const [issuedFor, setIssuedFor] = useState<{ name: string; at: number } | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The agent being given a new task, and the task as typed.
  const [redirecting, setRedirecting] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [controlError, setControlError] = useState<{ agentId: string; message: string } | null>(null);
  const [, tick] = useState(0);

  async function control(agentId: string, action: ControlAction, text?: string) {
    setControlError(null);
    try {
      await api.controlAgent(workspaceId, agentId, action, text);
      if (action === "redirect") { setRedirecting(null); setInstruction(""); }
      onChanged();
    } catch (err) {
      setControlError({ agentId, message: err instanceof Error ? err.message : String(err) });
    }
  }

  // "active now" ages out without a server event.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const scopes = canWrite ? ["read", "propose", "write"] : ["read", "propose"];
    setError(null);
    let token: string;
    try {
      ({ token } = await api.createAgent(workspaceId, name.trim(), scopes));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return;
    }
    setIssued(token);
    setIssuedFor({ name: name.trim(), at: Date.now() });
    setName("");
    setAdding(false);
    onChanged();
  }

  function activity(a: AgentInfo): "live" | "recent" | "idle" | "never" {
    if (!a.lastSeenAt) return "never";
    const age = Date.now() - new Date(a.lastSeenAt).getTime();
    if (age < 120_000) return "live";
    if (age < 600_000) return "recent";
    return "idle";
  }

  const lastAction = (a: AgentInfo) => [...events].reverse().find((e) => e.actor.kind === "agent" && e.actor.id === a.id);
  const serverURL = desktop?.serverURL ?? (typeof location !== "undefined" ? location.origin : "http://localhost:4000");
  const mcpCommand = (token: string) =>
    `claude mcp add nsemble -e WAM_AGENT_TOKEN=${token} -e WAM_URL=${serverURL} -- npx tsx <path-to-nsemble>/mcp/src/index.ts`;
  // Names aren't unique, so only a call made after this token was issued counts.
  const connected =
    issuedFor !== null &&
    agents.some((a) => a.name === issuedFor.name && a.lastSeenAt !== null && new Date(a.lastSeenAt).getTime() >= issuedFor.at - 5_000);

  return (
    <Panel
      label={`Agents · ${agents.length}`}
      className="max-h-[48%] shrink-0"
      right={readOnly ? undefined : <button className="btn-link" onClick={() => setAdding(!adding)}>{adding ? "cancel" : "+ attach"}</button>}
      bodyClassName="px-3 py-2"
    >
      {adding && (
        <form onSubmit={create} className="mb-2 space-y-2 rounded-lg bg-white/[.04] p-2.5">
          <input className="field" autoFocus placeholder="Name, e.g. Omar's Claude Code" value={name} onChange={(e) => setName(e.target.value)} />
          <label className="flex items-center gap-2 text-[12px] text-app-muted">
            <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} className="accent-[#ff6b47]" />
            allow direct writes (skips the gate)
          </label>
          <button className="btn-go" disabled={!name.trim()}>Create token</button>
          {error && <p className="text-[12px] text-red-300">Couldn't create the token: {error}</p>}
        </form>
      )}

      {issued && (
        <div className="mb-2 rounded-lg bg-app-accent/10 p-2.5 ring-1 ring-app-accent/30">
          <p className="label text-app-accent">Token · shown once</p>
          <code className="mt-1 block break-all font-mono text-[11px] text-app-text">{issued}</code>
          <p className="label mt-2 text-app-muted">Command · replace &lt;path-to-nsemble&gt; with your clone</p>
          <code className="mt-1 block break-all font-mono text-[10.5px] text-app-faint">{mcpCommand(issued)}</code>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <button className="btn-quiet py-1" onClick={() => void navigator.clipboard?.writeText(issued)}>Copy token</button>
            <button className="btn-quiet py-1" onClick={() => void navigator.clipboard?.writeText(mcpCommand(issued))}>Copy `claude mcp add`</button>
            <button className="btn-link" onClick={() => { setIssued(null); setIssuedFor(null); }}>dismiss</button>
          </div>
          <p className={`mt-2 text-[12px] ${connected ? "text-app-accent" : "text-app-muted"}`}>
            {connected ? "Connected ✓" : "Waiting for first connection…"}
          </p>
          <OpenCodeSetup key={issued} token={issued} serverURL={serverURL} />
        </div>
      )}

      {agents.length === 0 && !adding && <p className="px-1 py-1 text-[12.5px] text-app-muted">None attached yet. Each member brings their own assistant over MCP.</p>}

      <ul className="space-y-1.5">
        {agents.map((a) => {
          const act = activity(a);
          const last = lastAction(a);
          const held = a.control && a.control.state !== "running" ? a.control.state : null;
          const mine = a.ownerId === meId;
          return (
            <li key={a.id} className="group rounded-lg px-1.5 py-1 text-[13px]">
              <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${act === "live" ? "bg-app-accent shadow-[0_0_0_3px_rgba(255,107,71,.22)]" : act === "recent" ? "bg-amber-300" : "bg-white/15"}`} />
                  <span className="truncate font-medium">{a.name}</span>
                  {act === "live" && !held && <span className="pill-live">active</span>}
                  {held && <span className="pill-amber">{held === "paused" ? "paused" : "stopped"}</span>}
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {a.scopes.includes("write") && <span className="pill-amber">can write</span>}
                  {a.trust === "auto-append" && <span className="pill-amber" title="Appends land without review. Replacements still wait.">auto-appends</span>}
                  {!readOnly && (a.ownerId === meId || isOwner) && (
                    <button
                      className="btn-link opacity-0 transition group-hover:opacity-100 focus:opacity-100"
                      title={a.trust === "auto-append" ? "Review every change this agent proposes" : "Let this agent's appends land without review. Replacements still wait."}
                      onClick={async () => { await api.setAgentTrust(workspaceId, a.id, a.trust === "auto-append" ? "gated" : "auto-append"); onChanged(); }}
                    >
                      {a.trust === "auto-append" ? "gate all" : "trust appends"}
                    </button>
                  )}
                  {a.ownerId === meId && (
                    <button className="btn-link opacity-0 transition group-hover:opacity-100 focus:opacity-100" onClick={async () => { await api.revokeAgent(workspaceId, a.id); onChanged(); }}>revoke</button>
                  )}
                </span>
              </div>
              <p className="mt-0.5 truncate pl-3.5 font-mono text-[10.5px] text-app-faint">
                {a.tokenPrefix && `${a.tokenPrefix}… · `}{last ? `${describe(last) || last.type} · ${clock(last.createdAt)}` : a.lastSeenAt ? `last call ${clock(a.lastSeenAt)}` : "token issued, never connected"}
              </p>
              {/* Interrupting it mid-task. Anyone who can edit may stop it; starting it again or giving it a new task is its owner's call. */}
              {!readOnly && (act !== "never" || held) && (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 pl-3.5 text-[11.5px]">
                  {held ? (
                    <>
                      <span className="text-app-muted">{a.control!.acknowledged ? "It has seen this." : "It will see this on its next call."}</span>
                      {(mine || isOwner) && <button className="btn-link" onClick={() => void control(a.id, "resume")}>resume</button>}
                    </>
                  ) : (
                    <>
                      <button className="btn-link" title="It stops at its next call and can't propose until resumed" onClick={() => void control(a.id, "pause")}>pause</button>
                      <button className="btn-link" title="It drops its current task at its next call" onClick={() => void control(a.id, "cancel")}>stop</button>
                      {a.control?.action === "redirect" && !a.control.acknowledged && <span className="text-app-muted">New task sent; it will see it on its next call.</span>}
                    </>
                  )}
                  {mine && redirecting !== a.id && <button className="btn-link" onClick={() => { setRedirecting(a.id); setInstruction(""); }}>new task</button>}
                </div>
              )}
              {redirecting === a.id && (
                <form className="mt-1.5 space-y-1.5 pl-3.5" onSubmit={(e) => { e.preventDefault(); if (instruction.trim()) void control(a.id, "redirect", instruction.trim()); }}>
                  <textarea className="field min-h-[2.4rem] text-[12px]" rows={2} autoFocus placeholder="What should it do instead? It drops its current task." value={instruction} onChange={(e) => setInstruction(e.target.value)} />
                  <div className="flex gap-2">
                    <button className="btn-go py-1" disabled={!instruction.trim()}>Send new task</button>
                    <button type="button" className="btn-link" onClick={() => setRedirecting(null)}>cancel</button>
                  </div>
                </form>
              )}
              {controlError?.agentId === a.id && <p role="alert" className="mt-1 pl-3.5 text-[12px] text-red-300">{controlError.message}</p>}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
