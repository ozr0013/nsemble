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
import { DockTabs, DropStrip, EmptyDock, PanelGrip, useDockLayout, useStoredFlag, type DockActions, type Drag } from "../components/Dock";
import { docking, type Dock } from "../lib/dock";
import { clampSize } from "../lib/resize";

type Presence = { kind: string; id: string; name: string };

/**
 * Every panel on the screen, each of which the person can move to any dock:
 * the document, the sections (whose names `?view=` uses), and two cards.
 */
type PanelId = WorkspaceSection | "doc" | "start" | "review";
const SECTIONS = Object.keys(workspaceSections) as WorkspaceSection[];
const PANEL_LABELS: Record<PanelId, string> = { doc: "Document", ...workspaceSections, start: "Get started", review: "Review" };
const isSection = (panel: PanelId): panel is WorkspaceSection => Object.hasOwn(workspaceSections, panel);
/**
 * Where each starts: the document in the middle, the rest on the right, as the
 * screen was before panels moved. The cards are pinned: they stack above their
 * dock's tabs whenever they have something to show.
 */
const PANELS = docking<PanelId>(
  { left: [], center: ["doc"], right: ["start", "review", ...SECTIONS], bottom: [] },
  ["start", "review"],
);
type Card = "start" | "review";

/**
 * Limits for the draggable panes, in pixels. The doc always keeps room to
 * read; a side column, enough for its tabs; the review card, a couple of
 * proposals; the tabbed panel under it, enough to use.
 */
const DOC_MIN = 360;
const DOC_MIN_HEIGHT = 200;
const SIDE_MIN = 288;
const BOTTOM_MIN = 140;
const REVIEW_MIN = 120;
const CARD_MIN = 80;
const SECTION_MIN = 64;
const TABS_MIN = 240;
/** TABS_MIN as a class, so the panel holds it however the cards above are sized. */
const TABS_MIN_CLASS = "min-h-[15rem]";
const SPLITTER_X = 8; // the gap a vertical Splitter fills (w-2)
const SPLITTER_Y = 8; // the gap a horizontal one fills (h-2)
/** The gap between panels stacked in a dock (gap-2), which a card's divider fills. */
const STACK_GAP = 8;

/**
 * One workspace on one screen: the shared document in the middle, and the
 * views around it (chat, activity, replay, the team and plan, the agent
 * console) as tabs in up to three docks, left, right and below, which the
 * person arranges as in VS Code. By default they are all on the right. The
 * review card shows above a side dock's tabs only while something waits for a
 * human. Nothing on the page scrolls; every panel scrolls inside itself.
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

  // Which dock each panel is in and which tab each dock shows. Replay is a mode
  // (it takes over the document), so a reload doesn't bring it back unless the
  // link asks for it.
  const [layout, setLayout] = useDockLayout("wam.layout.docks", PANELS, (l) => (tab === "replay" ? l : PANELS.hide(l, "replay", "chat")));
  const [dragging, setDragging] = useState<Drag<PanelId> | null>(null);
  const showing = (panel: PanelId) => PANELS.isShowing(layout, panel);
  // Get started, closed here by the person (it's only a checklist). Reset layout brings it back.
  const [startClosed, setStartClosed] = useStoredFlag(`wam.layout.start-closed.${id}`);
  /**
   * Replay plays the log back in the document. Sharing the document's dock,
   * its tab shows the replayed document itself; in another dock, it brings the
   * document to the front over there.
   */
  const replayWithDoc = PANELS.dockOf(layout, "replay") === PANELS.dockOf(layout, "doc");
  /** Shows a tab in its dock, and for Replay, the document too if it's in another dock. */
  const bring = (l: typeof layout, panel: PanelId) => {
    const next = PANELS.activate(l, panel);
    return panel === "replay" && PANELS.dockOf(next, "doc") !== PANELS.dockOf(next, "replay") ? PANELS.activate(next, "doc") : next;
  };
  // Shows a panel in its dock and, for a section, puts it in the URL. The layout
  // changes here, not only in the effect below, so things that watch it see both at once.
  const showView = (panel: PanelId) => {
    setLayout((l) => bring(l, panel));
    if (isSection(panel)) setTab(panel);
  };
  // The URL names a section (a link, Back, Forward): show it wherever it is.
  useEffect(() => {
    setLayout((l) => bring(l, tab));
  }, [tab, setLayout]);
  // Opening a shared code session shows it in the document's place, so the document comes to the front.
  const openCode = (snapshotId: string | null) => {
    if (snapshotId) setLayout((l) => PANELS.activate(l, "doc"));
    setOpenChange(snapshotId);
  };
  // A drag that ends anywhere ends here too, even if the tab that started it moved and unmounted.
  useEffect(() => {
    if (!dragging) return;
    const end = () => setDragging(null);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    return () => {
      window.removeEventListener("dragend", end);
      window.removeEventListener("drop", end);
    };
  }, [dragging]);
  const dockActions: DockActions<PanelId> = {
    docking: PANELS,
    layout,
    labels: PANEL_LABELS,
    dragging,
    onDragChange: setDragging,
    onShow: showView,
    onMove: (panel: PanelId, to: Dock, index?: number) => {
      setLayout((l) => PANELS.move(l, panel, to, index));
      if (isSection(panel)) setTab(panel);
    },
    onMoveDock: (from: Dock, to: Dock) => setLayout((l) => PANELS.moveDock(l, from, to)),
    onReset: () => {
      setLayout(PANELS.defaults());
      setStartClosed(false);
      setTab("chat");
    },
  };

  // A request to go straight to a form in Team & plan (add an agent, invite, the plan). `at` makes each click a new request.
  const [teamFocus, setTeamFocus] = useState<{ step: OnboardingStep; at: number } | null>(null);
  const openTeam = (step: OnboardingStep) => {
    showView("team");
    setTeamFocus({ step, at: Date.now() });
  };
  const requested = (step: OnboardingStep) => (teamFocus?.step === step ? teamFocus.at : undefined);
  // A request is for this visit to the tab: coming back later shouldn't open the form again.
  const teamShowing = showing("team");
  useEffect(() => {
    if (!teamShowing) setTeamFocus(null);
  }, [teamShowing]);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const replayOn = showing("replay");
  const replay = useReplay(id, replayOn);
  /** Leaves Replay: back to the document if they share a dock, else Chat if it does, otherwise whatever else is there. */
  const exitReplay = () => {
    const next = PANELS.hide(layout, "replay", replayWithDoc ? "doc" : "chat");
    setLayout(next);
    const shown = next.active[PANELS.dockOf(layout, "replay")];
    setTab(shown && isSection(shown) ? shown : "chat");
  };
  // The panes' sizes, which the person can drag (see the Splitters below).
  const [boardEl, setBoardEl] = useState<HTMLDivElement | null>(null);
  const [sideEl, setSideEl] = useState<HTMLDivElement | null>(null);
  const [leftEl, setLeftEl] = useState<HTMLDivElement | null>(null);
  const [centerEl, setCenterEl] = useState<HTMLDivElement | null>(null);
  const [bottomEl, setBottomEl] = useState<HTMLDivElement | null>(null);
  // The middle dock's own column, above the bottom one; cards there are sized against it.
  const [middleEl, setMiddleEl] = useState<HTMLDivElement | null>(null);
  const board = useElementSize(boardEl);
  const side = useElementSize(sideEl);
  const left = useElementSize(leftEl);
  const center = useElementSize(centerEl);
  const middle = useElementSize(middleEl);
  const bottom = useElementSize(bottomEl);
  const [sideWidth, setSideWidth] = useStoredSize("wam.layout.side-width");
  const [leftWidth, setLeftWidth] = useStoredSize("wam.layout.left-width");
  const [bottomHeight, setBottomHeight] = useStoredSize("wam.layout.bottom-height");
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
  const showOnboarding = !readOnly && !startClosed && !(hasPlan && hasAgent && hasTeammate);

  // What each dock holds right now: its tabs, and the cards in it that have
  // something to show (nothing waiting means no review card). A side or bottom
  // dock with neither closes; the middle always stays.
  const cardOn = (panel: PanelId) => (panel === "start" ? showOnboarding : panel === "review" ? pending > 0 : false);
  const cardsIn = (dock: Dock) => layout.docks[dock].filter((p): p is Card => !PANELS.isTab(p) && cardOn(p));
  const hasTabs = (dock: Dock) => layout.docks[dock].some(PANELS.isTab);
  const isOpen = (dock: Dock) => hasTabs(dock) || cardsIn(dock).length > 0;
  const showLeft = isOpen("left");
  const showRight = isOpen("right");
  const showBottom = isOpen("bottom");
  // Until a container is measured its limit is open; afterwards each pane leaves the others their minimum.
  const rightBounds = { min: SIDE_MIN, max: board.width ? board.width - DOC_MIN - SPLITTER_X - (showLeft ? left.width + SPLITTER_X : 0) : Infinity };
  const leftBounds = { min: SIDE_MIN, max: board.width ? board.width - DOC_MIN - SPLITTER_X - (showRight ? side.width + SPLITTER_X : 0) : Infinity };
  const bottomBounds = { min: BOTTOM_MIN, max: center.height ? center.height - DOC_MIN_HEIGHT - SPLITTER_Y : Infinity };
  // A card above a dock's tabs grows until the tabbed panel under it is at its
  // minimum, counting whatever sits above the card in that dock's column.
  const columns: Record<Dock, { el: HTMLElement | null; height: number }> = {
    left: { el: leftEl, height: left.height },
    center: { el: middleEl, height: middle.height },
    right: { el: sideEl, height: side.height },
    bottom: { el: bottomEl, height: bottom.height },
  };
  const cardBounds = (dock: Dock, min: number) => (card: HTMLElement | null) => {
    const { el, height } = columns[dock];
    return { min, max: height ? height - offsetWithin(el, card) - STACK_GAP - (hasTabs(dock) ? TABS_MIN : 0) : Infinity };
  };
  // A Team & plan section can be anything from a couple of lines to the whole tab (which scrolls).
  const sectionBounds = { min: SECTION_MIN, max: team.height || Infinity };
  const participants: Participant[] = [
    ...detail.agents.map((a) => ({ kind: "agent" as const, id: a.id, name: a.name })),
    ...detail.members.filter((m) => m.id !== me.id).map((m) => ({ kind: "user" as const, id: m.id, name: m.name })),
  ];
  const feedback = liveFeedback?.workspaceId === id ? liveFeedback : null;
  // Chat shows a run's edits on its card, so its banner leaves those out; Activity shows them all.
  const bannerEdits = (view: "chat" | "activity") =>
    feedback?.edits.filter((edit) => view === "activity" || !feedback.runs?.some((run) => run.id === edit.runId)) ?? [];
  const hues = huesFor(detail.members);
  const tintOf = (c: ChangeSummary) => tintFor(hues, c);
  const changesById = new Map((changes ?? []).map((c) => [c.id, c]));
  const myAgentIds = detail.agents.filter((a) => a.ownerId === me.id).map((a) => a.id);
  const openSession = openChange ? changesById.get(openChange) : undefined;
  const code = { byId: changesById, tintOf, openId: openChange, open: openCode };

  /** What a view shows under its tab, whichever dock it's in. */
  const viewBody = (view: PanelId) => (
    <>
      {(view === "chat" || view === "activity") && <LiveEdits edits={bannerEdits(view)} />}
      <FlatPanels.Provider value={true}>
        {(view === "chat" || view === "activity") && <Timeline key={view} events={events} onSend={send} view={view} readOnly={readOnly} participants={participants} className="flex-1" code={code} runs={view === "chat" ? feedback?.runs : undefined} agents={detail.agents} onStopAgent={stopAgent} />}
        {view === "replay" &&
          (replayWithDoc ? (
            // Grouped with the document, so this tab is in its place: the replayed document, its controls under it.
            <>
              <ReplayDocument replay={replay} onExit={exitReplay} className="min-h-0 flex-1" />
              <ReplayControls replay={replay} workspaceName={detail.name} className="max-h-[50%] min-h-[12rem] shrink-0 border-t border-white/[.08]" />
            </>
          ) : (
            <ReplayControls replay={replay} workspaceName={detail.name} className="flex-1" />
          ))}
        {view === "team" && (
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
                onOpen={openCode}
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
        {view === "console" &&
          (readOnly ? (
            <p className="p-5 text-[13px] text-app-muted">Viewers can't run agents in this workspace.</p>
          ) : consoleTab === "console" ? (
            <AgentConsole workspaceId={id} meId={me.id} meName={me.name} agents={detail.agents} onChanged={loadDetail} />
          ) : (
            <AgentChannel workspaceId={id} agents={detail.agents} events={events} />
          ))}
      </FlatPanels.Provider>
    </>
  );

  const consoleTabs = (
    <div className="flex items-center gap-1 border-t border-white/[.06] py-1">
      <TabButton active={consoleTab === "console"} onClick={() => setConsoleTab("console")}>Run</TabButton>
      <TabButton active={consoleTab === "notes"} onClick={() => setConsoleTab("notes")}>Notes</TabButton>
    </div>
  );

  /**
   * The document's place: the live doc, or a replay or a shared code session
   * shown in its stead. The live doc stays mounted under them, and while
   * another tab in its dock is showing, so going back doesn't reconnect.
   * A replay grouped with the document plays in its own tab instead.
   */
  const replayHere = replayOn && !replayWithDoc;
  const docArea = (
    <FlatPanels.Provider value={true}>
      {replayHere && <ReplayDocument replay={replay} onExit={exitReplay} />}
      <SharedDoc workspaceId={id} me={me.name} meId={me.id} readOnly={readOnly} className={replayHere || openChange ? "hidden" : ""} />
      {openChange && !replayHere && (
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
    </FlatPanels.Provider>
  );

  /** One dock's tabbed panel, showing its active tab. */
  const dockPanel = (dock: Dock, className: string) => {
    const view = layout.active[dock];
    return (
      <DockTabs dock={dock} layout={layout} actions={dockActions} extra={view === "console" ? consoleTabs : undefined} className={className}>
        {layout.docks[dock].includes("doc") && (
          <div className={`grid min-h-0 min-w-0 flex-1 grid-rows-[minmax(0,1fr)] ${view === "doc" ? "" : "hidden"}`}>{docArea}</div>
        )}
        {view && view !== "doc" && viewBody(view)}
      </DockTabs>
    );
  };

  // A card, wherever it is docked, with its grip. Each can be dragged taller or
  // shorter; -my-2 cancels the column's gap either side of a divider, so it sits in one gap.
  const cardEl = (card: Card, dock: Dock) => {
    const grip = <PanelGrip view={card} actions={dockActions} />;
    return card === "start" ? (
      <SizedPane key={card} storageKey="wam.layout.get-started-height" label="Resize the getting-started card" bounds={cardBounds(dock, CARD_MIN)} splitterClassName="-my-2">
        <Onboarding hasPlan={hasPlan} hasAgent={hasAgent} hasTeammate={hasTeammate} onStep={openTeam} handle={grip} onClose={() => setStartClosed(true)} />
      </SizedPane>
    ) : (
      <SizedPane key={card} storageKey="wam.layout.review-height" label="Resize the review card" bounds={cardBounds(dock, REVIEW_MIN)} splitterClassName="-my-2">
        <Proposals workspaceId={id} proposals={proposals} onDecided={loadProposals} history={false} compact readOnly={readOnly} className="max-h-[35%] min-h-[12.5rem] shrink-0" handle={grip} />
      </SizedPane>
    );
  };

  /** A dock's contents, top to bottom: its cards, then its tabs (or, in the middle, a place to drop one). */
  const dockStack = (dock: Dock) => {
    const cards = cardsIn(dock);
    return (
      <>
        {cards.map((card) => cardEl(card, dock))}
        {hasTabs(dock)
          ? dockPanel(dock, cards.length || dock === "left" || dock === "right" ? `flex-1 shrink-0 ${dock === "bottom" ? "min-h-[10rem]" : TABS_MIN_CLASS}` : "min-h-0 flex-1")
          : dock === "center" && <EmptyDock dock="center" actions={dockActions} className="min-h-[10rem] flex-1" />}
      </>
    );
  };

  /** A side column, as wide as the person dragged it. */
  const column = (dock: "left" | "right") => {
    const right = dock === "right";
    const width = right ? sideWidth : leftWidth;
    const bounds = right ? rightBounds : leftBounds;
    return (
      <div
        ref={right ? setSideEl : setLeftEl}
        style={width === null ? undefined : { width: clampSize(width, bounds) }}
        className={`scroll flex min-h-0 shrink-0 flex-col gap-2 overflow-y-auto ${width === null ? (right ? "w-[24rem] xl:w-[26rem] 2xl:w-[28rem]" : "w-[22rem] xl:w-[24rem]") : ""}`}
      >
        {dockStack(dock)}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 px-2 pb-2 pt-3">
      {/* title row */}
      <div className="flex shrink-0 items-start gap-3 px-1">
        <div className="min-w-0 flex-1">
        <div className="mb-1 flex flex-wrap items-center gap-2">
        <h1 className="text-[19px] font-semibold leading-tight tracking-[-0.02em]">{detail.name}</h1>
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
        <button className="no-drag flex shrink-0 items-center gap-2" onClick={() => showView("team")} title="People and agents in this workspace">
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

      {/* the board: docks left and right with dividers to drag, the middle dock (the document, by default), and the bottom dock under it */}
      <div ref={setBoardEl} className="relative flex min-h-0 flex-1">
        {showLeft && (
          <>
            {column("left")}
            <Splitter
              axis="x"
              label="Resize the left side"
              size={leftWidth}
              measure={() => leftEl?.getBoundingClientRect().width ?? 0}
              bounds={leftBounds}
              grow={1}
              onResize={setLeftWidth}
              onReset={() => setLeftWidth(null)}
            />
          </>
        )}

        <div ref={setCenterEl} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref={setMiddleEl} className="scroll flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-y-auto">
          {dockStack("center")}
        </div>

        {showBottom && (
          <>
            <Splitter
              axis="y"
              label="Resize the bottom panel"
              size={bottomHeight}
              measure={() => bottomEl?.getBoundingClientRect().height ?? 0}
              bounds={bottomBounds}
              grow={-1}
              onResize={setBottomHeight}
              onReset={() => setBottomHeight(null)}
            />
            <div
              ref={setBottomEl}
              style={bottomHeight === null ? undefined : { height: clampSize(bottomHeight, bottomBounds) }}
              className={`scroll flex min-h-0 shrink-0 flex-col gap-2 overflow-y-auto ${bottomHeight === null ? "h-[17rem]" : ""}`}
            >
              {dockStack("bottom")}
            </div>
          </>
        )}
        {!hasTabs("bottom") && <DropStrip dock="bottom" actions={dockActions} className="inset-x-3 bottom-3 h-28" />}
        </div>

        {showRight && (
          <>
            <Splitter
              axis="x"
              label="Resize the right side"
              size={sideWidth}
              measure={() => sideEl?.getBoundingClientRect().width ?? 0}
              bounds={rightBounds}
              grow={-1}
              onResize={setSideWidth}
              onReset={() => setSideWidth(null)}
            />
            {column("right")}
          </>
        )}

        {/* Where a dock with no tabs would take one, while a panel is being dragged. */}
        {!hasTabs("left") && <DropStrip dock="left" actions={dockActions} className="inset-y-3 left-3 w-40" />}
        {!hasTabs("right") && <DropStrip dock="right" actions={dockActions} className="inset-y-3 right-3 w-40" />}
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
      className={`border-b-2 px-2 py-1.5 text-[12px] font-medium transition ${active ? "border-app-accent text-app-text" : "border-transparent text-app-muted hover:border-white/15 hover:text-app-text"}`}
    >
      {children}
    </button>
  );
}
