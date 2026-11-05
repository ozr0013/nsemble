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
import { FlatPanels } from "../components/Panel";
import SharedDoc from "../components/SharedDoc";
import Timeline from "../components/Timeline";
import Proposals from "../components/Proposals";
import Agents from "../components/Agents";
import AgentConsole from "../components/AgentConsole";
import MasterAgent from "../components/MasterAgent";
import AgentChannel from "../components/AgentChannel";
import Members from "../components/Members";
import Onboarding from "../components/Onboarding";

type Presence = { kind: string; id: string; name: string };

type SideTab = "activity" | "team" | "console";

/**
 * One workspace on one screen, kept to two things: the shared document, and
 * a side column. The column shows the review card only while something waits
 * for a human, above one tabbed panel: activity, the team and plan, and the
 * agent console. Nothing on the page scrolls; every panel scrolls inside
 * itself.
 */
export default function Workspace({ me }: { me: User }) {
  const { id = "" } = useParams();
  const [detail, setDetail] = useState<WorkspaceDetail | null>(null);
  const [events, setEvents] = useState<WamEvent[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [goalDraft, setGoalDraft] = useState("");
  const [tab, setTab] = useState<SideTab>("activity");
  const [consoleTab, setConsoleTab] = useState<"console" | "notes">(isDesktop ? "console" : "notes");
  const [copied, setCopied] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  // Re-render every 15s so the "agents active" pill ages out without new events.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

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

  // Clipboard access can be refused (an unfocused window, a locked-down
  // browser); then show the id itself so it can be copied by hand.
  async function copyId() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(id);
      ok = true;
    } catch { /* refused */ }
    setCopied(ok ? "Copied" : id);
    setTimeout(() => setCopied(null), ok ? 1200 : 8000);
  }

  if (!detail) {
    return <div className="grid flex-1 place-items-center font-mono text-[12px] uppercase tracking-wide text-app-faint">Loading workspace…</div>;
  }

  const pending = proposals.filter((p) => p.status === "pending").length;
  const activeAgents = detail.agents.filter(
    (a) => a.lastSeenAt !== null && Date.now() - new Date(a.lastSeenAt).getTime() < 2 * 60_000,
  ).length;
  const isOnline = (userId: string) => presence.some((p) => p.kind === "user" && p.id === userId);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 px-4 pb-4 pt-1">
      {/* title row */}
      <div className="flex shrink-0 items-center gap-4 px-2">
        <h1 className="shrink-0 text-[26px] font-semibold leading-none tracking-[-0.03em]">{detail.name}</h1>
        {activeAgents > 0 && (
          <span className="pill-live shrink-0">
            {activeAgents} {activeAgents === 1 ? "agent" : "agents"} active
          </span>
        )}
        <form
          className="flex min-w-0 flex-1 items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await api.setGoal(id, goalDraft);
          }}
        >
          <input
            className="min-w-0 flex-1 bg-transparent text-[14px] text-app-muted outline-none placeholder:text-app-faint focus:text-app-text"
            value={goalDraft}
            placeholder="What is this session for?"
            onChange={(e) => setGoalDraft(e.target.value)}
          />
          {goalDraft !== detail.goal && <button className="btn-quiet py-1">Save goal</button>}
        </form>
        <button className="no-drag flex shrink-0 items-center gap-2" onClick={() => setTab("team")} title="People and agents in this workspace">
          <span className="flex -space-x-1.5">
            {detail.members.slice(0, 4).map((m) => (
              <span
                key={m.id}
                className={`grid h-6 w-6 place-items-center rounded-full bg-app-raised text-[10.5px] font-medium ring-2 ${isOnline(m.id) ? "ring-app-accent/70" : "ring-app-bg"}`}
              >
                {m.name.slice(0, 1).toUpperCase()}
              </span>
            ))}
          </span>
          <span className="text-[12px] text-app-muted">
            {detail.agents.length} agent{detail.agents.length === 1 ? "" : "s"}
          </span>
        </button>
        <button className="btn-quiet no-drag select-all py-1" onClick={() => void copyId()} title="Copy the workspace id for a teammate">
          {copied ?? "Invite"}
        </button>
      </div>

      {/* the board */}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_22rem] gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
        <SharedDoc workspaceId={id} me={me.name} />

        <div className="flex min-h-0 flex-col gap-4">
          <Onboarding
            hasPlan={detail.plan.trim().length > 0}
            hasAgent={detail.agents.length > 0}
            hasTeammate={detail.members.length > 1}
            onOpenTeam={() => setTab("team")}
          />
          {pending > 0 && (
            <Proposals workspaceId={id} proposals={proposals} onDecided={loadProposals} history={false} className="max-h-[55%] shrink-0" />
          )}
          <section className="panel flex-1">
            <div className="panel-head">
              <div className="flex items-center gap-1">
                <TabButton active={tab === "activity"} onClick={() => setTab("activity")}>Activity</TabButton>
                <TabButton active={tab === "team"} onClick={() => setTab("team")}>Team &amp; plan</TabButton>
                <TabButton active={tab === "console"} onClick={() => setTab("console")}>Console</TabButton>
              </div>
              {tab === "console" && (
                <div className="flex items-center gap-1">
                  <TabButton active={consoleTab === "console"} onClick={() => setConsoleTab("console")}>Run</TabButton>
                  <TabButton active={consoleTab === "notes"} onClick={() => setConsoleTab("notes")}>Notes</TabButton>
                </div>
              )}
            </div>
            <FlatPanels.Provider value={true}>
              {tab === "activity" && <Timeline events={events} onSend={send} className="flex-1" />}
              {tab === "team" && (
                <div className="scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
                  <MasterAgent workspaceId={id} plan={detail.plan} agents={detail.agents} onPlanSaved={loadDetail} />
                  <Agents workspaceId={id} agents={detail.agents} meId={me.id} events={events} onChanged={loadDetail} />
                  <Members members={detail.members} online={presence} agents={detail.agents} />
                </div>
              )}
              {tab === "console" &&
                (consoleTab === "console" ? (
                  <AgentConsole workspaceId={id} meId={me.id} meName={me.name} agents={detail.agents} onChanged={loadDetail} />
                ) : (
                  <AgentChannel workspaceId={id} agents={detail.agents} events={events} />
                ))}
            </FlatPanels.Provider>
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
      className={`label rounded-full px-2 py-0.5 transition ${active ? "bg-white/[.08] text-app-text" : "hover:text-app-muted"}`}
    >
      {children}
    </button>
  );
}
