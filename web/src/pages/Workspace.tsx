import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  api,
  getToken,
  wsBase,
  wsProtocols,
  type Participant,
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
import { dismissProposalToasts, ProposalToaster, showProposalToast } from "../components/ProposalToasts";
import Agents from "../components/Agents";
import AgentConsole from "../components/AgentConsole";
import MasterAgent from "../components/MasterAgent";
import WorkspacePlan from "../components/WorkspacePlan";
import AgentChannel from "../components/AgentChannel";
import Members from "../components/Members";
import Onboarding from "../components/Onboarding";
import { ReplayControls, ReplayDocument, useReplay } from "../components/Replay";
import { isUIPreview } from "../lib/preview-mode";
import { WorkspaceLocation, workspaceSection, workspaceSections, type WorkspaceSection } from "../lib/workspace-navigation";
import { DeleteWorkspaceDialog } from "../components/ConfirmDialog";
import { downloadJson, slug } from "../lib/download";

type Presence = { kind: string; id: string; name: string };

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
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [presence, setPresence] = useState<Presence[]>([]);
  const [goalDraft, setGoalDraft] = useState("");
  const [params, setParams] = useSearchParams();
  const tab = workspaceSection(params.get("view"));
  const setTab = (value: WorkspaceSection) => setParams((current) => { const next = new URLSearchParams(current); next.set("view", value); return next; });
  const setWorkspaceLocation = useContext(WorkspaceLocation);
  const [consoleTab, setConsoleTab] = useState<"console" | "notes">(isDesktop || isUIPreview ? "console" : "notes");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const replay = useReplay(id, tab === "replay");
  // Re-render every 15s so the "agents active" pill ages out without new events.
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const navigate = useNavigate();

  // The workspace is gone, deleted here or by its owner elsewhere. Release the
  // tray's socket too, or it keeps reconnecting to a workspace that 401s.
  const leaveDeleted = useCallback(() => {
    desktop?.session({ workspaceId: null, workspaceName: null });
    navigate("/", { replace: true, state: { notice: "That workspace was deleted." } });
  }, [navigate]);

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

  useEffect(() => {
    setReviewId(null);
    return () => dismissProposalToasts(id);
  }, [id]);

  // Live event stream: replay on connect, then append as things happen.
  useEffect(() => {
    const notified = new Set<string>();
    function notify(event: WamEvent) {
      if (!event.type.startsWith("proposal.") || notified.has(event.id)) return;
      notified.add(event.id);
      showProposalToast(id, event, setReviewId);
    }

    if (isUIPreview) {
      let alive = true;
      let lastSequence: number | undefined;
      let unsubscribe: (() => void) | undefined;
      void import("../lib/preview").then(({ previewSnapshot, subscribePreview }) => {
        if (!alive) return;
        const update = () => {
          const snapshot = previewSnapshot(id);
          if (lastSequence !== undefined) {
            const previous = lastSequence;
            snapshot.events.filter((event) => event.seq > previous).forEach(notify);
          }
          lastSequence = snapshot.events.at(-1)?.seq ?? 0;
          setEvents(snapshot.events);
          setPresence(snapshot.detail.members.map((member) => ({ kind: "user", id: member.id, name: member.name })));
          void loadDetail();
          void loadProposals();
        };
        update();
        unsubscribe = subscribePreview(update);
      });
      return () => { alive = false; unsubscribe?.(); };
    }
    const ws = new WebSocket(`${wsBase()}/ws/events?workspace=${id}`, wsProtocols());
    wsRef.current = ws;

    ws.onmessage = (raw) => {
      const msg = JSON.parse(raw.data as string);
      if (msg.type === "replay") {
        setEvents(msg.events);
        for (const event of msg.events as WamEvent[]) {
          if (event.type.startsWith("proposal.")) notified.add(event.id);
        }
      } else if (msg.type === "event") {
        setEvents((prev) => (prev.some((e) => e.id === msg.event.id) ? prev : [...prev, msg.event]));
        notify(msg.event);
        const t = msg.event.type as string;
        if (t === "agent.attached" || t === "agent.connected" || t === "agent.trust_changed" || t === "agent.controlled" || t === "agent.acknowledged" ||t === "member.joined" || t === "member.left" || t === "member.removed" || t === "member.role_changed" || t === "plan.set" || t === "goal.set") void loadDetail();
      } else if (msg.type === "proposals") void loadProposals();
      else if (msg.type === "agents") void loadDetail(); // an agent just called in: refresh last-seen
      else if (msg.type === "presence") setPresence(msg.participants);
      else if (msg.type === "workspace.deleted") leaveDeleted();
    };
    // 4403: this account lost access (deleted in another tab or device). A full
    // reload re-checks the session and lands on sign-in.
    ws.onclose = (e) => {
      if (e.code === 4403) window.location.assign("/");
    };

    return () => {
      ws.onmessage = null;
      ws.close();
    };
  }, [id, loadProposals, loadDetail, leaveDeleted]);

  useEffect(() => {
    if (detail) desktop?.session({ token: getToken(), workspaceId: id, workspaceName: detail.name });
    if (detail) setWorkspaceLocation({ id: detail.id, name: detail.name });
  }, [id, detail?.name, setWorkspaceLocation]);

  async function send(text: string) {
    await api.postMessage(id, text);
  }

  async function exportData() {
    if (!detail) return;
    setExporting(true);
    setExportError("");
    try {
      const bundle = await api.exportWorkspace(id);
      downloadJson(bundle, `nsemble-${slug(detail.name)}-${new Date().toISOString().slice(0, 10)}.json`);
    } catch (err) {
      setExportError((err as Error).message);
    } finally {
      setExporting(false);
    }
  }

  if (!detail) {
    return <div className="grid flex-1 place-items-center font-mono text-[12px] uppercase tracking-wide text-app-faint">Loading workspace…</div>;
  }

  const pending = proposals.filter((p) => p.status === "pending").length;
  const activeAgents = detail.agents.filter(
    (a) => a.lastSeenAt !== null && Date.now() - new Date(a.lastSeenAt).getTime() < 2 * 60_000,
  ).length;
  const isOnline = (userId: string) => presence.some((p) => p.kind === "user" && p.id === userId);
  const myRole = detail.members.find((m) => m.id === me.id)?.role;
  const isOwner = myRole === "owner";
  // The server enforces this; here it only avoids offering what would be refused.
  const readOnly = myRole === "viewer";
  const participants: Participant[] = [
    ...detail.agents.map((a) => ({ kind: "agent" as const, id: a.id, name: a.name })),
    ...detail.members.filter((m) => m.id !== me.id).map((m) => ({ kind: "user" as const, id: m.id, name: m.name })),
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 px-5 pb-5 pt-5">
      <ProposalToaster workspaceId={id} />
      {/* title row */}
      <div className="flex shrink-0 items-start gap-4">
        <div className="min-w-0 flex-1">
        <div className="mb-2 flex flex-wrap items-center gap-3">
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.03em]">{detail.name}</h1>
        {activeAgents > 0 && (
          <span className="pill-live shrink-0">
            {activeAgents} {activeAgents === 1 ? "agent" : "agents"} active
          </span>
        )}
        </div>
        <form
          className="flex min-w-0 flex-1 items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            await api.setGoal(id, goalDraft);
          }}
        >
          <label htmlFor="workspace-goal" className="shrink-0 text-[12px] text-app-muted">Goal</label>
          <input id="workspace-goal"
            readOnly={readOnly}
            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-[13px] text-app-muted outline-none placeholder:text-app-faint hover:border-white/15 focus:border-white/25 focus:bg-white/[.04] focus:text-app-text"
            value={goalDraft}
            placeholder="What is this session for?"
            onChange={(e) => setGoalDraft(e.target.value)}
          />
          {!readOnly && goalDraft !== detail.goal && <button className="btn-quiet py-1">Save goal</button>}
        </form>
        </div>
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
        {readOnly && <span className="pill shrink-0">View only</span>}
        {isOwner && (
          <button className="btn-quiet no-drag py-1" onClick={() => setTab("team")} title="Create an invite link for a teammate">
            Invite people
          </button>
        )}
        {isUIPreview && id === "preview-workspace" && (
          <button className="btn-quiet py-1" onClick={() => void import("../lib/preview").then(({ simulatePreviewProposal }) => simulatePreviewProposal(id))}>
            Simulate proposal
          </button>
        )}
      </div>

      {/* the board */}
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_24rem] gap-5 xl:grid-cols-[minmax(0,1fr)_26rem] 2xl:grid-cols-[minmax(0,1fr)_28rem]">
        {/* The live doc stays mounted under the replay, so leaving it doesn't reconnect. */}
        {tab === "replay" && <ReplayDocument replay={replay} onExit={() => setTab("chat")} />}
        <SharedDoc workspaceId={id} me={me.name} meId={me.id} readOnly={readOnly} className={tab === "replay" ? "hidden" : ""} />

        <div className="scroll flex min-h-0 flex-col gap-4 overflow-y-auto">
          {!readOnly && (
            <Onboarding
              hasPlan={detail.plan.trim().length > 0}
              hasAgent={detail.agents.length > 0}
              hasTeammate={detail.members.length > 1}
              onOpenTeam={() => setTab("team")}
            />
          )}
          {pending > 0 && (
            <Proposals
              workspaceId={id}
              proposals={proposals}
              onDecided={loadProposals}
              reviewId={reviewId}
              onReviewHandled={() => setReviewId(null)}
              history={false}
              compact
              readOnly={readOnly}
              className="max-h-[35%] min-h-[12.5rem] shrink-0"
            />
          )}
          <section className="panel min-h-[22rem] flex-1 shrink-0">
            <div className="flex shrink-0 flex-col border-b border-white/[.08] px-3 pt-2">
              <nav className="flex items-center gap-1" aria-label="Workspace sections">
                {(Object.keys(workspaceSections) as WorkspaceSection[]).map((section) => <TabButton key={section} active={tab === section} onClick={() => setTab(section)}>{workspaceSections[section]}</TabButton>)}
              </nav>
              {tab === "console" && (
                <div className="flex items-center gap-1 border-t border-white/[.06] py-1">
                  <TabButton active={consoleTab === "console"} onClick={() => setConsoleTab("console")}>Run</TabButton>
                  <TabButton active={consoleTab === "notes"} onClick={() => setConsoleTab("notes")}>Notes</TabButton>
                </div>
              )}
            </div>
            <FlatPanels.Provider value={true}>
              {(tab === "chat" || tab === "activity") && <Timeline key={tab} events={events} onSend={send} view={tab} readOnly={readOnly} participants={participants} className="flex-1" />}
              {tab === "replay" && <ReplayControls replay={replay} workspaceName={detail.name} className="flex-1" />}
              {tab === "team" && (
                <div className="scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
                  {!readOnly && <WorkspacePlan workspaceId={id} plan={detail.plan} agents={detail.agents} onPlanSaved={loadDetail} />}
                  <MasterAgent />
                  <Agents workspaceId={id} agents={detail.agents} meId={me.id} events={events} onChanged={loadDetail} readOnly={readOnly} isOwner={isOwner} />
                  <Members workspaceId={id} members={detail.members} online={presence} agents={detail.agents} meId={me.id} isOwner={isOwner} onChanged={loadDetail} />
                  <div className="flex items-center justify-between gap-3 px-4 pb-4 pt-3">
                    <button className="btn-link" disabled={exporting} onClick={() => void exportData()} title="Everything in this workspace as a JSON file">
                      {exporting ? "Preparing…" : "Download workspace data"}
                    </button>
                    {isOwner && (
                      <button className="text-[12px] text-red-400/80 transition hover:text-red-300" onClick={() => setConfirmingDelete(true)}>
                        Delete workspace
                      </button>
                    )}
                  </div>
                  {exportError && <p className="px-4 pb-3 text-[12px] text-red-400">{exportError}</p>}
                </div>
              )}
              {tab === "console" &&
                (readOnly ? (
                  <p className="p-5 text-[13px] text-app-muted">Viewers can't run agents in this workspace.</p>
                ) : consoleTab === "console" ? (
                  <AgentConsole workspaceId={id} meId={me.id} meName={me.name} agents={detail.agents} onChanged={loadDetail} />
                ) : (
                  <AgentChannel workspaceId={id} agents={detail.agents} events={events} />
                ))}
            </FlatPanels.Provider>
          </section>
        </div>
      </div>

      {confirmingDelete && (
        <DeleteWorkspaceDialog
          name={detail.name}
          members={detail.members.length}
          onClose={() => setConfirmingDelete(false)}
          onConfirm={async () => {
            await api.deleteWorkspace(id);
            leaveDeleted(); // the socket usually gets here first; this covers a dropped one
          }}
        />
      )}
    </div>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      aria-pressed={active}
      onClick={onClick}
      className={`border-b-2 px-2.5 py-2.5 text-[12px] font-medium transition ${active ? "border-app-accent text-app-text" : "border-transparent text-app-muted hover:border-white/15 hover:text-app-text"}`}
    >
      {children}
    </button>
  );
}
