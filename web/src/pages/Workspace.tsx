import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import {
  api,
  getToken,
  wsBase,
  type Proposal,
  type User,
  type WamEvent,
  type WorkspaceDetail,
} from "../lib/api";
import { desktop, isDesktop } from "../lib/desktop";
import { LiveDot } from "../components/Panel";
import SharedDoc from "../components/SharedDoc";
import Timeline from "../components/Timeline";
import Proposals from "../components/Proposals";
import Agents from "../components/Agents";
import AgentConsole from "../components/AgentConsole";
import MasterAgent from "../components/MasterAgent";
import AgentChannel from "../components/AgentChannel";
import Members from "../components/Members";

type Presence = { kind: string; id: string; name: string };

/**
 * One workspace on one screen. Left: the plan, who is here, and the agents.
 * Center: the shared document and the live timeline. Right: the approval
 * gate and a place to run or talk to an agent. Nothing on the page scrolls;
 * every panel scrolls inside itself.
 */
export default function Workspace({ me }: { me: User }) {
  const { id = "" } = useParams();
  const [detail, setDetail] = useState<WorkspaceDetail | null>(null);
  const [events, setEvents] = useState<WamEvent[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [goalDraft, setGoalDraft] = useState("");
  const [rightTab, setRightTab] = useState<"console" | "notes">(isDesktop ? "console" : "notes");
  const [copied, setCopied] = useState(false);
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
    const ws = new WebSocket(`${wsBase()}/ws/events?workspace=${id}&token=${encodeURIComponent(getToken() ?? "")}`);
    wsRef.current = ws;

    ws.onmessage = (raw) => {
      const msg = JSON.parse(raw.data as string);
      if (msg.type === "replay") setEvents(msg.events);
      else if (msg.type === "event") {
        setEvents((prev) => (prev.some((e) => e.id === msg.event.id) ? prev : [...prev, msg.event]));
        const t = msg.event.type as string;
        if (t === "agent.attached" || t === "agent.connected" || t === "member.joined" || t === "plan.set" || t === "goal.set") void loadDetail();
      } else if (msg.type === "proposals") void loadProposals();
      else if (msg.type === "agents") void loadDetail(); // an agent just called in: refresh last-seen
      else if (msg.type === "presence") setPresence(msg.participants);
    };

    return () => ws.close();
  }, [id, loadProposals, loadDetail]);

  useEffect(() => {
    if (detail) desktop?.session({ token: getToken(), workspaceId: id, workspaceName: detail.name });
  }, [id, detail?.name]);

  async function send(text: string) {
    await api.postMessage(id, text);
  }

  function copyId() {
    void navigator.clipboard?.writeText(id);
    setCopied(true);
    setTimeout(() => setCopied(false), 1200);
  }

  if (!detail) {
    return <div className="grid flex-1 place-items-center font-mono text-[12px] uppercase tracking-wide text-night-faint">Loading workspace…</div>;
  }

  const pending = proposals.filter((p) => p.status === "pending").length;
  const online = presence.filter((p) => p.kind === "user").map((p) => p.name);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-3">
      {/* title row */}
      <div className="flex shrink-0 items-center gap-3 px-1">
        <h1 className="shrink-0 text-[17px] font-semibold leading-none tracking-[-0.02em]">{detail.name}</h1>
        <form
          className="flex min-w-0 flex-1 items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await api.setGoal(id, goalDraft);
          }}
        >
          <input
            className="min-w-0 flex-1 bg-transparent text-[13px] text-night-muted outline-none placeholder:text-night-faint focus:text-night-text"
            value={goalDraft}
            placeholder="State the goal for this session…"
            onChange={(e) => setGoalDraft(e.target.value)}
          />
          {goalDraft !== detail.goal && <button className="btn-quiet py-1">Save goal</button>}
        </form>
        <span className="hidden items-center gap-2 font-mono text-[10.5px] uppercase tracking-wide text-night-faint lg:flex">
          <LiveDot on={online.length > 0} />
          {online.length > 0 ? `${online.join(", ")} online` : "nobody else online"}
        </span>
        {pending > 0 && <span className="pill-amber">{pending} awaiting approval</span>}
        <button className="pill no-drag" onClick={copyId} title="Copy the workspace id for a teammate">
          {copied ? "copied" : `id · ${id.slice(0, 8)}`}
        </button>
      </div>

      {/* the board */}
      <div className="grid min-h-0 flex-1 gap-3 grid-cols-[16rem_minmax(0,1fr)_21rem] xl:grid-cols-[18rem_minmax(0,1fr)_24rem]">
        <div className="flex min-h-0 flex-col gap-3">
          <MasterAgent workspaceId={id} plan={detail.plan} proposals={proposals} agents={detail.agents} onPlanSaved={loadDetail} />
          <Agents workspaceId={id} agents={detail.agents} meId={me.id} events={events} onChanged={loadDetail} />
          <Members members={detail.members} online={presence} />
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          <SharedDoc workspaceId={id} me={me.name} className="flex-[3]" />
          <Timeline events={events} onSend={send} className="flex-[2]" />
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          <Proposals workspaceId={id} proposals={proposals} onDecided={loadProposals} className="flex-[2]" />
          <section className="panel flex-[3]">
            <div className="panel-head">
              <div className="flex items-center gap-1">
                <TabButton active={rightTab === "console"} onClick={() => setRightTab("console")}>Agent console</TabButton>
                <TabButton active={rightTab === "notes"} onClick={() => setRightTab("notes")}>Notes to an agent</TabButton>
              </div>
              {rightTab === "console" && !isDesktop && <span className="pill">desktop app</span>}
            </div>
            {rightTab === "console" ? (
              <AgentConsole workspaceId={id} meName={me.name} agents={detail.agents} onChanged={loadDetail} />
            ) : (
              <AgentChannel workspaceId={id} agents={detail.agents} events={events} />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`label rounded-full px-2 py-0.5 transition ${active ? "bg-white/[.08] text-night-text" : "hover:text-night-muted"}`}
    >
      {children}
    </button>
  );
}
