import { useEffect, useState } from "react";
import type { AgentControl, LiveRun } from "../lib/api";

const STEP_LABELS = {
  editing: "Editing",
  approval: "Waiting for approval",
  applied: "Updated",
  unconfirmed: "Edit unconfirmed",
};

function elapsed(start: number, end: number) {
  const seconds = Math.floor(Math.max(0, end - start) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export default function ChatRun({ id, run, control, onStop }: {
  id: string;
  run: LiveRun;
  control?: AgentControl;
  onStop?: () => Promise<void>;
}) {
  const [open, setOpen] = useState(run.status === "working" || run.status === "stale");
  const [now, setNow] = useState(Date.now);
  const [requested, setRequested] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const working = run.status === "working";
  const ongoing = working || run.status === "stale";
  useEffect(() => {
    if (!ongoing) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ongoing]);

  async function stop() {
    if (!onStop || stopping) return;
    setStopping(true);
    setError("");
    try {
      await onStop();
      setRequested(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStopping(false);
    }
  }

  const stopRequested = ongoing && (requested || control?.state === "cancelled");
  const stopAcknowledged = control?.state === "cancelled" && control.acknowledged;
  const waitingForApproval = run.steps.some((step) => step.phase === "approval");
  const status = stopRequested ? (stopAcknowledged ? "Stop acknowledged" : "Stop requested") : {
    working: waitingForApproval ? "Waiting for approval" : "Working",
    finished: "Finished",
    interrupted: "Stopped",
    failed: "Run failed",
    stale: "Awaiting update",
    superseded: "Turn replaced",
  }[run.status];
  const count = new Set(run.steps.filter((step) => step.phase === "applied").flatMap((step) => step.paths)).size;
  const showStop = ongoing && onStop && !stopRequested && control?.state !== "paused";
  const spinning = working && !stopRequested;

  return (
    <details id={id} open={open} onToggle={(e) => setOpen(e.currentTarget.open)} className="group mt-2 min-w-0 rounded-xl border border-white/15 bg-app-raised">
      <summary className="flex cursor-pointer list-none items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] font-medium text-app-text [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className={spinning
          ? "h-3.5 w-3.5 shrink-0 rounded-full border-2 border-app-accent/35 border-t-app-accent motion-safe:animate-spin"
          : run.status === "finished" ? "text-emerald-300" : run.status === "failed" ? "text-red-300" : "text-app-muted"}>
          {spinning ? "" : run.status === "finished" ? "✓" : "●"}
        </span>
        <span><span role="status">{status}</span> <span className="font-normal tabular-nums text-app-muted">· {elapsed(run.startedAt, run.endedAt ?? now)}</span></span>
        <span aria-hidden="true" className="ml-auto h-1.5 w-1.5 shrink-0 rotate-45 border-b border-r border-current text-app-muted group-open:rotate-[225deg]" />
      </summary>
      <div className="mx-3 border-t border-white/[.08] py-2.5 text-[12px]">
        {run.steps.length ? (
          <ol aria-label="Reported steps" className="scroll max-h-44 space-y-2 overflow-y-auto">
            {run.steps.map((step) => (
              <li key={step.id} className="flex min-w-0 items-start gap-2 leading-relaxed">
                <span aria-hidden="true" className={step.phase === "applied" ? "text-emerald-300" : step.phase === "unconfirmed" ? "text-app-muted" : "text-app-accent"}>
                  {step.phase === "applied" ? "✓" : "○"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-app-text">{STEP_LABELS[step.phase]}</p>
                  {step.paths.map((file) => <code key={file} className="block break-all text-[11px] text-app-muted">{file}</code>)}
                </div>
              </li>
            ))}
          </ol>
        ) : <p className="text-app-muted">{ongoing ? "Reported edits will appear here." : "No file edits reported."}</p>}
        {run.status === "stale" && <p className="mt-2 text-app-muted">{run.agent.name} hasn’t sent a recent update. The turn’s outcome is still unknown.</p>}
        {(count > 0 || showStop || stopRequested) && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[.08] pt-2.5">
            <span className="text-app-muted">{count > 0 ? `${count} ${count === 1 ? "file" : "files"} modified` : ""}</span>
            {showStop && <button type="button" className="rounded px-1.5 py-1 text-red-300 hover:text-red-200 disabled:opacity-50" disabled={stopping} onClick={() => void stop()}>{stopping ? "Requesting stop…" : "Stop agent"}</button>}
            {stopRequested && !stopAcknowledged && <p className="w-full text-app-muted">The agent receives the request on its next workspace call.</p>}
          </div>
        )}
        {error && <p role="alert" className="mt-2 text-red-300">{error}</p>}
      </div>
    </details>
  );
}
