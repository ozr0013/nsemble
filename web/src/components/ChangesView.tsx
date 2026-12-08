import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ChangeDetail, type ChangedFile } from "../lib/api";
import { tintFor, type Tint } from "../lib/colors";
import { foldContext, parsePatch, type DiffFile, type DiffLine, type Row as DiffRow } from "../lib/diff";
import { fileOnHost } from "../lib/repo-links";
import { isUIPreview } from "../lib/preview-mode";
import Panel, { clock } from "./Panel";
import ConfirmDialog from "./ConfirmDialog";
import { Dot, NewBadge } from "./CodeMarks";
import Splitter, { useElementSize, useStoredSize } from "./Splitter";
import { clampSize } from "../lib/resize";
import { changeSummary } from "./Timeline";

/** Past this many lines a file's diff waits for "Show all", so a huge file can't stall the page. */
const LINE_LIMIT = 1500;
/** The file list and the diff each keep at least this much when the divider between them is dragged. */
const FILES_MIN = 140;
const DIFF_MIN = 320;

/**
 * One person's or agent's shared work session, file by file. It takes the
 * shared document's place while open. Added lines are tinted in the author's
 * color; removed lines are grey and struck through. Files changed since you
 * last opened it are marked NEW, and opening it clears those markers (for you).
 */
export default function ChangesView({
  workspaceId,
  snapshotId,
  updatedAt,
  gone,
  hues,
  meId,
  myAgentIds,
  repoUrl,
  baseBranch,
  onBack,
  onSeen,
  className = "",
}: {
  workspaceId: string;
  snapshotId: string;
  /** From the live list (undefined until it loads): a new value means the session changed, so it's fetched again. */
  updatedAt?: string;
  /** The session was removed (paused, pruned, or its author left) while open. */
  gone: boolean;
  /** Each member's color (lib/colors.ts huesFor). */
  hues: Map<string, number>;
  meId: string;
  myAgentIds: string[];
  /** The workspace's linked repo, normalized ("host/group/project"). */
  repoUrl: string;
  baseBranch: string;
  onBack: () => void;
  onSeen: () => void;
  className?: string;
}) {
  const [change, setChange] = useState<ChangeDetail | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const onSeenRef = useRef(onSeen);
  onSeenRef.current = onSeen;
  // The file list's width, which the person can drag; the diff takes the rest.
  const [splitEl, setSplitEl] = useState<HTMLDivElement | null>(null);
  const [filesEl, setFilesEl] = useState<HTMLUListElement | null>(null);
  const split = useElementSize(splitEl);
  const [filesWidth, setFilesWidth] = useStoredSize("wam.layout.changed-files-width");
  const filesBounds = { min: FILES_MIN, max: split.width ? split.width - DIFF_MIN : Infinity };

  useEffect(() => {
    setChange(null);
    setSelected(null);
    setError("");
  }, [snapshotId]);

  useEffect(() => {
    // Wait for the live list: fetching before it arrives, then again when
    // updatedAt appears, would mark the session seen in between and lose its
    // NEW markers.
    if (gone || !updatedAt) return;
    let alive = true;
    api.change(workspaceId, snapshotId).then(
      ({ change }) => {
        if (!alive) return;
        setChange(change);
        // Keep your place across live updates; otherwise start at the first NEW file.
        setSelected((current) =>
          current && change.files.some((f) => f.path === current) ? current : (change.files.find((f) => f.new) ?? change.files[0])?.path ?? null,
        );
        // Opening it counts as looking. The markers stay on screen until it changes again.
        api.markChangeSeen(workspaceId, snapshotId).then(() => onSeenRef.current(), () => {});
      },
      (err: Error) => alive && setError(err.message),
    );
    return () => {
      alive = false;
    };
  }, [workspaceId, snapshotId, updatedAt, gone]);

  const diffs = useMemo(() => new Map(parsePatch(change?.patch ?? "").map((d) => [d.path, d])), [change?.patch]);
  const tint = change ? tintFor(hues, change) : null;
  const mine = change ? change.person.id === meId && (!change.agent || myAgentIds.includes(change.agent.id)) : false;
  const index = change && selected ? change.files.findIndex((f) => f.path === selected) : -1;
  const file = change && index >= 0 ? change.files[index] : null;
  // The file as it was on the base branch: a renamed file under its old name; a new one has no such version.
  // Not in the preview, whose sample repo doesn't exist.
  const linkFor = (f: ChangedFile) => {
    const d = diffs.get(f.path);
    if (isUIPreview || !change || d?.status === "added") return null;
    return fileOnHost(repoUrl, change.baseCommit, d?.oldPath ?? f.path);
  };

  const back = (
    <button className="btn-quiet py-1" onClick={onBack}>
      ← Back to document
    </button>
  );

  if (gone || error || !change || !tint) {
    return (
      <Panel label={<Title>Code changes</Title>} right={back} className={className} bodyClassName="grid place-items-center">
        <p className="px-6 text-center text-[13px] text-app-muted">
          {gone ? "These changes are no longer shared. Their author paused sharing, or they were cleaned up." : error || "Loading changes…"}
        </p>
      </Panel>
    );
  }

  const who = change.agent ? change.agent.name : change.person.name;
  return (
    <Panel
      label={
        <span className="flex items-center gap-2">
          <Dot tint={tint} agent={change.agent !== null} />
          <Title>
            {who}
            {change.agent && <span className="font-normal text-app-muted"> · agent for {change.person.name}</span>}
          </Title>
        </span>
      }
      right={back}
      className={className}
      bodyClassName="flex flex-col"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/[.06] px-5 py-2.5 text-[11.5px] text-app-muted">
        <span className="font-medium text-app-text">{changeSummary(change)}</span>
        {change.branch && (
          <span>
            on <code className="font-mono text-app-text/90">{change.branch}</code>
          </span>
        )}
        <span title="Shared changes are everything not yet on the base branch, as of the author's last fetch">
          compared with {baseBranch}
          {change.baseCommit && <code className="ml-1 font-mono text-app-faint">{change.baseCommit.slice(0, 7)}</code>}
        </span>
        <span className="ml-auto">updated {clock(change.updatedAt)}</span>
      </div>

      {change.files.length === 0 ? (
        <p className="grid flex-1 place-items-center px-6 text-center text-[13px] text-app-muted">
          No changes right now: this clone matches {baseBranch}.
        </p>
      ) : (
        <div ref={setSplitEl} className="flex min-h-0 flex-1">
          <ul
            ref={setFilesEl}
            aria-label="Changed files"
            style={filesWidth === null ? undefined : { width: clampSize(filesWidth, filesBounds) }}
            className={`scroll min-h-0 shrink-0 overflow-y-auto bg-black/10 py-2 ${filesWidth === null ? "w-60" : ""}`}
          >
            {change.files.map((f) => (
              <li key={f.path}>
                <FileButton file={f} tint={tint} active={f.path === selected} onClick={() => setSelected(f.path)} />
              </li>
            ))}
          </ul>
          <Splitter
            axis="x"
            thin
            label="Resize the file list"
            size={filesWidth}
            measure={() => filesEl?.getBoundingClientRect().width ?? 0}
            bounds={filesBounds}
            grow={1}
            onResize={setFilesWidth}
            onReset={() => setFilesWidth(null)}
          />
          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-app-surface/50">
            {file && (
              <FileDiff
                key={file.path}
                file={file}
                diff={diffs.get(file.path)}
                truncated={change.truncated}
                tint={tint}
                baseBranch={baseBranch}
                link={linkFor(file)}
              />
            )}
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[.06] px-4 py-2 text-[11.5px]">
              <button className="btn-link disabled:opacity-30" disabled={index <= 0} onClick={() => setSelected(change.files[index - 1].path)}>
                ← Previous file
              </button>
              <span className="text-app-faint">
                {index + 1} of {change.files.length}
              </span>
              <button className="btn-link disabled:opacity-30" disabled={index >= change.files.length - 1} onClick={() => setSelected(change.files[index + 1].path)}>
                Next file →
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[.06] px-5 py-2.5 text-[11px] text-app-muted">
        <span>Secret and ignored files are never shared. Pausing deletes what was shared.</span>
        {mine && (
          <button className="text-red-400/80 transition hover:text-red-300" onClick={() => setConfirming(true)}>
            Remove from workspace
          </button>
        )}
      </div>

      {confirming && (
        <ConfirmDialog
          label="Shared code"
          title="Remove these shared changes?"
          confirmLabel="Remove"
          busyLabel="Removing…"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await api.removeChanges(workspaceId, change.agent ? { agent: change.agent.id } : { clone: change.cloneId });
            setConfirming(false);
            onBack();
          }}
        >
          {change.agent ? (
            <>Everything {change.agent.name} shared is deleted from the workspace now. Its MCP bridge shares again when its code next changes, unless sharing is paused in its folder.</>
          ) : (
            <>
              Everything this clone shared is deleted from the workspace now. Sharing is still on in that clone, so its next change shares again. To stop for good, run{" "}
              <code className="font-mono text-app-text">npm run share -w mcp -- pause</code> there.
            </>
          )}
        </ConfirmDialog>
      )}
    </Panel>
  );
}

function Title({ children }: { children: React.ReactNode }) {
  return <span className="font-display text-[13px] font-medium normal-case tracking-normal text-app-text">{children}</span>;
}

function FileButton({ file, tint, active, onClick }: { file: ChangedFile; tint: Tint; active: boolean; onClick: () => void }) {
  const slash = file.path.lastIndexOf("/");
  const dir = slash >= 0 ? file.path.slice(0, slash + 1) : "";
  const name = file.path.slice(slash + 1);
  return (
    <button
      aria-pressed={active}
      onClick={onClick}
      title={file.path}
      className={`flex w-full flex-col gap-0.5 border-l-2 px-3 py-1.5 text-left transition ${active ? "bg-white/[.07]" : "border-transparent hover:bg-white/[.04]"}`}
      style={active ? { borderColor: tint.ink } : undefined}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate font-mono text-[12px] text-app-text">{name}</span>
        {file.new && <NewBadge tint={tint} />}
      </span>
      <span className="flex min-w-0 items-center gap-2 font-mono text-[10.5px]">
        {dir && <span className="truncate text-app-faint">{dir}</span>}
        <span className="ml-auto shrink-0" style={{ color: tint.ink }}>
          +{file.added}
        </span>
        <span className="shrink-0 text-app-faint">−{file.removed}</span>
      </span>
    </button>
  );
}

function FileDiff({
  file,
  diff,
  truncated,
  tint,
  link,
  baseBranch,
}: {
  file: ChangedFile;
  diff?: DiffFile;
  truncated: boolean;
  tint: Tint;
  /** This file on the base branch, on the repo's website; null when there's no such version or link. */
  link: { href: string; site: string } | null;
  baseBranch: string;
}) {
  const [showAll, setShowAll] = useState(false);
  const [whole, setWhole] = useState(false);
  const [opened, setOpened] = useState<Set<number>>(() => new Set());
  // A file shared whole is one hunk covering all of it, so its header says nothing.
  const lines = useMemo(() => (diff?.lines ?? []).filter((l) => !(file.full && l.kind === "hunk")), [diff, file.full]);
  const folded = useMemo(() => foldContext(lines), [lines]);
  const canExpand = folded.some((r) => r.kind === "fold");
  const rows: DiffRow[] = whole ? lines : folded.flatMap((r) => (r.kind === "fold" && opened.has(r.id) ? r.lines : [r]));
  const shown = showAll ? rows : rows.slice(0, LINE_LIMIT);
  const status = diff?.status === "added" ? "new file" : diff?.status === "deleted" ? "deleted" : diff?.status === "renamed" ? `renamed from ${diff.oldPath}` : "";
  const showable = diff && !file.tooLarge && !diff.binary;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-white/[.06] px-4 py-2">
        <code className="min-w-0 truncate font-mono text-[12.5px] text-app-text">{file.path}</code>
        {status && <span className="text-[11px] text-app-faint">{status}</span>}
        {file.new && <NewBadge tint={tint}>NEW since you last looked</NewBadge>}
        <span className="ml-auto flex items-center gap-3 text-[11px]">
          {showable && canExpand && (
            <button className="btn-link" aria-pressed={whole} onClick={() => setWhole((w) => !w)}>
              {whole ? "Show changes only" : "Show whole file"}
            </button>
          )}
          {link && (
            <a
              className="btn-link"
              href={link.href}
              target="_blank"
              rel="noopener noreferrer"
              title={`This file on ${baseBranch}${diff ? "" : ", if it was there"}, before these changes. Only pushed work is on ${link.site}.`}
            >
              View on {link.site} ↗
            </a>
          )}
          <span className="font-mono">
            <span style={{ color: tint.ink }}>+{file.added}</span> <span className="text-app-faint">−{file.removed}</span>
          </span>
        </span>
      </div>
      <div className="scroll min-h-0 flex-1 overflow-auto">
        {file.tooLarge || diff?.binary ? (
          <Note>Too large, or not text, so only its line counts were shared.</Note>
        ) : !diff ? (
          <Note>{truncated ? "Not shown: this session passed the 1 MB limit, so only its line counts were shared." : "No line changes to show."}</Note>
        ) : (
          <>
            {!file.full && (
              <p className="border-b border-white/[.04] px-4 py-1.5 text-[11px] text-app-faint">
                Only the changed parts of this file were shared: it's too big to send whole{link ? `. ${link.site} has the rest.` : "."}
              </p>
            )}
            <table className="w-full border-collapse font-mono text-[12px] leading-[1.6]">
              <tbody>
                {shown.map((row, i) =>
                  row.kind === "fold" ? (
                    <FoldRow key={`fold-${row.id}`} count={row.lines.length} onOpen={() => setOpened((o) => new Set(o).add(row.id))} />
                  ) : (
                    <Line key={i} line={row} tint={tint} />
                  ),
                )}
              </tbody>
            </table>
          </>
        )}
        {!showAll && rows.length > LINE_LIMIT && (
          <div className="px-4 py-3">
            <button className="btn-quiet" onClick={() => setShowAll(true)}>
              Show all {rows.length.toLocaleString()} lines
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function FoldRow({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <tr className="bg-white/[.025]">
      <td colSpan={4} className="p-0">
        <button onClick={onOpen} className="w-full px-4 py-1 text-left font-sans text-[11px] text-app-faint transition hover:bg-white/[.04] hover:text-app-text">
          ⋯ {count} unchanged lines
        </button>
      </td>
    </tr>
  );
}

function Line({ line, tint }: { line: DiffLine; tint: Tint }) {
  if (line.kind === "hunk" || line.kind === "note") {
    return (
      <tr className="bg-white/[.03]">
        <td colSpan={4} className="px-4 py-1 text-[11px] text-app-faint">
          {line.text}
        </td>
      </tr>
    );
  }
  const num = "w-[1%] select-none whitespace-nowrap px-2 text-right align-top text-[11px] text-app-faint/70";
  if (line.kind === "add") {
    return (
      <tr style={{ background: tint.wash }}>
        <td className={num} />
        <td className={num}>{line.newNo}</td>
        <td className="w-[1%] select-none border-l-2 pl-2 pr-1 align-top" style={{ borderColor: tint.ink, color: tint.ink }} aria-label="added">
          +
        </td>
        <td className="whitespace-pre pr-4 text-app-text">{line.text}</td>
      </tr>
    );
  }
  if (line.kind === "del") {
    return (
      <tr className="bg-black/20">
        <td className={num}>{line.oldNo}</td>
        <td className={num} />
        <td className="w-[1%] select-none border-l-2 border-white/10 pl-2 pr-1 align-top text-app-faint" aria-label="removed">
          −
        </td>
        <td className="whitespace-pre pr-4 text-app-faint line-through decoration-white/25">{line.text}</td>
      </tr>
    );
  }
  return (
    <tr>
      <td className={num}>{line.oldNo}</td>
      <td className={num}>{line.newNo}</td>
      <td className="w-[1%] border-l-2 border-transparent pl-2 pr-1" />
      <td className="whitespace-pre pr-4 text-app-muted">{line.text}</td>
    </tr>
  );
}

function Note({ children }: { children: React.ReactNode }) {
  return <p className="px-5 py-8 text-center text-[13px] text-app-muted">{children}</p>;
}
