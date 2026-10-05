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
  "proposal.approved": "text-landing-accent-light",
  "proposal.rejected": "text-red-400",
  "agent.connected": "text-landing-accent-light",
  "doc.updated": "text-night-text underline decoration-landing-accent decoration-2 underline-offset-2",
};

export function detail(e: WamEvent) {
  const p = e.payload as Record<string, string>;
  if (e.type === "message.posted") return p.toAgentName ? `→ ${p.toAgentName}: ${p.text}` : p.text;
  if (e.type === "goal.set") return p.goal;
  if (e.type === "plan.set") return p.plan;
  if (e.type === "agent.attached" || e.type === "agent.connected") return p.agentName;
  if (e.type === "proposal.created" || e.type === "proposal.approved" || e.type === "proposal.rejected") return p.title;
  if (e.type === "doc.updated") return `${p.docKey ?? "notes"} (${p.via ?? "edit"})`;
  if (e.type === "session.created") return p.name;
  return "";
}

export default function Timeline({ events, onSend, className = "" }: { events: WamEvent[]; onSend: (text: string) => Promise<void>; className?: string }) {
  const bottom = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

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
      label="Timeline"
      className={className}
      right={<span className="font-mono text-[10.5px] text-night-faint">{events.length} events · gapless from seq 0</span>}
      bodyClassName="flex flex-col"
    >
      <ul className="scroll min-h-0 flex-1 divide-y divide-white/[.04] overflow-y-auto">
        {events.map((e) => {
          const isAgent = e.actor.kind === "agent";
          const d = detail(e);
          return (
            <li key={e.id} className="flex items-baseline gap-2 px-4 py-1.5 text-[13px]">
              <span className="seq">{e.seq}</span>
              {isAgent && <span className="agent-dot-dark" />}
              <span className="shrink-0 font-medium">{e.actor.name}</span>
              <span className={`shrink-0 ${TONE[e.type] ?? "text-night-faint"}`}>{LABELS[e.type] ?? e.type}</span>
              {d && <span className="min-w-0 truncate text-night-muted" title={d}>{d}</span>}
              <span className="ml-auto shrink-0 font-mono text-[10.5px] text-night-faint">{clock(e.createdAt)}</span>
            </li>
          );
        })}
        <div ref={bottom} />
      </ul>
      <form onSubmit={submit} className="flex shrink-0 gap-2 border-t border-white/[.06] p-2.5">
        <input className="field" placeholder="Say something to the team and their agents…" value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button className="btn-go" disabled={sending || !draft.trim()}>Post</button>
      </form>
    </Panel>
  );
}
