import { useState } from "react";
import { api, type Proposal } from "../lib/api";

/**
 * The approval gate. An agent's write sits here, visible and attributed,
 * until a human member approves or rejects it.
 */
export default function Proposals({
  workspaceId,
  proposals,
  onDecided,
}: {
  workspaceId: string;
  proposals: Proposal[];
  onDecided: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const pending = proposals.filter((p) => p.status === "pending");
  const settled = proposals.filter((p) => p.status !== "pending").slice(0, 6);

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
    <div className="card flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-landing-ink/12 px-4 py-2.5">
        <h2 className="eyebrow">Approval gate</h2>
        {pending.length > 0 && (
          <span className="border border-amber-600/40 bg-amber-50 px-2 py-0.5 font-mono text-[11px] uppercase text-amber-700">
            {pending.length} waiting
          </span>
        )}
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {pending.length === 0 && (
          <p className="text-sm text-landing-ink3">
            Nothing waiting. Agent writes queue here before they touch shared state.
          </p>
        )}

        {pending.map((p) => (
          <div key={p.id} className="border border-amber-500/40 bg-amber-50/60 p-3">
            <div className="text-sm font-medium text-landing-ink">
              {p.agent && <span className="agent-dot" />}
              {p.title}
            </div>
            <div className="mt-0.5 text-xs text-landing-ink3">
              {p.agent ? `${p.agent.name} · attached by ${p.agent.owner.name}` : "unknown agent"}
            </div>
            {p.rationale && <p className="mt-2 text-sm text-landing-ink2">{p.rationale}</p>}
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap border border-landing-ink/12 bg-white p-2 font-mono text-xs text-landing-ink2">
              {p.action.kind} → {p.action.docKey ?? "notes"}
              {"\n\n"}
              {p.action.content}
            </pre>
            <div className="mt-3 flex gap-2">
              <button className="btn-primary" disabled={busy === p.id} onClick={() => decide(p.id, "approve")}>
                Approve
              </button>
              <button className="btn-ghost" disabled={busy === p.id} onClick={() => decide(p.id, "reject")}>
                Reject
              </button>
            </div>
          </div>
        ))}

        {settled.length > 0 && (
          <div className="pt-2">
            <div className="eyebrow mb-1">Decided</div>
            {settled.map((p) => (
              <div key={p.id} className="flex items-baseline justify-between gap-3 py-1 text-xs">
                <span className="truncate text-landing-ink2">{p.title}</span>
                <span className={p.status === "approved" ? "shrink-0 text-emerald-600" : "shrink-0 text-red-600"}>
                  {p.status}
                  {p.decidedBy ? ` · ${p.decidedBy.name}` : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
