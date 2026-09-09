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
  const [editing, setEditing] = useState(false);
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
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card p-5 sm:p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="eyebrow">Master agent</h2>
          <p className="mt-1 text-sm text-landing-ink2">The plan for this session, and what's actually queued.</p>
        </div>
        <span className="shrink-0 font-mono text-xs text-landing-ink3">
          {agents.length} agent{agents.length === 1 ? "" : "s"} attached
        </span>
      </div>

      <div className="mt-4">
        {editing ? (
          <>
            <textarea
              autoFocus
              className="input min-h-[84px] resize-y"
              placeholder="Break the goal into steps the team and its agents should hit…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={3}
            />
            <div className="mt-2 flex gap-2">
              <button className="btn-primary text-xs" disabled={saving} onClick={savePlan}>
                {saving ? "Saving…" : "Save plan"}
              </button>
              <button
                className="btn-ghost text-xs"
                onClick={() => {
                  setDraft(plan);
                  setEditing(false);
                }}
              >
                Cancel
              </button>
            </div>
          </>
        ) : plan ? (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="-mx-3 block w-[calc(100%+1.5rem)] px-3 py-2 text-left text-sm leading-relaxed
              text-landing-ink transition-colors hover:bg-landing-bg"
          >
            <span className="whitespace-pre-wrap">{plan}</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="text-sm text-landing-ink3 hover:text-landing-ink2"
          >
            + Add a plan for this session
          </button>
        )}
      </div>

      {conflicts.length > 0 && (
        <div className="mt-4 space-y-2">
          {conflicts.map((c) => {
            const names = [...new Set(c.proposals.map((p) => p.agent!.name))];
            return (
              <div key={c.docKey} className="border border-red-500/40 bg-red-50 p-3">
                <p className="text-sm text-red-700">
                  <span className="font-medium">{names.join(" and ")}</span> both have pending changes to{" "}
                  <code className="rounded bg-white px-1 py-0.5 text-xs">{c.docKey}</code> — approving one may
                  overwrite the other's intent.
                </p>
                <p className="mt-1.5 flex items-center gap-1 text-xs text-red-700/70">
                  🔔 would notify <span className="font-mono">#workspace-alerts</span>
                  <span className="text-red-700/50">(Slack not connected — demo only)</span>
                </p>
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-4">
        <div className="eyebrow mb-1.5">Next steps {pending.length > 0 && `(${pending.length})`}</div>
        {pending.length === 0 && (
          <p className="text-sm text-landing-ink3">Nothing queued. Steps show up here as agents propose changes.</p>
        )}
        <ul className="space-y-1.5">
          {pending.map((p) => (
            <li
              key={p.id}
              className={`flex items-center justify-between gap-3 px-2.5 py-1.5 text-sm ${
                conflictedProposalIds.has(p.id) ? "border border-red-500/40 bg-red-50" : "bg-landing-bg"
              }`}
            >
              <span className="min-w-0 truncate">
                {p.agent && <span className="agent-dot" />}
                {p.agent && <span className="font-medium text-landing-ink">{p.agent.name}</span>}
                <span className="text-landing-ink3"> → </span>
                <span className="text-landing-ink">{p.title}</span>
              </span>
              <code className="shrink-0 border border-landing-ink/12 bg-white px-1.5 py-0.5 text-[10px] text-landing-ink3">
                {p.action.docKey ?? "notes"}
              </code>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
