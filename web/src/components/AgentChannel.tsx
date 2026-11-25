import { useEffect, useMemo, useState } from "react";
import { api, type AgentInfo, type WamEvent } from "../lib/api";

const ACTION_LABEL: Record<string, string> = {
  "message.posted": "",
  "proposal.created": "proposed",
  "proposal.approved": "approved",
  "proposal.rejected": "rejected",
  "agent.connected": "connected",
};

function line(e: WamEvent): string {
  const p = e.payload as Record<string, string>;
  if (e.type === "message.posted") return p.text ?? "";
  if (e.type in ACTION_LABEL) return `${ACTION_LABEL[e.type]}${p.title ? `: ${p.title}` : ""}`;
  return e.type;
}

/**
 * Not a live chat: nothing here runs an LLM. A one-way notes log scoped to a
 * single agent: what it has said or proposed, and whatever notes a member has
 * left it. A real assistant sees the note next time it reads the workspace.
 */
export default function AgentChannel({ workspaceId, agents, events }: { workspaceId: string; agents: AgentInfo[]; events: WamEvent[] }) {
  const [selected, setSelected] = useState<string | null>(agents[0]?.id ?? null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    if (!selected && agents.length > 0) setSelected(agents[0].id);
    if (selected && !agents.some((a) => a.id === selected)) setSelected(agents[0]?.id ?? null);
  }, [agents, selected]);

  const agent = agents.find((a) => a.id === selected) ?? null;

  const thread = useMemo(() => {
    if (!agent) return [];
    return events.filter((e) => {
      if (e.actor.kind === "agent" && e.actor.id === agent.id) return true;
      if (e.type !== "message.posted") return false;
      const { toAgentId, mentions } = e.payload as { toAgentId?: string; mentions?: { id: string }[] };
      return toAgentId === agent.id || !!mentions?.some((m) => m.id === agent.id);
    });
  }, [events, agent]);

  async function sendNote(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || !agent) return;
    setSending(true);
    try {
      await api.postMessage(workspaceId, draft.trim(), agent.id);
      setDraft("");
    } finally {
      setSending(false);
    }
  }

  if (agents.length === 0) {
    return <p className="p-4 text-[12.5px] text-app-muted">Attach an agent to start leaving it notes. It sees them next time it polls.</p>;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap gap-1 border-b border-white/[.06] px-3 py-2">
        {agents.map((a) => (
          <button
            key={a.id}
            onClick={() => setSelected(a.id)}
            className={`rounded-full px-2.5 py-0.5 font-mono text-[10.5px] transition ${a.id === selected ? "bg-app-text text-app-bg" : "bg-white/[.06] text-app-muted hover:text-app-text"}`}
          >
            {a.name}
          </button>
        ))}
      </div>

      <ul className="scroll min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-2 text-[12.5px]">
        {thread.length === 0 && <li className="text-app-muted">Nothing yet with {agent?.name}. Its messages, proposals, and your notes show up here.</li>}
        {thread.map((e) => {
          const isAgent = e.actor.kind === "agent";
          return (
            <li key={e.id} className="flex items-baseline gap-2">
              <span className="seq">{e.seq}</span>
              <span className="min-w-0">
                {isAgent ? (
                  <span className="font-medium"><span className="agent-dot-dark" />{e.actor.name}</span>
                ) : (
                  <span className="font-medium">{e.actor.name} <span className="text-app-faint">→ note</span></span>
                )}
                <span className="text-app-muted"> {line(e)}</span>
              </span>
            </li>
          );
        })}
      </ul>

      <form onSubmit={sendNote} className="flex shrink-0 gap-2 border-t border-white/[.06] p-2.5">
        <input className="field" placeholder={agent ? `Leave a note for ${agent.name}…` : "Pick an agent above…"} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={!agent} />
        <button className="btn-go" disabled={!agent || sending || !draft.trim()}>Send</button>
      </form>
    </div>
  );
}
