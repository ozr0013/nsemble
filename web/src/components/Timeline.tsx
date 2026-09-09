import { useEffect, useRef } from "react";
import type { WamEvent } from "../lib/api";

const LABELS: Record<string, string> = {
  "session.created": "opened the workspace",
  "member.joined": "joined",
  "agent.attached": "attached an agent",
  "goal.set": "set the goal",
  "plan.set": "updated the plan",
  "message.posted": "said",
  "proposal.created": "proposed",
  "proposal.approved": "approved",
  "proposal.rejected": "rejected",
  "doc.updated": "wrote to the doc",
};

const TONE: Record<string, string> = {
  "proposal.created": "text-amber-600",
  "proposal.approved": "text-emerald-600",
  "proposal.rejected": "text-red-600",
  "doc.updated": "text-landing-ink2 underline decoration-landing-accent-deep decoration-2 underline-offset-2",
};

function detail(e: WamEvent) {
  const p = e.payload as Record<string, string>;
  if (e.type === "message.posted") return p.toAgentName ? `→ ${p.toAgentName}: ${p.text}` : p.text;
  if (e.type === "goal.set") return p.goal;
  if (e.type === "plan.set") return p.plan;
  if (e.type === "agent.attached") return p.agentName;
  if (e.type === "proposal.created" || e.type === "proposal.approved" || e.type === "proposal.rejected")
    return p.title;
  if (e.type === "doc.updated") return `${p.docKey ?? "notes"} (${p.via ?? "edit"})`;
  if (e.type === "session.created") return p.name;
  return "";
}

export default function Timeline({ events }: { events: WamEvent[] }) {
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [events.length]);

  return (
    <div className="card flex h-full flex-col">
      <div className="border-b border-landing-ink/12 px-4 py-2.5">
        <h2 className="eyebrow">Timeline</h2>
        <p className="mt-0.5 text-xs text-landing-ink3">Ordered, attributed, replayable from seq 0</p>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-4">
        {events.map((e) => (
          <div key={e.id} className="text-sm">
            <span className="mr-2 font-mono text-[10px] text-landing-ink3">
              {String(e.seq).padStart(3, "0")}
            </span>
            <span className="font-medium text-landing-ink">
              {e.actor.kind === "agent" && <span className="agent-dot" />}
              {e.actor.name}
              {e.actor.kind === "agent" && <span className="ml-1 text-[10px] text-landing-ink3">agent</span>}
            </span>{" "}
            <span className={TONE[e.type] ?? "text-landing-ink3"}>{LABELS[e.type] ?? e.type}</span>{" "}
            <span className="text-landing-ink2">{detail(e)}</span>
          </div>
        ))}
        <div ref={bottom} />
      </div>
    </div>
  );
}
