import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  api,
  getToken,
  wsBase,
  type ChangeSummary,
  type LiveEdit,
  type LiveRun,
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
import ChangesView from "../components/ChangesView";
import LiveEdits from "../components/LiveEdits";
import CodeSharing from "../components/CodeSharing";
import { huesFor, tintFor } from "../lib/colors";
import Timeline from "../components/Timeline";
import Proposals from "../components/Proposals";
import Agents from "../components/Agents";
import AgentConsole from "../components/AgentConsole";
import MasterAgent from "../components/MasterAgent";
import WorkspacePlan from "../components/WorkspacePlan";
import AgentChannel from "../components/AgentChannel";
import Members from "../components/Members";
import Onboarding, { type OnboardingStep } from "../components/Onboarding";
import { ReplayControls, ReplayDocument, useReplay } from "../components/Replay";
import { isUIPreview } from "../lib/preview-mode";
import { WorkspaceLocation, workspaceSection, workspaceSections, type WorkspaceSection } from "../lib/workspace-navigation";
import { DeleteWorkspaceDialog } from "../components/ConfirmDialog";
import { downloadJson, slug } from "../lib/download";
import Splitter, { offsetWithin, SizedPane, useElementSize, useStoredSize } from "../components/Splitter";
import { clampSize } from "../lib/resize";

type Presence = { kind: string; id: string; name: string };

/**
 * Limits for the draggable panes, in pixels. The doc always keeps room to
 * read; the side column, enough for its tabs; the review card, a couple of
 * proposals; the tabbed panel under it, enough to use.
 */
const DOC_MIN = 360;
const SIDE_MIN = 288;
const REVIEW_MIN = 120;
const CARD_MIN = 80;
const SECTION_MIN = 64;
const TABS_MIN = 240;
/** TABS_MIN as a class, so the panel holds it however the cards above are sized. */
const TABS_MIN_CLASS = "min-h-[15rem]";
const SPLITTER_X = 20; // the gap a vertical Splitter fills (w-5)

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
  // Shared code sessions (summaries only); null until first loaded.
  const [changes, setChanges] = useState<ChangeSummary[] | null>(null);
  const [liveFeedback, setLiveFeedback] = useState<{ workspaceId: string; edits: LiveEdit[]; runs?: LiveRun[] } | null>(null);
  const [goalDraft, setGoalDraft] = useState("");
  const [params, setParams] = useSearchParams();
  const tab = workspaceSection(params.get("view"));
  const setTab = (value: WorkspaceSection) => setParams((current) => { const next = new URLSearchParams(current); next.set("view", value); return next; });
  // The open code session, in the URL so it survives a reload and can be linked.
  const openChange = params.get("change");
  const setOpenChange = (snapshotId: string | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (snapshotId) next.set("change", snapshotId);
      else next.delete("change");
      return next;
    });
  const setWorkspaceLocation = useContext(WorkspaceLocation);
  const [consoleTab, setConsoleTab] = useState<"console" | "notes">(isDesktop || isUIPreview ? "console" : "notes");
  // A request to go straight to a form in Team & plan (add an agent, invite, the plan). `at` makes each click a new request.
  const [teamFocus, setTeamFocus] = useState<{ step: OnboardingStep; at: number } | null>(null);
  const openTeam = (step: OnboardingStep) => {
    setTab("team");
    setTeamFocus({ step, at: Date.now() });
  };
  const requested = (step: OnboardingStep) => (teamFocus?.step === step ? teamFocus.at : undefined);
  // A request is for this visit to the tab: coming back later shouldn't open the form again.
  useEffect(() => {
    if (tab !== "team") setTeamFocus(null);
  }, [tab]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const replay = useReplay(id, tab === "replay");
  // The panes' sizes, which the person can drag (see the Splitters below).
  const [boardEl, setBoardEl] = useState<HTMLDivElement | null>(null);
  const [sideEl, setSideEl] = useState<HTMLDivElement | null>(null);
  const board = useElementSize(boardEl);
  const side = useElementSize(sideEl);
  const [sideWidth, setSideWidth] = useStoredSize("wam.layout.side-width");
  const [teamEl, setTeamEl] = useState<HTMLDivElement | null>(null);
  const team = useElementSize(teamEl);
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

  // Never fatal: a server without code sharing just shows none.
  const loadChanges = useCallback(async () => {
    try {
      setChanges((await api.changes(id)).changes);
    } catch {
      setChanges((current) => current ?? []);
    }
  }, [id]);

  useEffect(() => {
    void loadDetail();
    void loadProposals();
    void loadChanges();
  }, [loadDetail, loadProposals, loadChanges]);

  // Live event stream: replay on connect, then append as things happen.
  useEffect(() => {
    if (isUIPreview) {
      let alive = true;
      let unsubscribe: (() => void) | undefined;
      void import("../lib/preview").then(({ previewSnapshot, subscribePreview }) => {
        if (!alive) return;
        const update = () => {
          const snapshot = previewSnapshot(id);
          setEvents(snapshot.events);
          setLiveFeedback({ workspaceId: id, edits: [], runs: snapshot.runs });
          setPresence(snapshot.detail.members.map((member) => ({ kind: "user", id: member.id, name: member.name })));
          void loadDetail();
          void loadProposals();
          void loadChanges();
        };
        update();
        unsubscribe = subscribePreview(update);
      });
      return () => { alive = false; unsubscribe?.(); };
    }
    let disposed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let attempts = 0;
    let reconnecting = false;

    function onMessage(raw: MessageEvent) {
      const msg = JSON.parse(raw.data as string);
      if (msg.type === "replay") setEvents(msg.events);
      else if (msg.type === "event") {
        setEvents((prev) => (prev.some((e) => e.id === msg.event.id) ? prev : [...prev, msg.event]));
        const t = msg.event.type as string;
        if (t === "agent.attached" || t === "agent.connected" || t === "agent.trust_changed" || t === "agent.controlled" || t === "agent.acknowledged" || t === "member.joined" || t === "member.left" || t === "member.removed" || t === "member.role_changed" || t === "plan.set" || t === "goal.set" || t === "repo.linked") void loadDetail();
        if (t === "code.changed") void loadChanges();
      } else if (msg.type === "proposals") void loadProposals();
      else if (msg.type === "changes") void loadChanges(); // a session updated in place, or was removed
      else if (msg.type === "agents") void loadDetail(); // an agent just called in: refresh last-seen
      else if (msg.type === "members") void loadDetail(); // someone picked a new color for their code
      else if (msg.type === "presence") setPresence(msg.participants);
      else if (msg.type === "live.edits") setLiveFeedback({ workspaceId: id, edits: msg.edits, runs: msg.runs });
      else if (msg.type === "workspace.deleted") leaveDeleted();
    }

    function connect() {
      const ws = new WebSocket(`${wsBase()}/ws/events?workspace=${id}`, wsProtocols());
      wsRef.current = ws;
      ws.onmessage = (raw) => { if (!disposed && wsRef.current === ws) onMessage(raw); };
      ws.onopen = () => {
        attempts = 0;
        if (reconnecting) void Promise.allSettled([loadDetail(), loadProposals(), loadChanges()]);
      };
      ws.onclose = (event) => {
        if (disposed || wsRef.current !== ws) return;
        // These close codes mean access is gone, so there is nothing to retry.
        if (event.code === 4403) {
          window.location.assign("/");
          return;
        }
        if (event.code === 4404) {
          leaveDeleted();
          return;
        }
        setLiveFeedback((current) => current?.workspaceId === id ? {
          ...current,
          edits: [],
          runs: current.runs?.map((run) => run.status === "working" ? { ...run, status: "stale" } : run),
        } : current);
        reconnecting = true;
        retry = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15_000));
      };
    }

    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [id, loadProposals, loadDetail, loadChanges, leaveDeleted]);

  useEffect(() => {
    if (detail) desktop?.session({ token: getToken(), workspaceId: id, workspaceName: detail.name });
    if (detail) setWorkspaceLocation({ id: detail.id, name: detail.name });
  }, [id, detail?.name, setWorkspaceLocation]);

  async function send(text: string) {
    await api.postMessage(id, text);
  }

  async function stopAgent(agentId: string) {
    await api.controlAgent(id, agentId, "cancel");
    void loadDetail();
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
  // Until a container is measured its limit is open; afterwards each pane leaves the others their minimum.
  const sideBounds = { min: SIDE_MIN, max: board.width ? board.width - DOC_MIN - SPLITTER_X : Infinity };
  // A card above the tabs grows until the tabbed panel under it is at its
  // minimum, counting whatever sits above the card in the column.
  // A Team & plan section can be anything from a couple of lines to the whole tab (which scrolls).
  const sectionBounds = { min: SECTION_MIN, max: team.height || Infinity };
  const cardBounds = (min: number) => (card: HTMLElement | null) => ({
    min,
    max: side.height ? side.height - offsetWithin(sideEl, card) - 16 - TABS_MIN : Infinity,
  });
  const activeAgents = detail.agents.filter(
    (a) => a.lastSeenAt !== null && Date.now() - new Date(a.lastSeenAt).getTime() < 2 * 60_000,
  ).length;
  const isOnline = (userId: string) => presence.some((p) => p.kind === "user" && p.id === userId);
  const myRole = detail.members.find((m) => m.id === me.id)?.role;
  const isOwner = myRole === "owner";
  // The server enforces this; here it only avoids offering what would be refused.
  const readOnly = myRole === "viewer";
  const hasPlan = detail.plan.trim().length > 0;
  const hasAgent = detail.agents.length > 0;
  const hasTeammate = detail.members.length > 1;
  // Onboarding hides itself once everything is done; its divider goes with it.
  const showOnboarding = !readOnly && !(hasPlan && hasAgent && hasTeammate);
  const participants: Participant[] = [
    ...detail.agents.map((a) => ({ kind: "agent" as const, id: a.id, name: a.name })),
    ...detail.members.filter((m) => m.id !== me.id).map((m) => ({ kind: "user" as const, id: m.id, name: m.name })),
  ];
  const feedback = liveFeedback?.workspaceId === id ? liveFeedback : null;
  const bannerEdits = feedback?.edits.filter((edit) => tab === "activity" || !feedback.runs?.some((run) => run.id === edit.runId)) ?? [];
  const hues = huesFor(detail.members);
  const tintOf = (c: ChangeSummary) => tintFor(hues, c);
  const changesById = new Map((changes ?? []).map((c) => [c.id, c]));
  const myAgentIds = detail.agents.filter((a) => a.ownerId === me.id).map((a) => a.id);
  const openSession = openChange ? changesById.get(openChange) : undefined;
  const code = { byId: changesById, tintOf, openId: openChange, open: setOpenChange };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 px-5 pb-5 pt-5">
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
        {/* The two ways a workspace grows, side by side: people (only the owner invites) and agents (anyone who can edit adds their own). */}
        {isOwner && (
          <button className="btn-quiet no-drag py-1" onClick={() => openTeam("invite")} title="Create an invite link for a teammate">
            Invite people
          </button>
        )}
        {!readOnly && (
          <button className="btn-quiet no-drag py-1" onClick={() => openTeam("agent")} title="Connect Claude Code, Codex, OpenCode or another assistant to this workspace">
            <span aria-hidden="true">+</span> Add agent
          </button>
        )}
      </div>

      {/* the board: the document pane, a divider to drag, and the side column */}
      <div ref={setBoardEl} className="flex min-h-0 flex-1">
        <div className="grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)]">
        {/* The live doc stays mounted under the replay and the code changes, so leaving them doesn't reconnect. */}
        {tab === "replay" && <ReplayDocument replay={replay} onExit={() => setTab("chat")} />}
        <SharedDoc workspaceId={id} me={me.name} meId={me.id} readOnly={readOnly} className={tab === "replay" || openChange ? "hidden" : ""} />
        {openChange && tab !== "replay" && (
          <ChangesView
            workspaceId={id}
            snapshotId={openChange}
            updatedAt={openSession?.updatedAt}
            gone={changes !== null && !openSession}
            hues={hues}
            meId={me.id}
            myAgentIds={myAgentIds}
            repoUrl={detail.repoUrl ?? ""}
            baseBranch={detail.baseBranch || "main"}
            onBack={() => setOpenChange(null)}
            onSeen={() => void loadChanges()}
          />
        )}
        </div>

        <Splitter
          axis="x"
          label="Resize the side panel"
          size={sideWidth}
          measure={() => sideEl?.getBoundingClientRect().width ?? 0}
          bounds={sideBounds}
          grow={-1}
          onResize={setSideWidth}
          onReset={() => setSideWidth(null)}
        />

        <div
          ref={setSideEl}
          style={sideWidth === null ? undefined : { width: clampSize(sideWidth, sideBounds) }}
          className={`scroll flex min-h-0 shrink-0 flex-col gap-4 overflow-y-auto ${sideWidth === null ? "w-[24rem] xl:w-[26rem] 2xl:w-[28rem]" : ""}`}
        >
          {/* Each card above the tabs can be dragged taller or shorter; -my-4 cancels the column's gap either side of a divider, so it sits in one gap. */}
          {showOnboarding && (
            <SizedPane storageKey="wam.layout.get-started-height" label="Resize the getting-started card" bounds={cardBounds(CARD_MIN)} splitterClassName="-my-4">
              <Onboarding hasPlan={hasPlan} hasAgent={hasAgent} hasTeammate={hasTeammate} onStep={openTeam} />
            </SizedPane>
          )}
          {pending > 0 && (
            <SizedPane storageKey="wam.layout.review-height" label="Resize the review card" bounds={cardBounds(REVIEW_MIN)} splitterClassName="-my-4">
              <Proposals workspaceId={id} proposals={proposals} onDecided={loadProposals} history={false} compact readOnly={readOnly} className="max-h-[35%] min-h-[12.5rem] shrink-0" />
            </SizedPane>
          )}
          <section className={`panel flex-1 shrink-0 ${TABS_MIN_CLASS}`}>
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
            {(tab === "chat" || tab === "activity") && <LiveEdits edits={bannerEdits} />}
            <FlatPanels.Provider value={true}>
              {(tab === "chat" || tab === "activity") && <Timeline key={tab} events={events} onSend={send} view={tab} readOnly={readOnly} participants={participants} className="flex-1" code={code} runs={tab === "chat" ? feedback?.runs : undefined} agents={detail.agents} onStopAgent={stopAgent} />}
              {tab === "replay" && <ReplayControls replay={replay} workspaceName={detail.name} className="flex-1" />}
              {tab === "team" && (
                <div ref={setTeamEl} className="scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
                  {/* Each section can be dragged taller or shorter by the rule under it; the tab scrolls. */}
                  <SizedPane storageKey="wam.layout.agents-height" label="Resize the agents list" bounds={sectionBounds} thin>
                    <Agents key={id} workspaceId={id} agents={detail.agents} meId={me.id} events={events} onChanged={loadDetail} readOnly={readOnly} isOwner={isOwner} openRequest={requested("agent")} />
                  </SizedPane>
                  {!readOnly && (
                    <SizedPane storageKey="wam.layout.plan-height" label="Resize the plan" bounds={sectionBounds} thin>
                      <WorkspacePlan workspaceId={id} plan={detail.plan} agents={detail.agents} onPlanSaved={loadDetail} editRequest={requested("plan")} />
                    </SizedPane>
                  )}
                  <MasterAgent workspaceId={id} readOnly={readOnly} refreshKey={detail.agents} />
                  <SizedPane storageKey="wam.layout.people-height" label="Resize the people list" bounds={sectionBounds} thin>
                    <Members workspaceId={id} members={detail.members} online={presence} agents={detail.agents} meId={me.id} isOwner={isOwner} onChanged={loadDetail} inviteRequest={requested("invite")} />
                  </SizedPane>
                  <SizedPane storageKey="wam.layout.code-height" label="Resize the code section" bounds={sectionBounds} thin>
                    <CodeSharing
                      workspaceId={id}
                      repoUrl={detail.repoUrl ?? ""}
                      baseBranch={detail.baseBranch || "main"}
                      isOwner={isOwner}
                      canShare={!readOnly}
                      ownerName={detail.members.find((m) => m.role === "owner")?.name ?? "The owner"}
                      myEmail={me.email}
                      changes={changes ?? []}
                      tintOf={tintOf}
                      onOpen={setOpenChange}
                      onLinked={loadDetail}
                      members={detail.members}
                      meId={me.id}
                      hues={hues}
                    />
                  </SizedPane>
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
