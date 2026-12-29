import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { AgentInfo, ChangeSummary, LiveRun, Participant, WamEvent } from "../lib/api";
import { chatFeedback } from "../lib/chat-feedback";
import type { Tint } from "../lib/colors";
import { actedBy } from "../lib/replay";
import Panel, { clock } from "./Panel";
import { Dot, NewBadge } from "./CodeMarks";
import ChatRun from "./ChatRun";
import { useMessageBox } from "./Splitter";

/** What Activity needs to make "changed code" entries live and clickable. */
export type CodeLinks = {
  /** Shared sessions still in the workspace, by id. */
  byId: Map<string, ChangeSummary>;
  tintOf: (c: ChangeSummary) => Tint;
  openId: string | null;
  open: (snapshotId: string) => void;
};

export const LABELS: Record<string, string> = {
  "session.created": "opened the workspace",
  "member.joined": "joined",
  "member.left": "left",
  "member.removed": "removed",
  "member.role_changed": "changed a role",
  "agent.attached": "attached an agent",
  "agent.connected": "connected",
  "goal.set": "set the goal",
  "plan.set": "updated the plan",
  "message.posted": "said",
  "proposal.created": "proposed",
  "proposal.approved": "approved",
  "proposal.auto_approved": "had this auto-approved",
  "proposal.rejected": "rejected",
  "agent.trust_changed": "changed an agent's trust",
  "coordinator.configured": "set up the master agent",
  "coordinator.removed": "turned off the master agent",
  "agent.controlled": "directed an agent",
  "agent.acknowledged": "acknowledged",
  "doc.updated": "wrote to the doc",
  "workspace.exported": "downloaded a copy of the workspace",
  "repo.linked": "linked the repo",
  "code.changed": "changed code",
};

const TONE: Record<string, string> = {
  "proposal.created": "text-amber-300",
  "proposal.approved": "text-app-accent",
  "proposal.auto_approved": "text-app-accent",
  "proposal.rejected": "text-red-400",
  "agent.connected": "text-app-accent",
  "agent.controlled": "text-amber-300",
  "doc.updated": "text-app-text underline decoration-app-accent decoration-2 underline-offset-2",
};

/** "3 files +40 −8" from a code.changed payload or a change summary. */
export function changeSummary(c: { fileCount?: unknown; added?: unknown; removed?: unknown }) {
  const files = Number(c.fileCount ?? 0);
  return `${files} file${files === 1 ? "" : "s"} +${Number(c.added ?? 0)} −${Number(c.removed ?? 0)}`;
}

const CONTROL_VERBS: Record<string, string> = { pause: "Paused", resume: "Resumed", cancel: "Stopped", redirect: "Gave a new task to" };
const CONTROL_NOUNS: Record<string, string> = { pause: "pause", resume: "resume", cancel: "stop", redirect: "new task" };

export function detail(e: WamEvent) {
  const p = e.payload as Record<string, string>;
  if (e.type === "message.posted") return p.toAgentName ? `→ ${p.toAgentName}: ${p.text}` : p.text;
  if (e.type === "goal.set") return p.goal;
  if (e.type === "plan.set") return p.plan;
  if (e.type === "agent.attached") return p.agentName;
  if (e.type === "coordinator.configured") return `${p.providerLabel} ${p.model}${(e.payload as { newKey?: boolean }).newKey ? " · new key" : ""}`;
  if (e.type === "proposal.created" || e.type === "proposal.approved" || e.type === "proposal.auto_approved" || e.type === "proposal.rejected") return p.title;
  if (e.type === "agent.trust_changed") return `${p.agentName}: ${p.trust === "gated" ? "every change needs review" : "appends are auto-approved"}`;
  if (e.type === "agent.controlled") {
    const what = CONTROL_VERBS[p.action] ?? p.action;
    return p.instruction ? `${what} ${p.agentName}: ${p.instruction}` : `${what} ${p.agentName}`;
  }
  if (e.type === "agent.acknowledged") return `the ${CONTROL_NOUNS[p.action] ?? "directive"}`;
  if (e.type === "doc.updated") return p.docKey ?? "notes";
  if (e.type === "session.created") return p.name;
  if (e.type === "member.removed") return p.name;
  if (e.type === "member.role_changed") return `${p.name} is now a ${p.role}`;
  if (e.type === "member.left") return p.newOwnerName ? `${p.newOwnerName} now owns the workspace` : "";
  if (e.type === "code.changed") return changeSummary(p);
  if (e.type === "repo.linked") return p.repoUrl ? `${p.repoUrl} · compared with ${p.baseBranch}` : "No repo linked";
  return "";
}

/**
 * An approved proposal logs both "approved" and "wrote to the doc". The
 * second says nothing new, so the timeline shows only direct edits.
 */
const shown = (e: WamEvent) => {
  const via = (e.payload as { via?: string }).via;
  return !(e.type === "doc.updated" && (via === "proposal" || via === "auto-approval"));
};

/** A message's text with its @mentions picked out. */
function MessageText({ text, mentions }: { text: string; mentions?: Participant[] }) {
  if (!mentions?.length) return <>{text}</>;
  const names = [...new Set(mentions.map((m) => m.name))].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")}))`, "gi");
  // split with one capture group: the odd positions are the matches.
  return <>{text.split(pattern).map((part, i) => (i % 2 ? <strong key={i} className="font-medium text-app-accent">{part}</strong> : part))}</>;
}

/** The start of the @name being typed at the caret, or -1 if there isn't one. */
function mentionStart(text: string, caret: number) {
  if (caret <= 0) return -1;
  const at = text.lastIndexOf("@", caret - 1);
  if (at === -1 || (at > 0 && /[\p{L}\p{N}_.]/u.test(text[at - 1]))) return -1;
  const query = text.slice(at + 1, caret);
  return /^\s|[\r\n]/.test(query) ? -1 : at;
}

/** People and Agents narrow by who acted; system events show only under All. */
type Filter = "all" | "user" | "agent";
const FILTERS: [Filter, string][] = [["all", "All"], ["user", "People"], ["agent", "Agents"]];

export default function Timeline({ events, onSend, className = "", view = "chat", readOnly = false, participants = [], code, runs, agents, onStopAgent }: {
  events: WamEvent[];
  onSend: (text: string) => Promise<void>;
  className?: string;
  view?: "chat" | "activity";
  readOnly?: boolean;
  participants?: Participant[];
  code?: CodeLinks;
  runs?: LiveRun[];
  agents?: AgentInfo[];
  onStopAgent?: (agentId: string) => Promise<void>;
}) {
  const list = useRef<HTMLUListElement>(null);
  const box = useMessageBox("wam.layout.chat-box-height");
  const input = box.ref;
  const mentionList = useRef<HTMLUListElement>(null);
  const mentionListId = useId();
  const runListId = useId();
  const [caret, setCaret] = useState(0);
  const [picked, setPicked] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const [focused, setFocused] = useState(false);
  const followLatest = useRef(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [jumpRun, setJumpRun] = useState<string | null>(null);
  const entries = events.filter((e) => shown(e) && (view === "chat" ? e.type === "message.posted" : e.type !== "message.posted") && (filter === "all" || actedBy(e).kind === filter));
  const feedback = view === "chat" ? chatFeedback(events, runs ?? [], participants, Date.now()) : undefined;
  const unattached = filter === "user" ? [] : feedback?.unattached ?? [];
  const openRuns = feedback?.openRuns ?? [];
  const selectedRun = openRuns.find((run) => run.status === "working") ?? openRuns[0];

  function runCard(run: LiveRun) {
    const agent = agents?.find((a) => a.id === run.agent.id);
    return <ChatRun key={run.id} id={`${runListId}-${run.id}`} run={run} control={agent?.control} onStop={!readOnly && agent && onStopAgent ? () => onStopAgent(agent.id) : undefined} />;
  }

  useEffect(() => {
    if (followLatest.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [events.length, view, filter, runs]);

  useEffect(() => {
    if (!jumpRun) return;
    const card = document.getElementById(`${runListId}-${jumpRun}`);
    if (card instanceof HTMLDetailsElement) {
      card.open = true;
      card.querySelector("summary")?.focus({ preventScroll: true });
      card.scrollIntoView({ block: "nearest" });
    }
    setJumpRun(null);
  }, [jumpRun, runListId]);

  const at = mentionStart(draft, caret);
  const query = at === -1 ? null : draft.slice(at + 1, caret).toLowerCase();
  const suggestions = useMemo(() => {
    if (query === null) return [];
    const matches = participants.filter((p) => p.name.toLowerCase().includes(query));
    return matches.sort((a, b) =>
      Number(b.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query)),
    );
  }, [participants, query]);
  // Keep matching multi-word names, but stop suggesting after ordinary prose resumes.
  const showMentions = focused && !dismissed && query !== null && (suggestions.length > 0 || !/\s/.test(query));
  const activeIndex = Math.min(picked, suggestions.length - 1);
  const activeOptionId = showMentions && activeIndex >= 0 ? `${mentionListId}-${activeIndex}` : undefined;

  useEffect(() => {
    const menu = mentionList.current;
    const option = menu?.children.item(activeIndex) as HTMLElement | null;
    if (!showMentions || !menu || !option) return;
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < menu.scrollTop) menu.scrollTop = top;
    if (bottom > menu.scrollTop + menu.clientHeight) menu.scrollTop = bottom - menu.clientHeight;
  }, [activeIndex, query, showMentions]);

  function updateCaret(target: HTMLTextAreaElement) {
    const nextCaret = target.selectionStart === target.selectionEnd ? target.selectionStart : -1;
    if (nextCaret !== caret) {
      setCaret(nextCaret);
      setPicked(0);
    }
  }

  function edit(e: React.ChangeEvent<HTMLTextAreaElement>) {
    setDraft(e.target.value);
    updateCaret(e.target);
    setPicked(0);
    setDismissed(false);
  }

  function mention(p: Participant) {
    // If the caret is inside a word, complete it without overwriting following words.
    const rest = draft.slice(caret).replace(/^[\p{L}\p{M}\p{N}_'-]+/u, "");
    const suffix = rest && /^[\s,.;:!?)\]}]/u.test(rest) ? "" : " ";
    const inserted = `@${p.name}${suffix}`;
    const position = at + inserted.length + (rest.startsWith(" ") ? 1 : 0);
    setDraft(`${draft.slice(0, at)}${inserted}${rest}`);
    setCaret(position);
    setDismissed(true);
    requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(position, position); });
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing) return;
    if (showMentions && e.key === "Escape") {
      e.preventDefault();
      setDismissed(true);
      return;
    }
    if (showMentions && activeIndex >= 0 && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const count = suggestions.length;
      if (e.key === "ArrowDown") { e.preventDefault(); setPicked((activeIndex + 1) % count); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setPicked((activeIndex - 1 + count) % count); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); mention(suggestions[activeIndex]); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); }
  }

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true); setError("");
    try {
      await onSend(text);
      setDraft("");
      followLatest.current = true;
    } catch (err) { setError((err as Error).message); }
    finally { setSending(false); }
  }

  return (
    <Panel label={view === "chat" ? "Workspace chat" : "Workspace activity"} flatHeader={false} className={className} bodyClassName="flex flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/[.06] px-2 py-1">
        <div className="flex gap-1" aria-label="Filter by author">
          {FILTERS.map(([key, name]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => { followLatest.current = true; setFilter(key); }} className={`rounded-sm px-2 py-0.5 text-[12px] transition ${filter === key ? "bg-white/[.1] font-medium text-app-text" : "text-app-muted hover:bg-white/[.04] hover:text-app-text"}`}>{name}</button>
          ))}
        </div>
        {selectedRun ? (
          <button
            type="button"
            className="flex min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] text-app-text hover:bg-white/[.07]"
            aria-label={`View progress for ${selectedRun.agent.name}`}
            onClick={() => {
              followLatest.current = false;
              if (filter === "user") setFilter("all");
              setJumpRun(selectedRun.id);
            }}
          >
            <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${selectedRun.status === "working" ? "bg-app-accent" : "bg-app-muted"}`} />
            <span className="truncate">{openRuns.length > 1 ? `${openRuns.length} agent runs` : `${selectedRun.agent.name} · ${selectedRun.status === "stale" ? "Awaiting update" : "In progress"}`}</span>
          </button>
        ) : <span className="text-[11px] text-app-muted">{view === "chat" ? "Messages" : "Updates"}</span>}
      </div>
      <ul ref={list} aria-label={view === "chat" ? "Chat messages" : "Activity events"} onScroll={() => { const el = list.current; if (el) followLatest.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64; }} className={`scroll min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2.5 ${view === "chat" ? "space-y-3" : "space-y-0"}`}>
        {entries.length === 0 && unattached.length === 0 && <li className="py-8 text-center text-[13px] text-app-muted">{view === "chat" ? "No messages yet. Start a conversation below." : "No activity to show."}</li>}
        {entries.map((e) => {
          const isAgent = e.actor.kind === "agent";
          const d = detail(e);
          return view === "chat" ? (
            <li key={e.id} className="flex items-start gap-2.5">
              <span aria-hidden="true" className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center border text-[11px] font-medium ${isAgent ? "rounded border-app-accent/25 bg-app-accent/10 text-app-accent" : "rounded-full border-white/15 bg-white/[.07] text-app-text"}`}>{isAgent ? "✳" : e.actor.name.slice(0, 1)}</span>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-[12.5px] font-semibold text-app-text">{e.actor.name}</span>
                  <span className={`text-[10px] ${isAgent ? "text-app-accent" : "text-app-muted"}`}>{isAgent ? "Agent" : "Person"}</span>
                  <time dateTime={e.createdAt} className="ml-auto text-[10.5px] text-app-muted">{clock(e.createdAt)}</time>
                </div>
                <div className={`rounded border px-2.5 py-1.5 text-[13px] leading-[1.6] ${isAgent ? "border-app-accent/15 bg-app-accent/[.045]" : "border-white/[.09] bg-white/[.04]"}`}>
                  <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere]"><MessageText text={d} mentions={(e.payload as { mentions?: Participant[] }).mentions} /></p>
                </div>
                {feedback?.waitingByMessage.get(e.id)?.map((name, index) => (
                  <p key={index} className="mt-1.5 text-[11px] text-app-muted">Waiting for {name} to reply</p>
                ))}
                {feedback?.runsByMessage.get(e.id)?.map(runCard)}
              </div>
            </li>
          ) : e.type === "code.changed" ? (
            <CodeEntry key={e.id} event={e} code={code} />
          ) : (
            <li key={e.id} className="flex items-start gap-2.5 border-b border-white/[.05] py-2 last:border-0">
              <span aria-hidden="true" className={`mt-0.5 text-[13px] ${TONE[e.type] ?? "text-app-muted"}`}>{e.type === "proposal.approved" || e.type === "proposal.auto_approved" ? "✓" : "·"}</span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] leading-relaxed"><span className="font-medium text-app-text">{actedBy(e).name}</span> <span className={TONE[e.type] ?? "text-app-muted"}>{LABELS[e.type] ?? e.type}</span></p>
                {d && <p className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-app-muted">{d}</p>}
              </div>
              <time dateTime={e.createdAt} className="mt-0.5 shrink-0 text-[10px] text-app-muted">{clock(e.createdAt)}</time>
            </li>
          );
        })}
        {unattached.map((run) => (
          <li key={run.id} className="flex items-start gap-2.5">
            <span aria-hidden="true" className="mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded border border-app-accent/25 bg-app-accent/10 text-[11px] text-app-accent">✳</span>
            <div className="min-w-0 flex-1">
              <p className="break-words text-[13px] font-medium text-app-text">{run.agent.name}</p>
              {runCard(run)}
            </div>
          </li>
        ))}
      </ul>
      {view === "chat" && !readOnly && box.divider}
      {view === "chat" && !readOnly && <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="shrink-0 space-y-1.5 bg-app-surface/60 p-2">
        <label htmlFor="workspace-message" className="block text-[11px] font-medium text-app-muted">Message the workspace</label>
        <div className="flex items-end gap-2">
          <div className="relative min-w-0 flex-1">
            <div hidden={!showMentions} className="absolute bottom-full left-0 z-10 mb-2 w-full max-w-xs overflow-hidden rounded border border-white/15 bg-app-raised shadow-xl shadow-black/40">
              <ul
                id={mentionListId}
                ref={mentionList}
                role="listbox"
                aria-label="Mention a workspace member or agent"
                hidden={suggestions.length === 0}
                className="scroll relative max-h-40 overflow-y-auto overscroll-contain p-1"
              >
                {showMentions && suggestions.map((p, i) => (
                  <li
                    key={`${p.kind}:${p.id}`}
                    id={`${mentionListId}-${i}`}
                    role="option"
                    aria-selected={i === activeIndex}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => mention(p)}
                    className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded px-2 py-1.5 ${i === activeIndex ? "bg-white/[.1]" : "hover:bg-white/[.05]"}`}
                  >
                    <span aria-hidden="true" className={`grid h-7 w-7 shrink-0 place-items-center border text-[11px] font-medium ${p.kind === "agent" ? "rounded border-app-accent/25 bg-app-accent/10 text-app-accent" : "rounded-full border-white/15 bg-white/[.07] text-app-text"}`}>{p.kind === "agent" ? "✳" : p.name.slice(0, 1).toUpperCase()}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium leading-4 text-app-text">{p.name}</span>
                      <span className={`block text-[11px] leading-4 ${p.kind === "agent" ? "text-app-accent" : "text-app-muted"}`}>{p.kind === "agent" ? "Agent" : "Person"}</span>
                    </span>
                  </li>
                ))}
              </ul>
              {showMentions && suggestions.length === 0 && <p role="status" className="px-3 py-2.5 text-[12px] text-app-muted">No matching people or agents.</p>}
            </div>
            <textarea
              id="workspace-message"
              ref={input}
              style={box.style}
              className={`field block ${box.sized ? "" : "min-h-[2.75rem] max-h-28"}`}
              rows={1}
              placeholder="Write a message…"
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-controls={mentionListId}
              aria-activedescendant={activeOptionId}
              value={draft}
              onChange={edit}
              onFocus={(e) => { setFocused(true); updateCaret(e.currentTarget); }}
              onBlur={() => setFocused(false)}
              onSelect={(e) => updateCaret(e.currentTarget)}
              onKeyDown={onKeyDown}
            />
          </div>
          <button className="btn-go mb-0.5 px-3 py-2" disabled={sending || !draft.trim()}>{sending ? "Sending…" : "Send"}</button>
        </div>
        <p className="text-[10.5px] leading-relaxed text-app-muted">Shared with your workspace. Type @ to mention someone. Shift + Enter for a new line.</p>
        {error && <p role="alert" className="text-[12px] text-red-300">{error}</p>}
      </form>}
    </Panel>
  );
}

/**
 * One work session's entry: the session's counts as they are now (it updates
 * in place while its author works), in its author's color, opening it file by
 * file. Once removed, it keeps what the log recorded and no longer opens.
 */
function CodeEntry({ event: e, code }: { event: WamEvent; code?: CodeLinks }) {
  const session = code?.byId.get(String(e.payload.snapshotId ?? ""));
  const open = code?.openId === session?.id;
  const tint = session && code ? code.tintOf(session) : null;
  const body = (
    <>
      <span className="mt-[5px] flex w-[13px] shrink-0 justify-center">
        {tint ? <Dot tint={tint} agent={session!.agent !== null} /> : <span aria-hidden="true" className="text-[13px] leading-none text-app-muted">·</span>}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] leading-relaxed">
          <span className="font-medium text-app-text">{e.actor.name}</span> <span className="text-app-muted">{LABELS["code.changed"]}</span>
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-relaxed text-app-muted">
          <span className="font-mono text-[11.5px]">{changeSummary(session ?? e.payload)}</span>
          {session?.branch && <span className="truncate font-mono text-[11px] text-app-faint">{session.branch}</span>}
          {session && tint && session.newFiles > 0 && <NewBadge tint={tint}>{session.newFiles} NEW</NewBadge>}
          {!session && <span className="text-[11px] text-app-faint">no longer shared</span>}
        </p>
      </div>
      <span className="mt-0.5 flex shrink-0 flex-col items-end gap-1">
        <time dateTime={e.createdAt} className="text-[10px] text-app-muted">{clock(e.createdAt)}</time>
        {session && <span className="text-[10.5px] text-app-faint">{open ? "Open" : "View →"}</span>}
      </span>
    </>
  );
  return (
    <li className="border-b border-white/[.05] last:border-0">
      {session && code ? (
        <button
          aria-pressed={open}
          onClick={() => code.open(session.id)}
          title="Open these changes file by file"
          className={`-mx-2 flex w-[calc(100%+1rem)] items-start gap-3 rounded px-2 py-3 text-left transition ${open ? "bg-white/[.07]" : "hover:bg-white/[.04]"}`}
        >
          {body}
        </button>
      ) : (
        <div className="flex items-start gap-3 py-3">{body}</div>
      )}
    </li>
  );
}
