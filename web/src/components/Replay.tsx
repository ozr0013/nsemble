import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type WamEvent } from "../lib/api";
import { downloadJson, slug } from "../lib/download";
import { actedBy, actorKey, replayTo } from "../lib/replay";
import Panel, { clock } from "./Panel";
import { detail, LABELS } from "./Timeline";

const PAGE = 500; // the server's page size for /events
const STEP_MS = 700;

/**
 * Scrubbing through a workspace's recorded session. The state lives here and
 * is shown in two places: the rebuilt document where the live one usually is,
 * and the controls in the side panel.
 */
export function useReplay(workspaceId: string, active: boolean) {
  const [events, setEvents] = useState<WamEvent[] | null>(null);
  const [liveDoc, setLiveDoc] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [actor, setActor] = useState("all");
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const all: WamEvent[] = [];
      for (let since = -1; ; ) {
        const { events: page } = await api.eventsSince(workspaceId, since);
        all.push(...page);
        if (page.length < PAGE) break;
        since = page[page.length - 1].seq;
      }
      const { doc } = await api.workspace(workspaceId);
      setEvents(all);
      setLiveDoc(doc);
      setIndex(all.length - 1);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [workspaceId]);

  useEffect(() => { setEvents(null); setLiveDoc(null); setActor("all"); }, [workspaceId]);
  // Read the log when the view opens. It's a recording: new events wait for "Load latest".
  useEffect(() => {
    if (active && events === null) void load();
    if (!active) setPlaying(false);
  }, [active, events, load]);

  const list = useMemo(() => events ?? [], [events]);
  const matches = useCallback((e: WamEvent) => actor === "all" || actorKey(e) === actor, [actor]);
  const step = useCallback(
    (direction: 1 | -1) => {
      for (let i = index + direction; i >= 0 && i < list.length; i += direction) {
        if (matches(list[i])) return setIndex(i);
      }
      setPlaying(false);
    },
    [index, list, matches]
  );

  useEffect(() => {
    if (!playing) return;
    const t = setTimeout(() => step(1), STEP_MS);
    return () => clearTimeout(t);
  }, [playing, step]);

  const state = useMemo(() => replayTo(list, index), [list, index]);
  const endDoc = useMemo(() => (list.length ? replayTo(list, list.length - 1).doc : null), [list]);
  const actors = useMemo(() => {
    const seen = new Map<string, { key: string; name: string; kind: string }>();
    for (const e of list) if (e.actor.kind !== "system") seen.set(actorKey(e), { key: actorKey(e), name: e.actor.name, kind: e.actor.kind });
    return [...seen.values()];
  }, [list]);

  return {
    workspaceId, events: list, loaded: events !== null, error, load,
    index, setIndex, current: list[index] as WamEvent | undefined,
    actor, setActor, actors, matches, step,
    playing, setPlaying, state,
    /** The end of the log rebuilt differently from the live doc: edits typed in the editor aren't logged. */
    driftsFromLive: liveDoc !== null && endDoc !== null && endDoc !== liveDoc,
  };
}

export type Replay = ReturnType<typeof useReplay>;

/** The document as it stood at the chosen event, with what that event wrote highlighted. */
export function ReplayDocument({ replay, onExit, className = "" }: { replay: Replay; onExit: () => void; className?: string }) {
  const { state, current, events, index } = replay;
  const { doc, changed } = state;
  return (
    <Panel
      label={current ? `Replay · event ${current.seq} of ${events[events.length - 1].seq} · ${clock(current.createdAt)}` : "Replay"}
      right={<button className="btn-link" onClick={onExit}>back to live</button>}
      className={className}
      bodyClassName="px-6 py-5"
    >
      {!replay.loaded && !replay.error && <p className="text-[13px] text-app-muted">Reading the log…</p>}
      {replay.error && <p role="alert" className="text-[13px] text-red-300">{replay.error}</p>}
      {replay.loaded && (
        <>
          {replay.driftsFromLive && index === events.length - 1 && (
            <p className="mb-3 rounded-md bg-amber-300/[.06] px-3 py-2 text-[12px] text-amber-200">
              The live document differs from this replay. Text typed straight into the editor isn't in the log, so only approved proposals and logged writes are shown.
            </p>
          )}
          {state.untracked > 0 && (
            <p className="mb-3 text-[11.5px] text-app-muted">
              {state.untracked} earlier direct {state.untracked === 1 ? "write was" : "writes were"} logged without {state.untracked === 1 ? "its" : "their"} text and can't be shown.
            </p>
          )}
          {doc ? (
            <pre className="whitespace-pre-wrap break-words font-sans text-[14px] leading-[1.7] text-app-text">
              {changed ? (
                <>
                  {doc.slice(0, changed.start)}
                  <mark className="rounded-sm bg-app-accent/20 text-app-text">{doc.slice(changed.start, changed.end)}</mark>
                  {doc.slice(changed.end)}
                </>
              ) : (
                doc
              )}
            </pre>
          ) : (
            <p className="text-[13px] text-app-muted">The document is empty at this point.</p>
          )}
        </>
      )}
    </Panel>
  );
}

/** Scrubber, step and play controls, the actor filter, the proposals at that point, and export. */
export function ReplayControls({ replay, workspaceName, className = "" }: { replay: Replay; workspaceName: string; className?: string }) {
  const { events, index, setIndex, current, actor, setActor, actors, matches, step, playing, setPlaying, state } = replay;
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const last = events.length - 1;
  const shown = events.filter(matches).length;

  async function exportSession() {
    if (!current) return;
    setExporting(true);
    setExportError("");
    try {
      const bundle = await api.exportSession(replay.workspaceId, current.seq, actor === "all" ? undefined : actor);
      downloadJson(bundle, `nsemble-${slug(workspaceName)}-session-to-${current.seq}.json`);
    } catch (err) {
      setExportError((err as Error).message);
    } finally {
      setExporting(false);
    }
  }

  return (
    <Panel label="Session replay" flatHeader={false} className={className} bodyClassName="flex flex-col">
      <div className="shrink-0 space-y-3 border-b border-white/[.06] px-4 py-3">
        {!replay.loaded ? (
          <p className="text-[12.5px] text-app-muted">{replay.error ? replay.error : "Reading the log…"}</p>
        ) : events.length === 0 ? (
          <p className="text-[12.5px] text-app-muted">Nothing has happened in this workspace yet.</p>
        ) : (
          <>
            <input
              type="range"
              min={0}
              max={last}
              value={index}
              onChange={(e) => { setPlaying(false); setIndex(Number(e.target.value)); }}
              className="w-full accent-[#ff6b47]"
              aria-label="Event in the session"
            />
            <div className="flex items-center gap-1.5">
              <button className="btn-quiet px-2 py-1" onClick={() => { setPlaying(false); setIndex(0); }} title="To the start" aria-label="To the start">⏮</button>
              <button className="btn-quiet px-2 py-1" onClick={() => { setPlaying(false); step(-1); }} title="Previous event" aria-label="Previous event">◀</button>
              <button
                className="btn-go px-3 py-1"
                onClick={() => {
                  // Playing from the end starts over.
                  if (!playing && index === last) setIndex(0);
                  setPlaying(!playing);
                }}
              >
                {playing ? "Pause" : "Play"}
              </button>
              <button className="btn-quiet px-2 py-1" onClick={() => { setPlaying(false); step(1); }} title="Next event" aria-label="Next event">▶</button>
              <button className="btn-quiet px-2 py-1" onClick={() => { setPlaying(false); setIndex(last); }} title="To the end" aria-label="To the end">⏭</button>
              <span className="ml-auto font-mono text-[11px] text-app-muted">#{current?.seq ?? 0}</span>
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="replay-actor" className="shrink-0 text-[12px] text-app-muted">Step through</label>
              <select id="replay-actor" className="field py-1 text-[12px]" value={actor} onChange={(e) => setActor(e.target.value)}>
                <option value="all">Everyone</option>
                {actors.map((a) => <option key={a.key} value={a.key}>{a.name} · {a.kind === "agent" ? "agent" : "person"}</option>)}
              </select>
            </div>
            {actor !== "all" && <p className="text-[11px] text-app-muted">{shown} of {events.length} events are theirs. The document still shows everyone's changes up to this point.</p>}
          </>
        )}
      </div>

      {current && (
        <div className="shrink-0 border-b border-white/[.06] px-4 py-3">
          <p className="label mb-1">This event</p>
          <p className="text-[12.5px] leading-relaxed">
            <span className="font-medium text-app-text">{actedBy(current).name}</span>{" "}
            <span className="text-app-muted">{LABELS[current.type] ?? current.type}</span>
          </p>
          {detail(current) && <p className="mt-1 line-clamp-4 whitespace-pre-wrap break-words text-[12px] text-app-muted">{detail(current)}</p>}
        </div>
      )}

      <div className="scroll min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <p className="label mb-2">Proposals at this point · {state.proposals.length}</p>
        {state.proposals.length === 0 && <p className="text-[12px] text-app-muted">None yet.</p>}
        <ul className="space-y-1.5">
          {state.proposals.map((p) => (
            <li key={p.id} className="flex items-start justify-between gap-2 text-[12.5px]">
              <span className="min-w-0">
                <span className="block truncate text-app-text">{p.title}</span>
                <span className="text-[11px] text-app-muted">
                  {p.by}
                  {p.status !== "pending" && (p.auto ? " · auto-approved" : p.decidedBy ? ` · ${p.status} by ${p.decidedBy}` : ` · ${p.status}`)}
                </span>
              </span>
              <span className={`shrink-0 ${p.status === "pending" ? "pill-amber" : p.status === "approved" ? "pill-live" : "pill"}`}>{p.status}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-white/[.06] px-4 py-2.5">
        <button className="btn-link" disabled={!current || exporting} onClick={() => void exportSession()} title="The log up to this event, as JSON. Your team can see that you took a copy.">
          {exporting ? "Preparing…" : actor === "all" ? "Export session to here" : "Export their events to here"}
        </button>
        <button className="btn-link" onClick={() => void replay.load()}>Load latest</button>
      </div>
      {exportError && <p role="alert" className="px-4 pb-3 text-[12px] text-red-300">{exportError}</p>}
    </Panel>
  );
}
