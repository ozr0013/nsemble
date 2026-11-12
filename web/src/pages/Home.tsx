import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, type WorkspaceSummary } from "../lib/api";
import Panel from "../components/Panel";
import { DeleteWorkspaceDialog } from "../components/ConfirmDialog";

export default function Home() {
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [joinId, setJoinId] = useState("");
  const [error, setError] = useState("");
  const [createError, setCreateError] = useState("");
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<WorkspaceSummary | null>(null);
  // Set by a page that sent us here, e.g. after a workspace was deleted.
  const notice = (useLocation().state as { notice?: string } | null)?.notice;

  const load = () => api.workspaces().then(({ workspaces }) => setWorkspaces(workspaces));
  useEffect(() => { void load().catch((err) => setCreateError(err.message)); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true); setCreateError("");
    try {
      const { workspace } = await api.createWorkspace(name.trim(), goal.trim());
      navigate(`/w/${workspace.id}`);
    } catch (err) { setCreateError((err as Error).message); }
    finally { setBusy(false); }
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.joinWorkspace(joinId.trim());
      navigate(`/w/${joinId.trim()}`);
    } catch (err) { setError((err as Error).message); }
  }

  return (
    <div className="scroll mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-7 overflow-y-auto px-6 py-10">
      <div>
        <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Your workspaces</h1>
        <p className="mt-2 text-[14px] text-app-muted">Open a workspace to continue with your team and agents.</p>
        {notice && <p role="status" className="mt-3 text-[13px] text-app-text">{notice}</p>}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel label={`${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"}`}>
          {workspaces.length === 0 && <p className="p-5 text-[13px] text-app-muted">Your workspaces will appear here. Create one to get started.</p>}
          <ul className="divide-y divide-app-line/[.08]">
            {workspaces.map((w) => (
              // The highlight and `group` are on the row, not the link, so they
              // hold while the pointer is on the delete button beside the link.
              <li key={w.id} className="group relative transition hover:bg-app-line/[.04]">
                <Link to={`/w/${w.id}`} className="flex items-start gap-4 py-6 pl-5 pr-14">
                  <span aria-hidden="true" className="ink-tile grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-app-line/10 bg-app-line/[.04] text-app-muted transition group-hover:border-app-accent/30 group-hover:bg-app-accent/10 group-hover:text-app-accent">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z" /></svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[17px] font-medium tracking-[-0.02em] group-hover:text-app-text">{w.name}</h2>
                    {w.goal && <p className="mt-1.5 text-[13px] leading-relaxed text-app-muted">{w.goal}</p>}
                    <p className="mt-3 text-[12px] text-app-muted">{w.counts.members} {w.counts.members === 1 ? "person" : "people"} <span aria-hidden="true" className="mx-1.5 text-app-faint">·</span> {w.counts.agents} agent{w.counts.agents === 1 ? "" : "s"}</p>
                    <span className="mt-4 inline-flex items-center gap-2 text-[13px] font-medium text-app-text group-hover:text-app-accent">Open workspace <span aria-hidden="true">→</span></span>
                  </div>
                </Link>
                {w.role === "owner" && (
                  <button
                    onClick={() => setDeleting(w)}
                    aria-label={`Delete ${w.name}`}
                    title="Delete workspace"
                    className="absolute right-4 top-5 grid h-7 w-7 place-items-center rounded-full text-[11px] text-app-faint opacity-0 transition hover:bg-app-line/[.08] hover:text-app-danger focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Panel>
        <div className="flex flex-col gap-5">
          <Panel label="Create a workspace" bodyClassName="p-5">
            <p className="mb-4 text-[12.5px] leading-relaxed text-app-muted">Give your team a shared place to work on one goal.</p>
            <form onSubmit={create} className="space-y-4">
              <label className="block text-[12px] text-app-muted">Workspace name
                <input className="field mt-1.5" placeholder="e.g. Website redesign" value={name} onChange={(e) => setName(e.target.value)} required />
              </label>
              <label className="block text-[12px] text-app-muted">Goal <span className="text-app-faint">(optional)</span>
                <input className="field mt-1.5" placeholder="What should you achieve?" value={goal} onChange={(e) => setGoal(e.target.value)} />
              </label>
              {createError && <p role="alert" className="text-[12px] text-app-danger">{createError}</p>}
              <button className="btn-go w-full py-2.5" disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create workspace"}<span aria-hidden="true">→</span></button>
            </form>
          </Panel>
          <details className="matte rounded-xl border border-app-line/10 bg-app-surface/60 p-4">
            <summary className="cursor-pointer text-[13px] font-medium text-app-text">Join an existing workspace</summary>
            <p className="mt-3 text-[12px] leading-relaxed text-app-muted">Ask a teammate to copy the workspace ID from their workspace.</p>
            <form onSubmit={join} className="mt-3 space-y-3">
              <label className="block text-[12px] text-app-muted">Workspace ID
                <input className="field mt-1.5 font-mono text-[12px]" placeholder="Paste the workspace ID" value={joinId} onChange={(e) => setJoinId(e.target.value)} required />
              </label>
              {error && <p role="alert" className="text-[12px] text-app-danger">{error}</p>}
              <button className="btn-quiet" disabled={!joinId.trim()}>Join workspace</button>
            </form>
          </details>
        </div>
      </div>

      {deleting && (
        <DeleteWorkspaceDialog
          name={deleting.name}
          members={deleting.counts.members}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await api.deleteWorkspace(deleting.id);
            setDeleting(null);
            await load();
          }}
        />
      )}
    </div>
  );
}
