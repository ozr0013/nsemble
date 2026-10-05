import { useState } from "react";
import { api, type Proposal } from "../lib/api";
import Panel, { clock } from "./Panel";

/**
 * The approval gate. An agent's write sits here, visible and attributed,
 * until a human member approves or rejects it.
 */
export default function Proposals({
  workspaceId,
  proposals,
  onDecided,
  className = "",
}: {
  workspaceId: string;
  proposals: Proposal[];
  onDecided: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const pending = proposals.filter((p) => p.status === "pending");
  const settled = proposals.filter((p) => p.status !== "pending").slice(0, 8);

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
      label="Approval gate"
      className={className}
      right={pending.length > 0 ? <span className="pill-amber">{pending.length} waiting</span> : <span className="label">scope: read, propose</span>}
      bodyClassName="p-3"
    >
      {pending.length === 0 && (
        <p className="px-1 py-2 text-[12.5px] text-night-muted">Nothing waiting. Agent writes queue here before they touch shared state.</p>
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
                <p className="mt-0.5 font-mono text-[10.5px] text-night-faint">
                  {p.agent ? `${p.agent.name} · attached by ${p.agent.owner.name}` : "unknown agent"} · {clock(p.createdAt)}
                </p>
              </div>
              <span className="pill shrink-0">{p.action.kind.replace("doc.", "")} → {p.action.docKey ?? "notes"}</span>
            </div>
            {p.rationale && <p className="mt-2 text-[12.5px] leading-snug text-night-muted">{p.rationale}</p>}
            <pre
              onClick={() => setOpen(open === p.id ? null : p.id)}
              className={`mono-block scroll mt-2 cursor-pointer whitespace-pre-wrap ${open === p.id ? "max-h-72 overflow-auto" : "max-h-20 overflow-hidden"}`}
              title="Click to expand"
            >
              {p.action.content}
            </pre>
            <div className="mt-2.5 flex gap-2">
              <button className="btn-go" disabled={busy === p.id} onClick={() => decide(p.id, "approve")}>✓ Approve</button>
              <button className="btn-quiet" disabled={busy === p.id} onClick={() => decide(p.id, "reject")}>✕ Reject</button>
            </div>
          </div>
        ))}
      </div>

      {settled.length > 0 && (
        <div className="mt-3 px-1">
          <div className="label mb-1">Decided</div>
          <ul className="divide-y divide-white/[.04]">
            {settled.map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-3 py-1 text-[12px]">
                <span className="truncate text-night-muted">{p.title}</span>
                <span className={`shrink-0 font-mono text-[10.5px] ${p.status === "approved" ? "text-landing-accent-light" : "text-red-400"}`}>
                  {p.status}{p.decidedBy ? ` · ${p.decidedBy.name}` : ""}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
