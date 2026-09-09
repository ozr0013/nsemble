import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import {
  api,
  getToken,
  type Proposal,
  type User,
  type WamEvent,
  type WorkspaceDetail,
} from "../lib/api";
import SharedDoc from "../components/SharedDoc";
import Timeline from "../components/Timeline";
import Proposals from "../components/Proposals";
import Agents from "../components/Agents";
import MasterAgent from "../components/MasterAgent";
import AgentChannel from "../components/AgentChannel";

export default function Workspace({ me }: { me: User }) {
  const { id = "" } = useParams();
  const [detail, setDetail] = useState<WorkspaceDetail | null>(null);
  const [events, setEvents] = useState<WamEvent[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [presence, setPresence] = useState<{ kind: string; id: string; name: string }[]>([]);
  const [message, setMessage] = useState("");
  const [goalDraft, setGoalDraft] = useState("");
  const wsRef = useRef<WebSocket | null>(null);

  const loadDetail = useCallback(async () => {
    const { workspace } = await api.workspace(id);
    setDetail(workspace);
    setGoalDraft(workspace.goal);
  }, [id]);

  const loadProposals = useCallback(async () => {
    const { proposals } = await api.proposals(id);
    setProposals(proposals);
  }, [id]);

  useEffect(() => {
    void loadDetail();
    void loadProposals();
  }, [loadDetail, loadProposals]);

  // Live event stream: replay on connect, then append as things happen.
  useEffect(() => {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(
      `${proto}//${location.host}/ws/events?workspace=${id}&token=${encodeURIComponent(getToken() ?? "")}`
    );
    wsRef.current = ws;

    ws.onmessage = (raw) => {
      const msg = JSON.parse(raw.data as string);
      if (msg.type === "replay") setEvents(msg.events);
      else if (msg.type === "event")
        setEvents((prev) => (prev.some((e) => e.id === msg.event.id) ? prev : [...prev, msg.event]));
      else if (msg.type === "proposals") void loadProposals();
      else if (msg.type === "presence") setPresence(msg.participants);
    };

    return () => ws.close();
  }, [id, loadProposals]);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!message.trim()) return;
    await api.postMessage(id, message.trim());
    setMessage("");
  }

  if (!detail) return <div className="p-10 text-sm text-landing-ink3">Loading workspace…</div>;

  const pending = proposals.filter((p) => p.status === "pending").length;

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <div className="flex flex-wrap items-start justify-between gap-6 border border-landing-ink bg-white px-5 py-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-landing-ink">{detail.name}</h1>
          <form
            className="mt-1.5 flex items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              await api.setGoal(id, goalDraft);
            }}
          >
            <input
              className="w-[32rem] max-w-full border-b border-transparent bg-transparent text-sm text-landing-ink2
                outline-none hover:border-landing-ink/20 focus:border-landing-ink"
              value={goalDraft}
              placeholder="State the goal for this session…"
              onChange={(e) => setGoalDraft(e.target.value)}
            />
            {goalDraft !== detail.goal && <button className="btn-ghost text-xs">Save goal</button>}
          </form>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1.5 text-right">
          <span className="font-mono text-xs text-landing-ink3">{detail.id}</span>
          <span className="text-xs text-landing-ink3">
            {presence.length > 0 ? `${presence.map((p) => p.name).join(", ")} online` : "nobody else online"}
          </span>
          {pending > 0 && (
            <span className="border border-amber-600/40 bg-amber-50 px-2.5 py-1 font-mono text-[11px] uppercase text-amber-700">
              {pending} awaiting approval
            </span>
          )}
        </div>
      </div>

      <div className="mt-6">
        <MasterAgent
          workspaceId={id}
          plan={detail.plan}
          proposals={proposals}
          agents={detail.agents}
          onPlanSaved={loadDetail}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="h-[22rem] lg:col-span-2">
          <SharedDoc workspaceId={id} me={me.name} />
        </div>
        <div className="h-[22rem]">
          <Proposals workspaceId={id} proposals={proposals} onDecided={loadProposals} />
        </div>

        <div className="h-96 lg:col-span-2">
          <Timeline events={events} />
        </div>
        <div className="h-96">
          <AgentChannel workspaceId={id} agents={detail.agents} events={events} />
        </div>
      </div>

      <form onSubmit={send} className="mt-6 flex gap-2">
        <input
          className="input"
          placeholder="Say something to the team and their agents…"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
        <button className="btn-primary shrink-0">Post</button>
      </form>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <Agents workspaceId={id} agents={detail.agents} meId={me.id} onChanged={loadDetail} />
        <div className="card p-5">
          <h2 className="eyebrow">Members</h2>
          <div className="mt-3 space-y-1.5 text-sm">
            {detail.members.map((m) => (
              <div key={m.id} className="flex justify-between">
                <span className="text-landing-ink">{m.name}</span>
                <span className="text-xs text-landing-ink3">{m.role}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-landing-ink3">Share the workspace ID above so a teammate can join.</p>
        </div>
      </div>
    </div>
  );
}
