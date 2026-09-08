import { useEffect, useMemo, useState } from "react";
import { api, type AgentInfo, type WamEvent } from "../lib/api";

const ACTION_LABEL: Record<string, string> = {
  "message.posted": "",
  "proposal.created": "proposed",
  "proposal.approved": "approved",
  "proposal.rejected": "rejected",
};

function line(e: WamEvent): string {
  const p = e.payload as Record<string, string>;
  if (e.type === "message.posted") return p.text ?? "";
  if (e.type in ACTION_LABEL) return `${ACTION_LABEL[e.type]}: ${p.title ?? ""}`;
  return e.type;
}

/**
 * Not a live chat — nothing in WAM runs an LLM. This is an honest, one-way
 * notes log scoped to a single agent: what it has said or proposed, and
 * whatever notes a member has left it. If a real assistant is attached and
 * polling, it sees the note next time it reads the workspace.
 */
export default function AgentChannel({
  workspaceId,
  agents,
  events,
}: {
  workspaceId: string;
  agents: AgentInfo[];
  events: WamEvent[];
}) {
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
      if (e.type === "message.posted" && (e.payload as Record<string, unknown>).toAgentId === agent.id) return true;
      return false;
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

  return (
    <div className="card flex h-full flex-col">
      <div className="border-b border-neutral-800 px-4 py-2">
        <h2 className="text-sm font-semibold">Notes to an agent</h2>
        <p className="text-xs text-neutral-500">Not a live chat — it sees this next time it polls the workspace.</p>
      </div>

      {agents.length === 0 ? (
        <p className="p-4 text-sm text-neutral-500">Attach an agent below to start leaving it notes.</p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 border-b border-neutral-800 p-3">
            {agents.map((a) => (
              <button
                key={a.id}
                onClick={() => setSelected(a.id)}
                className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
                  a.id === selected
                    ? "bg-fuchsia-500/15 text-fuchsia-300"
                    : "border border-neutral-700 text-neutral-400 hover:bg-neutral-800"
                }`}
              >
                {a.name}
              </button>
            ))}
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto p-4">
            {thread.length === 0 && (
              <p className="text-sm text-neutral-500">
                Nothing yet with {agent?.name}. Its messages, proposals, and any notes you leave it show up here.
              </p>
            )}
            {thread.map((e) => {
              const isAgent = e.actor.kind === "agent";
              return (
                <div key={e.id} className="text-sm">
                  <span className="mr-2 font-mono text-[10px] text-neutral-600">
                    {String(e.seq).padStart(3, "0")}
                  </span>
                  {isAgent ? (
                    <span className="font-medium text-fuchsia-300">{e.actor.name}</span>
                  ) : (
                    <span className="font-medium text-neutral-300">{e.actor.name} → note</span>
                  )}
                  <span className="text-neutral-400"> {line(e)}</span>
                </div>
              );
            })}
          </div>

          <form onSubmit={sendNote} className="flex gap-2 border-t border-neutral-800 p-3">
            <input
              className="input"
              placeholder={agent ? `Leave a note for ${agent.name}…` : "Pick an agent above…"}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!agent}
            />
            <button className="btn-primary shrink-0" disabled={!agent || sending}>
              Send
            </button>
          </form>
        </>
      )}
    </div>
  );
}
