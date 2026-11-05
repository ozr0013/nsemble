import { useEffect, useRef, useState } from "react";
import type { WamEvent } from "../lib/api";
import Panel, { clock } from "./Panel";

const LABELS: Record<string, string> = {
  "session.created": "opened the workspace",
  "member.joined": "joined",
  "member.left": "left",
  "member.removed": "removed",
  "member.role_changed": "changed a role",
  "agent.attached": "attached an agent",
  "agent.connected": "connected",
  "goal.set": "set the goal",
  "plan.set": "updated the plan",
  "message.posted": "said",
  "proposal.created": "proposed",
  "proposal.approved": "approved",
  "proposal.rejected": "rejected",
  "doc.updated": "wrote to the doc",
  "workspace.exported": "downloaded a copy of the workspace",
};

const TONE: Record<string, string> = {
  "proposal.created": "text-amber-300",
  "proposal.approved": "text-app-accent",
  "proposal.rejected": "text-red-400",
  "agent.connected": "text-app-accent",
  "doc.updated": "text-app-text underline decoration-app-accent decoration-2 underline-offset-2",
};

export function detail(e: WamEvent) {
  const p = e.payload as Record<string, string>;
  if (e.type === "message.posted") return p.toAgentName ? `→ ${p.toAgentName}: ${p.text}` : p.text;
  if (e.type === "goal.set") return p.goal;
  if (e.type === "plan.set") return p.plan;
  if (e.type === "agent.attached") return p.agentName;
  if (e.type === "proposal.created" || e.type === "proposal.approved" || e.type === "proposal.rejected") return p.title;
  if (e.type === "doc.updated") return p.docKey ?? "notes";
  if (e.type === "session.created") return p.name;
  if (e.type === "member.removed") return p.name;
  if (e.type === "member.role_changed") return `${p.name} is now a ${p.role}`;
  if (e.type === "member.left") return p.newOwnerName ? `${p.newOwnerName} now owns the workspace` : "";
  return "";
}

/**
 * An approved proposal logs both "approved" and "wrote to the doc". The
 * second says nothing new, so the timeline shows only direct edits.
 */
const shown = (e: WamEvent) => !(e.type === "doc.updated" && (e.payload as { via?: string }).via === "proposal");

/** People and Agents narrow by who acted; system events show only under All. */
type Filter = "all" | "user" | "agent";
const FILTERS: [Filter, string][] = [["all", "All"], ["user", "People"], ["agent", "Agents"]];

export default function Timeline({ events, onSend, className = "", view = "chat", readOnly = false }: { events: WamEvent[]; onSend: (text: string) => Promise<void>; className?: string; view?: "chat" | "activity"; readOnly?: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const followLatest = useRef(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const entries = events.filter((e) => shown(e) && (view === "chat" ? e.type === "message.posted" : e.type !== "message.posted") && (filter === "all" || e.actor.kind === filter));

  useEffect(() => {
    if (followLatest.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [events.length, view, filter]);

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setError("");
    try {
      await onSend(text);
      setDraft("");
      followLatest.current = true;
    } catch (err) { setError((err as Error).message); }
    finally { setSending(false); }
  }

  return (
    <Panel label={view === "chat" ? "Workspace chat" : "Workspace activity"} flatHeader={false} className={className} bodyClassName="flex flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[.06] px-4 py-2.5">
        <div className="flex gap-1" aria-label="Filter by author">
          {FILTERS.map(([key, name]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => { followLatest.current = true; setFilter(key); }} className={`rounded-md px-2.5 py-1 text-[12px] transition ${filter === key ? "bg-white/[.1] font-medium text-app-text" : "text-app-muted hover:bg-white/[.04] hover:text-app-text"}`}>{name}</button>
          ))}
        </div>
        <span className="text-[11px] text-app-muted">{view === "chat" ? "Messages" : "Updates"}</span>
      </div>
      <ul ref={list} aria-label={view === "chat" ? "Chat messages" : "Activity events"} onScroll={() => { const el = list.current; if (el) followLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64; }} className={`scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 ${view === "chat" ? "space-y-4" : "space-y-1"}`}>
        {entries.length === 0 && <li className="py-8 text-center text-[13px] text-app-muted">{view === "chat" ? "No messages yet. Start a conversation below." : "No activity to show."}</li>}
        {entries.map((e) => {
          const isAgent = e.actor.kind === "agent";
          const d = detail(e);
          return view === "chat" ? (
            <li key={e.id} className="flex items-start gap-2.5">
              <span aria-hidden="true" className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center border text-[11px] font-medium ${isAgent ? "rounded-lg border-app-accent/25 bg-app-accent/10 text-app-accent" : "rounded-full border-white/15 bg-white/[.07] text-app-text"}`}>{isAgent ? "✳" : e.actor.name.slice(0, 1)}</span>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[12.5px] font-semibold text-app-text">{e.actor.name}</span>
                  <span className={`text-[10px] ${isAgent ? "text-app-accent" : "text-app-muted"}`}>{isAgent ? "Agent" : "Person"}</span>
                  <time dateTime={e.createdAt} className="ml-auto text-[10.5px] text-app-muted">{clock(e.createdAt)}</time>
                </div>
                <div className={`rounded-xl rounded-tl-sm border px-3 py-2.5 text-[13px] leading-[1.65] ${isAgent ? "border-app-accent/15 bg-app-accent/[.045]" : "border-white/[.09] bg-white/[.04]"}`}>
                  <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{d}</p>
                </div>
              </div>
            </li>
          ) : (
            <li key={e.id} className="flex items-start gap-3 border-b border-white/[.05] py-3 last:border-0">
              <span aria-hidden="true" className={`mt-0.5 text-[13px] ${TONE[e.type] ?? "text-app-muted"}`}>{e.type === "proposal.approved" ? "✓" : "·"}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] leading-relaxed"><span className="font-medium text-app-text">{e.actor.name}</span> <span className={TONE[e.type] ?? "text-app-muted"}>{LABELS[e.type] ?? e.type}</span></p>
                {d && <p className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-app-muted">{d}</p>}
              </div>
              <time dateTime={e.createdAt} className="mt-0.5 shrink-0 text-[10px] text-app-muted">{clock(e.createdAt)}</time>
            </li>
          );
        })}
      </ul>
      {view === "chat" && !readOnly && <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="shrink-0 space-y-2 border-t border-white/[.08] bg-app-surface/60 p-3">
        <label htmlFor="workspace-message" className="block text-[11px] font-medium text-app-muted">Message the workspace</label>
        <div className="flex items-end gap-2">
          <textarea id="workspace-message" className="field min-h-[2.75rem] max-h-28" rows={1} placeholder="Write a message…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }} />
          <button className="btn-go mb-0.5 px-3 py-2" disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send"}</button>
        </div>
        <p className="text-[10.5px] leading-relaxed text-app-muted">Shared with your workspace. Shift + Enter for a new line.</p>
        {error && <p role="alert" className="text-[12px] text-red-300">{error}</p>}
      </form>}
    </Panel>
  );
}
