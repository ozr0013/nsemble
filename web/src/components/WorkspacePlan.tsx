import { useEffect, useRef, useState } from "react";
import { api, type AgentInfo } from "../lib/api";
import { reveal } from "../lib/reveal";
import Panel from "./Panel";

/**
 * The workspace's plan: human-edited, read by every attached agent through
 * wam_context. What is pending, and any collisions, live in the review panel.
 */
export default function WorkspacePlan({
  workspaceId,
  plan,
  agents,
  onPlanSaved,
  editRequest,
}: {
  workspaceId: string;
  plan: string;
  agents: AgentInfo[];
  onPlanSaved: () => void;
  /** Changes each time Get started asks to set the plan: opens the editor and goes to it. */
  editRequest?: number;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(plan);
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const pendingReveal = useRef(false);

  // Only on a new request: reads the plan, and whether it's already being edited, as they are then.
  useEffect(() => {
    if (!editRequest) return;
    pendingReveal.current = true;
    if (!editing) {
      setDraft(plan);
      setEditing(true);
    }
  }, [editRequest]);

  // Runs in the same commit when the editor was already open, otherwise once it opens.
  useEffect(() => {
    if (!editing || !pendingReveal.current) return;
    pendingReveal.current = false;
    reveal(box.current);
  }, [editing, editRequest]);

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
      className="shrink-0"
      right={<span className="font-mono text-[10.5px] text-app-faint">{agents.length} agent{agents.length === 1 ? "" : "s"} read this</span>}
      bodyClassName="p-3"
    >
      {editing ? (
        <>
          <textarea
            ref={box}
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
    </Panel>
  );
}
