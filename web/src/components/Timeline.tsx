import { useEffect, useRef, useState } from "react";
import type { WamEvent } from "../lib/api";
import Panel, { clock } from "./Panel";

const LABELS: Record<string, string> = {
  "session.created": "opened the workspace",
  "member.joined": "joined",
  "agent.attached": "attached an agent",
  "agent.connected": "connected",
  "goal.set": "set the goal",
  "plan.set": "updated the plan",
  "message.posted": "said",
  "proposal.created": "proposed",
  "proposal.approved": "approved",
  "proposal.rejected": "rejected",
  "doc.updated": "wrote to the doc",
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

export default function Timeline({ events, onSend, className = "" }: { events: WamEvent[]; onSend: (text: string) => Promise<void>; className?: string }) {
  const bottom = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [events.length]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    try {
      await onSend(text);
      setDraft("");
    } finally {
      setSending(false);
    }
  }

  return (
    <Panel
      label="Activity"
      flatHeader={false}
      className={className}
      bodyClassName="flex flex-col"
    >
      <div className="flex shrink-0 gap-1 px-3 pb-1 pt-2">
        {FILTERS.map(([key, name]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-full px-2.5 py-0.5 font-mono text-[10.5px] transition ${filter === key ? "bg-app-accent/15 text-app-accent" : "text-app-faint hover:text-app-muted"}`}
          >
            {name}
          </button>
        ))}
      </div>
      <ul className="scroll min-h-0 flex-1 overflow-y-auto px-2 py-1">
        {events.filter((e) => shown(e) && (filter === "all" || e.actor.kind === filter)).map((e) => {
          const isAgent = e.actor.kind === "agent";
          const d = detail(e);
          const said = e.type === "message.posted";
          return (
            <li key={e.id} className="rounded-lg px-2 py-1.5 text-[13px] leading-snug" title={`#${e.seq}`}>
              <div className="flex items-baseline gap-1.5">
                {isAgent && <span className="agent-dot-dark" />}
                <span className="min-w-0 truncate font-medium">{e.actor.name}</span>
                {!said && <span className={`shrink-0 ${TONE[e.type] ?? "text-app-faint"}`}>{LABELS[e.type] ?? e.type}</span>}
                <span className="ml-auto shrink-0 pl-2 font-mono text-[10.5px] text-app-faint">{clock(e.createdAt)}</span>
              </div>
              {d && <p className={`mt-0.5 ${said ? "line-clamp-4 whitespace-pre-wrap text-app-text/90" : "truncate text-app-muted"}`} title={d}>{d}</p>}
            </li>
          );
        })}
        <div ref={bottom} />
      </ul>
      <form onSubmit={submit} className="flex shrink-0 gap-2 border-t border-white/[.06] p-2.5">
        <input className="field" placeholder="Message the team and agents…" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn-go" disabled={sending || !draft.trim()}>Post</button>
      </form>
    </Panel>
  );
}
