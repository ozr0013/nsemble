import { useState } from "react";
import { api, type Proposal } from "../lib/api";
import { detectConflicts } from "../lib/conflicts";
import Panel, { clock } from "./Panel";

/** "<agent> · for <owner>", so every card says who is asking and on whose behalf. */
function attribution(p: Proposal) {
  return p.agent ? `${p.agent.name} · for ${p.agent.owner.name}` : "unknown agent";
}

/**
 * The approval gate. An agent's write sits here, visible and attributed,
 * until a human member approves or rejects it. Proposals from different
 * agents that touch the same doc are flagged, since the order matters.
 */
export default function Proposals({
  workspaceId,
  proposals,
  onDecided,
  className = "",
  history = true,
  compact = false,
  readOnly = false,
}: {
  workspaceId: string;
  proposals: Proposal[];
  onDecided: () => void;
  className?: string;
  /** Show recently decided proposals under the pending ones. */
  history?: boolean;
  compact?: boolean;
  /** Viewers can see what's waiting but not decide it. */
  readOnly?: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const pending = proposals.filter((p) => p.status === "pending");
  const settled = history ? proposals.filter((p) => p.status !== "pending").slice(0, 8) : [];
  const conflicts = detectConflicts(proposals);

  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(id);
    try {
      if (decision === "approve") await api.approve(workspaceId, id);
      else await api.reject(workspaceId, id);
      onDecided();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Panel
      label="Needs your review"
      className={className}
      right={pending.length > 0 ? <span className="pill-amber">{pending.length} waiting</span> : undefined}
      bodyClassName="p-3"
    >
      {conflicts.map((c) => {
        const names = [...new Set(c.proposals.map((p) => p.agent!.name))];
        const who = names.length > 2 ? `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}` : names.join(" and ");
        const rewrite = c.proposals.find((p) => p.action.kind === "doc.replace");
        return (
          <p key={c.docKey} className="mb-2.5 rounded-lg bg-amber-400/10 p-2.5 text-[12px] leading-snug text-amber-200 ring-1 ring-amber-400/30">
            <span className="font-medium">{who}</span> {names.length > 2 ? "all" : "both"} want to change{" "}
            <code className="font-mono">{c.docKey}</code>.{" "}
            {rewrite
              ? `${rewrite.agent!.name}'s rewrite would replace the whole doc, including the other change if approved after it.`
              : "Approving both applies both, in order."}
          </p>
        );
      })}

      {pending.length === 0 && (
        <p className="px-1 py-2 text-[12.5px] text-app-muted">Nothing waiting. Agent writes queue here before they touch shared state.</p>
      )}

      <div className="space-y-2.5">
        {pending.map((p) => (
          <div key={p.id} className="rounded-xl bg-white/[.04] p-3 ring-1 ring-amber-400/20">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[13.5px] font-medium leading-snug">
                  {p.agent && <span className="agent-dot-dark" />}
                  {p.title}
                </p>
                <p className="mt-0.5 font-mono text-[10.5px] text-app-faint">
                  {attribution(p)} · {clock(p.createdAt)}
                </p>
              </div>
              {!compact && <span className="pill shrink-0">{p.action.kind === "doc.replace" ? "rewrites" : "adds to"} {p.action.docKey ?? "notes"}</span>}
            </div>
            {compact && <button className="mt-2 text-[12px] text-app-muted hover:text-app-text" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>{open === p.id ? "Hide proposed change ▴" : "View proposed change ▾"}</button>}
            {(!compact || open === p.id) && <>
            {p.rationale && <p className="mt-2 text-[12.5px] leading-relaxed text-app-muted">{p.rationale}</p>}
            <pre
              onClick={() => setOpen(open === p.id ? null : p.id)}
              className={`mono-block scroll mt-2 cursor-pointer whitespace-pre-wrap ${open === p.id ? "max-h-72 overflow-auto" : "max-h-20 overflow-hidden"}`}
              title="Click to expand"
            >
              {p.action.content}
            </pre>
            </>}
            {!readOnly && <div className="mt-2.5 flex gap-2">
              <button className="btn-go" disabled={busy === p.id} onClick={() => decide(p.id, "approve")}>✓ Approve</button>
              <button className="btn-quiet" disabled={busy === p.id} onClick={() => decide(p.id, "reject")}>✕ Reject</button>
            </div>}
          </div>
        ))}
      </div>

      {settled.length > 0 && (
        <div className="mt-3 px-1">
          <div className="label mb-1">Decided</div>
          <ul className="divide-y divide-white/[.04]">
            {settled.map((p) => (
              <li key={p.id} className="py-1 text-[12px]">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="truncate text-app-muted">{p.title}</span>
                  <span className={`shrink-0 font-mono text-[10.5px] ${p.status === "approved" ? "text-app-accent" : "text-app-faint"}`}>
                    {p.status}{p.decidedBy ? ` by ${p.decidedBy.name}` : ""}
                  </span>
                </div>
                <p className="truncate font-mono text-[10.5px] text-app-faint">{attribution(p)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
