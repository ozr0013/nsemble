import { useState } from "react";
import { api, type AgentInfo, type Proposal } from "../lib/api";
import { detectConflicts } from "../lib/conflicts";

/**
 * The workspace's plan, kept honest: not an AI that invents steps, just a
 * human-edited plan plus a real rollup of what's actually pending — and a
 * flag when two agents' pending proposals would step on each other.
 */
export default function MasterAgent({
  workspaceId,
  plan,
  proposals,
  agents,
  onPlanSaved,
}: {
  workspaceId: string;
  plan: string;
  proposals: Proposal[];
  agents: AgentInfo[];
  onPlanSaved: () => void;
}) {
  const [draft, setDraft] = useState(plan);
  const [saving, setSaving] = useState(false);

  const pending = proposals
    .filter((p) => p.status === "pending")
    .slice()
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const conflicts = detectConflicts(proposals);
  const conflictedProposalIds = new Set(conflicts.flatMap((c) => c.proposals.map((p) => p.id)));

  async function savePlan() {
    setSaving(true);
    try {
      await api.setPlan(workspaceId, draft);
      onPlanSaved();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">Master agent</h2>
        <span className="text-xs text-neutral-500">
          {agents.length} agent{agents.length === 1 ? "" : "s"} attached
        </span>
      </div>
      <p className="mt-0.5 text-xs text-neutral-500">
        The plan for this session, and a live rollup of what's actually queued — not an AI guessing, just what's true
        right now.
      </p>

      <textarea
        className="input mt-3 min-h-[84px] resize-y"
        placeholder="Break the goal into steps the team and its agents should hit…"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        rows={3}
      />
      {draft !== plan && (
        <div className="mt-2 flex gap-2">
          <button className="btn-primary text-xs" disabled={saving} onClick={savePlan}>
            {saving ? "Saving…" : "Save plan"}
          </button>
          <button className="btn-ghost text-xs" onClick={() => setDraft(plan)}>
            Discard
          </button>
        </div>
      )}

      {conflicts.length > 0 && (
        <div className="mt-4 space-y-2">
          {conflicts.map((c) => {
            const names = [...new Set(c.proposals.map((p) => p.agent!.name))];
            return (
              <div key={c.docKey} className="rounded-lg border border-red-500/30 bg-red-500/5 p-3">
                <p className="text-sm text-red-300">
                  <span className="font-medium">{names.join(" and ")}</span> both have pending changes to{" "}
                  <code className="rounded bg-neutral-900 px-1 py-0.5 text-xs">{c.docKey}</code> — approving one may
                  overwrite the other's intent.
                </p>
                <p className="mt-1.5 flex items-center gap-1 text-xs text-neutral-500">
                  🔔 would notify <span className="font-mono">#workspace-alerts</span>
                  <span className="text-neutral-600">(Slack not connected — demo only)</span>
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-4">
        <div className="mb-1.5 text-xs uppercase tracking-wide text-neutral-600">
          Next steps {pending.length > 0 && `(${pending.length})`}
        </div>
        {pending.length === 0 && (
          <p className="text-sm text-neutral-500">Nothing queued. Steps show up here as agents propose changes.</p>
        )}
        <ul className="space-y-1.5">
          {pending.map((p) => (
            <li
              key={p.id}
              className={`flex items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-sm ${
                conflictedProposalIds.has(p.id) ? "bg-red-500/5 ring-1 ring-red-500/20" : "bg-neutral-900/60"
              }`}
            >
              <span className="min-w-0 truncate">
                {p.agent && <span className="text-fuchsia-300">{p.agent.name}</span>}
                <span className="text-neutral-400"> → </span>
                <span className="text-neutral-200">{p.title}</span>
              </span>
              <code className="shrink-0 rounded bg-neutral-900 px-1.5 py-0.5 text-[10px] text-neutral-500">
                {p.action.docKey ?? "notes"}
              </code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
