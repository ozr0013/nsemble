import { useState } from "react";
import { api, type AgentInfo, type Proposal } from "../lib/api";
import { detectConflicts } from "../lib/conflicts";
import Panel from "./Panel";

/**
 * The workspace's plan, kept honest: not an AI that invents steps, just a
 * human-edited plan plus a real rollup of what's actually pending, and a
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

  const pending = proposals.filter((p) => p.status === "pending").slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const conflicts = detectConflicts(proposals);
  const conflicted = new Set(conflicts.flatMap((c) => c.proposals.map((p) => p.id)));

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
    <Panel
      label="Plan"
      className="flex-1"
      right={<span className="font-mono text-[10.5px] text-night-faint">{agents.length} agent{agents.length === 1 ? "" : "s"} read this</span>}
      bodyClassName="p-3"
    >
      {editing ? (
        <>
          <textarea
            autoFocus
            className="field min-h-[7rem]"
            placeholder="Break the goal into steps the team and its agents should hit…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <div className="mt-2 flex gap-2">
            <button className="btn-go" disabled={saving} onClick={savePlan}>{saving ? "Saving…" : "Save plan"}</button>
            <button className="btn-quiet" onClick={() => { setDraft(plan); setEditing(false); }}>Cancel</button>
          </div>
        </>
      ) : plan ? (
        <button
          type="button"
          onClick={() => { setDraft(plan); setEditing(true); }}
          className="block w-full rounded-lg px-2 py-1.5 text-left text-[13px] leading-relaxed transition hover:bg-white/[.04]"
        >
          <span className="whitespace-pre-wrap">{plan}</span>
        </button>
      ) : (
        <button type="button" onClick={() => setEditing(true)} className="btn-link px-2 py-1.5">+ Add a plan for this session</button>
      )}

      {conflicts.length > 0 && (
        <div className="mt-3 space-y-2">
          {conflicts.map((c) => {
            const names = [...new Set(c.proposals.map((p) => p.agent!.name))];
            return (
              <div key={c.docKey} className="rounded-lg bg-red-500/10 p-2.5 text-[12px] leading-snug text-red-300 ring-1 ring-red-500/30">
                <span className="font-medium">{names.join(" and ")}</span> both have pending changes to <code className="font-mono">{c.docKey}</code>. Approving one may overwrite the other's intent.
              </div>
            );
          })}
        </div>
      )}

      <div className="mt-4">
        <div className="label mb-1.5">Next steps{pending.length > 0 && ` · ${pending.length}`}</div>
        {pending.length === 0 && <p className="px-1 text-[12.5px] text-night-muted">Nothing queued. Steps show up here as agents propose changes.</p>}
        <ul className="space-y-1">
          {pending.map((p) => (
            <li
              key={p.id}
              className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[12.5px] ${conflicted.has(p.id) ? "bg-red-500/10 ring-1 ring-red-500/30" : "bg-white/[.04]"}`}
            >
              <span className="min-w-0 truncate">
                {p.agent && <span className="agent-dot-dark" />}
                {p.agent && <span className="font-medium">{p.agent.name}</span>}
                <span className="text-night-faint"> → </span>
                <span className="text-night-muted">{p.title}</span>
              </span>
              <span className="pill shrink-0">{p.action.docKey ?? "notes"}</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}
