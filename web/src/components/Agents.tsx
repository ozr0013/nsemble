import { useEffect, useId, useRef, useState } from "react";
import { api, type AgentInfo, type ControlAction, type WamEvent } from "../lib/api";
import Panel, { clock } from "./Panel";
import { detail as describe } from "./Timeline";
import AgentSetup from "./AgentSetup";
import { firstFocusable, reveal } from "../lib/reveal";

/** Attach your own assistant. The token is shown once, at creation. */
export default function Agents({
  workspaceId,
  agents,
  meId,
  events,
  onChanged,
  readOnly = false,
  isOwner = false,
  openRequest,
}: {
  workspaceId: string;
  agents: AgentInfo[];
  meId: string;
  events: WamEvent[];
  onChanged: () => void;
  readOnly?: boolean;
  /** Whether I own the workspace, which lets me change any agent's trust. */
  isOwner?: boolean;
  /** Changes each time someone asks to add an agent from elsewhere (the header, Get started): opens the setup and goes to it. */
  openRequest?: number;
}) {
  const [adding, setAdding] = useState(false);
  const setupId = useId();
  const setupButton = useRef<HTMLButtonElement>(null);
  // Set by a request, cleared once the setup is open on screen to go to.
  const pendingReveal = useRef(false);

  useEffect(() => {
    if (!openRequest || readOnly) return;
    pendingReveal.current = true;
    setAdding(true);
  }, [openRequest, readOnly]);

  // Runs in the same commit when the setup was already open, otherwise once it opens.
  useEffect(() => {
    if (!adding || !pendingReveal.current) return;
    pendingReveal.current = false;
    const setup = document.getElementById(setupId);
    reveal(setup, firstFocusable(setup));
  }, [adding, openRequest, setupId]);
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

  function activity(a: AgentInfo): "live" | "recent" | "idle" | "never" {
    if (!a.lastSeenAt) return "never";
    const age = Date.now() - new Date(a.lastSeenAt).getTime();
    if (age < 120_000) return "live";
    if (age < 600_000) return "recent";
    return "idle";
  }

  const lastAction = (a: AgentInfo) => [...events].reverse().find((e) => e.actor.kind === "agent" && e.actor.id === a.id);

  return (
    <Panel
      label={<span className="font-sans text-[14px] font-semibold normal-case tracking-normal text-app-text">Agents <span className="ml-1 text-app-muted">{agents.length}</span></span>}
      className="shrink-0"
      right={readOnly ? undefined : (
        <button ref={setupButton} type="button" className="btn-go px-3" aria-expanded={adding} aria-controls={setupId} onClick={() => setAdding((open) => !open)}>
          <span aria-hidden="true">{adding ? "−" : "+"}</span> Add agent
        </button>
      )}
      bodyClassName="px-4 py-2"
    >
      {!readOnly && (
        <AgentSetup
          id={setupId}
          open={adding}
          workspaceId={workspaceId}
          agents={agents}
          onChanged={onChanged}
          onClose={() => { setAdding(false); setupButton.current?.focus(); }}
        />
      )}

      {agents.length === 0 && !adding && (
        <div className="space-y-1.5 py-1 text-[12.5px] leading-relaxed text-app-muted">
          <p>No agents yet.</p>
          {!readOnly && (
            <>
              <p>
                An agent is an AI assistant you already use, like Claude Code, Codex or OpenCode, connected to this
                workspace. It reads along and proposes changes, and by default nothing it proposes lands until someone
                here approves it.
              </p>
              <button type="button" className="btn-link" onClick={() => { pendingReveal.current = true; setAdding(true); }}>Add your first agent</button>
            </>
          )}
        </div>
      )}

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
                  {!readOnly && mine && (
                    <button className="btn-link opacity-0 transition group-hover:opacity-100 focus:opacity-100" onClick={async () => { await api.revokeAgent(workspaceId, a.id); onChanged(); }}>revoke</button>
                  )}
                </span>
              </div>
              <p className="mt-0.5 truncate pl-3.5 text-[11px] text-app-muted">
                {last ? `${describe(last) || last.type} · ${clock(last.createdAt)}` : a.lastSeenAt ? `Last call ${clock(a.lastSeenAt)}` : "Awaiting connection"}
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
