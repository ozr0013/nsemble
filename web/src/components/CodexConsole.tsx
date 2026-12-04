import { useEffect, useRef, useState } from "react";
import { useMessageBox } from "./Splitter";
import { desktop, type CodexSnapshot, type CodexStatus } from "../lib/desktop";

const USAGE_URL = "https://chatgpt.com/settings/usage";
const empty: CodexSnapshot = { items: [], running: false, model: "", agentName: "Codex" };

export default function CodexConsole({ workspaceId, onChanged }: { workspaceId: string; onChanged: () => void }) {
  const [status, setStatus] = useState<CodexStatus>();
  // The task box can be dragged taller by its top edge.
  const box = useMessageBox("wam.layout.codex-box-height", "Resize the task box");
  const [snapshot, setSnapshot] = useState<CodexSnapshot>(empty);
  const [models, setModels] = useState<{ id: string; label: string; isDefault: boolean }[]>([]);
  const [model, setModel] = useState("");
  const [task, setTask] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const refresh = useRef(onChanged); refresh.current = onChanged;

  useEffect(() => {
    if (!desktop?.codex) return;
    let alive = true;
    void desktop.codex.status().then((s) => { if (alive) setStatus(s); }).catch((e) => { if (alive) setError(e.message); });
    const unsubscribe = desktop.codex.onEvent((event) => {
      if (!alive) return;
      if (event.type === "auth") setStatus((s) => s ? { ...s, auth: event.status } : { auth: event.status, available: true });
      if (event.type === "session" && event.workspaceId === workspaceId) setSnapshot(event.snapshot);
    });
    return () => { alive = false; unsubscribe(); };
  }, [workspaceId]);

  useEffect(() => {
    let alive = true;
    setSnapshot(empty); setModels([]); setModel(""); setError("");
    if (!desktop?.codex || !status?.auth.connected || !status.available) return;
    setLoading(true);
    void Promise.all([desktop.codex.models(workspaceId), desktop.codex.snapshot(workspaceId)])
      .then(([list, state]) => {
        if (!alive) return;
        setModels(list); setSnapshot(state);
        setModel(list.some((m) => m.id === state.model) ? state.model : (list.find((m) => m.isDefault) ?? list[0])?.id ?? "");
        refresh.current();
      }).catch((e) => { if (alive) setError(e.message); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [workspaceId, status?.auth.connected, status?.auth.activeId, status?.available]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [snapshot.items]);

  if (!desktop?.codex) return <p className="p-4 text-[13px] leading-relaxed text-app-muted">Open Ensemble’s desktop app to connect Codex and work here with your ChatGPT account.</p>;

  async function action(fn: () => Promise<CodexStatus>) {
    setBusy(true); setError("");
    try { setStatus(await fn()); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function send(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || loading || status?.auth.pending || snapshot.running || !status?.auth.connected || !model || !task.trim()) return;
    const prompt = task.trim(); setTask(""); setError(""); setBusy(true);
    try { setSnapshot(await desktop!.codex.run(workspaceId, prompt, model)); refresh.current(); }
    catch (e) { setTask(prompt); setError((e as Error).message); }
    finally { setBusy(false); }
  }
  const connected = status?.auth.connected;
  const pending = status?.auth.pending;
  const running = snapshot.running;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-3 border-b border-white/[.06] p-3">
        <div>
          <p className="text-[13px] font-medium">Codex in your workspace</p>
          <p className="mt-1 text-[12px] leading-relaxed text-app-muted">Use your ChatGPT account. Give Codex tasks here; review its proposed changes with your team.</p>
        </div>
        {status && !status.available && (
          <div className="space-y-2 text-[12px]">
            <p className="text-app-muted">Install the Codex CLI once, then restart Ensemble:</p>
            <code className="block select-all rounded-md bg-white/[.04] p-2">npm install -g @openai/codex</code>
            <button className="btn-quiet py-1" disabled={busy} onClick={() => void action(() => desktop!.codex.chooseExecutable())}>Choose existing Codex executable…</button>
          </div>
        )}
        {status?.available && !connected && !pending && (
          <button className="btn-go" disabled={busy} onClick={() => void action(() => desktop!.codex.login(status.auth.activeId))}>{busy ? "Opening browser…" : "Continue with ChatGPT"}</button>
        )}
        {pending && (
          <div className="flex items-center justify-between gap-3 text-[12px]">
            <span className="text-app-muted" role="status">Finish signing in in your browser…</span>
            <button className="btn-link" disabled={busy} onClick={() => void action(() => desktop!.codex.cancelLogin())}>Cancel sign-in</button>
          </div>
        )}
        {!connected && status && status.auth.accounts.length > 0 && !pending && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <select className="field text-[12px]" aria-label="Saved ChatGPT account" value={status.auth.activeId ?? ""} disabled={busy} onChange={(e) => void action(() => desktop!.codex.selectAccount(e.target.value))}>
              {!status.auth.activeId && <option value="">Choose a saved account</option>}
              {status.auth.accounts.map((a) => <option key={a.id} value={a.id}>{a.email} · {a.id.slice(-6)}</option>)}
            </select>
            <button className="btn-link" disabled={busy} onClick={() => void action(() => desktop!.codex.login())}>Use another ChatGPT account</button>
          </div>
        )}
        {connected && (
          <>
            <p className="text-[12px] text-app-muted">Mention {snapshot.agentName} in workspace Chat for an automatic text reply while this workspace is open.</p>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <span className="min-w-0 truncate"><span className="agent-dot-dark" />{status.auth.email}</span>
              <button className="btn-link" disabled={busy || pending} onClick={() => void action(() => desktop!.codex.logout())}>Sign out</button>
            </div>
            {status.auth.accounts.length > 1 && (
              <select className="field text-[12px]" aria-label="ChatGPT account" value={status.auth.activeId} disabled={busy || running || pending} onChange={(e) => void action(() => desktop!.codex.selectAccount(e.target.value))}>
                {status.auth.accounts.map((a) => <option key={a.id} value={a.id}>{a.email} · {a.id.slice(-6)}{a.connected ? "" : " · reconnect"}</option>)}
              </select>
            )}
            <div className="flex items-center gap-2">
              <select className="field min-w-0 flex-1 text-[12px]" aria-label="Codex model" value={model} disabled={busy || running || loading} onChange={(e) => setModel(e.target.value)}>
                {!models.length && <option value="">{loading ? "Connecting Codex…" : "No models loaded"}</option>}
                {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              <button className="btn-link shrink-0" disabled={busy || running || loading || pending || !snapshot.threadId} onClick={async () => { setError(""); setBusy(true); try { setSnapshot(await desktop!.codex.newThread(workspaceId)); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }}>New chat</button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-app-muted">
              <span>Using ChatGPT plan</span>
              <button className="btn-link" onClick={() => desktop!.openExternal(USAGE_URL)}>Manage usage ↗</button>
            </div>
            <button className="btn-link text-[11px]" disabled={busy || running || pending} onClick={() => void action(() => desktop!.codex.login())}>Use another ChatGPT account</button>
          </>
        )}
        {connected && status.auth.needsWelcome && (
          <div role="dialog" aria-label="ChatGPT plan connected" className="rounded-lg bg-white/[.04] p-3 text-[12px]">
            <p className="font-medium">You’re using your ChatGPT plan</p>
            <p className="mt-1 leading-relaxed text-app-muted">Eligible requests in Ensemble use your ChatGPT plan and its usage limits. Manage usage in ChatGPT settings.</p>
            <button className="btn-quiet mt-2 py-1" onClick={() => void action(() => desktop!.codex.acknowledge())}>Got it</button>
          </div>
        )}
        {(error || status?.auth.error) && (
          <div role="alert" className="space-y-2 text-[12px] leading-relaxed text-red-300">
            <p>{error || status?.auth.error}</p>
            {connected && <button className="btn-link" disabled={busy || running} onClick={async () => { setError(""); setLoading(true); try { const list = await desktop!.codex.models(workspaceId); setModels(list); if (!list.some((m) => m.id === model)) setModel((list.find((m) => m.isDefault) ?? list[0])?.id ?? ""); setSnapshot(await desktop!.codex.snapshot(workspaceId)); } catch (e) { setError((e as Error).message); } finally { setLoading(false); } }}>Retry connection</button>}
            {connected && <button className="btn-link ml-3" disabled={busy || running || pending} onClick={() => void action(() => desktop!.codex.login(status.auth.activeId))}>Reconnect ChatGPT</button>}
          </div>
        )}
      </div>
      <div className="scroll min-h-0 flex-1 overflow-y-auto p-3 text-[12.5px]" aria-live="polite">
        {!snapshot.items.length && <p className="leading-relaxed text-app-muted">{connected ? "Ask Codex to read the workspace and propose a next step. You can keep the conversation going with follow-up messages." : "Sign in to connect Codex. Ensemble connects the workspace tools automatically."}</p>}
        {snapshot.items.map((item) => item.kind === "toolCall" || item.kind === "toolResult" ? (
          <details key={item.id} className="mb-2 font-mono text-[11px] text-app-muted">
            <summary className="cursor-pointer">{item.kind === "toolCall" ? "→" : "←"} {item.title}</summary>
            <pre className="mono-block scroll mt-1 max-h-56 overflow-auto whitespace-pre-wrap">{item.body}</pre>
          </details>
        ) : (
          <div key={item.id} className={`mb-3 whitespace-pre-wrap ${item.kind === "error" ? "text-red-300" : item.kind === "done" ? "text-app-accent" : ""}`}>
            <p className="label mb-1">{item.title}</p>{item.body}
          </div>
        ))}
        {running && <p className="text-[11px] text-app-muted" role="status">Codex is working…</p>}
        <div ref={bottom} />
      </div>
      {box.divider}
      <form className={`flex shrink-0 gap-2 p-2.5 ${box.sized ? "items-end" : ""}`} onSubmit={(e) => void send(e)}>
        <textarea ref={box.ref} style={box.style} className={`field flex-1 ${box.sized ? "" : "min-h-[2.4rem] max-h-32"}`} aria-label="Task for Codex" rows={1} value={task} disabled={!connected || loading || pending} placeholder={connected ? "Give Codex a task or follow up… ⌘↵" : "Connect Codex above to get started"} onChange={(e) => setTask(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter") { e.preventDefault(); void send(); } }} />
        {running ? <button type="button" className="btn-quiet" onClick={() => { void desktop!.codex.stop(workspaceId).catch((e) => setError(e.message)); }}>Stop</button> : <button className="btn-go" disabled={!connected || busy || loading || pending || !task.trim() || !model}>{busy ? "Starting…" : "Send"}</button>}
      </form>
    </div>
  );
}
