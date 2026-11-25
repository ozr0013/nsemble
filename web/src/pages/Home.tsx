import { useCallback, useEffect, useId, useRef, useState, type FormEventHandler, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { api, inviteToken, type WorkspaceSummary } from "../lib/api";
import Panel from "../components/Panel";
import { DeleteWorkspaceDialog } from "../components/ConfirmDialog";

type Action = "create" | "join";

function WorkspaceAction({ label, icon, open, onToggle, onSubmit, submitLabel, submitDisabled, pending, children }: {
  label: string;
  icon: string;
  open: boolean;
  onToggle: () => void;
  onSubmit: FormEventHandler<HTMLFormElement>;
  submitLabel: string;
  submitDisabled: boolean;
  pending: boolean;
  children: ReactNode;
}) {
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);

  function cancel() {
    onToggle();
    trigger.current?.focus();
  }

  return (
    <div>
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left text-[13px] font-medium text-app-text transition-colors hover:bg-white/[.06] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-app-accent aria-expanded:bg-white/[.04]"
      >
        <svg aria-hidden="true" className="h-4 w-4 shrink-0 text-app-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d={icon} />
        </svg>
        <span className="flex-1">{label}</span>
        <svg aria-hidden="true" className={`h-4 w-4 shrink-0 text-app-muted motion-safe:transition-transform ${open ? "rotate-180" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div id={panelId} hidden={!open} className="px-4 pb-4 pt-3">
        <form onSubmit={onSubmit} className="flex flex-col gap-3">
          {children}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-quiet" onClick={cancel} disabled={pending}>Cancel</button>
            <button type="submit" className="btn-go" disabled={submitDisabled}>{submitLabel}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [name, setName] = useState("");
  const [invite, setInvite] = useState("");
  const [listError, setListError] = useState("");
  const [joinError, setJoinError] = useState("");
  const [createError, setCreateError] = useState("");
  const [openAction, setOpenAction] = useState<Action | null>(null);
  const [pendingAction, setPendingAction] = useState<Action | null>(null);
  const [deleting, setDeleting] = useState<WorkspaceSummary | null>(null);
  // Set by a page that sent us here, e.g. after a workspace was deleted.
  const notice = (useLocation().state as { notice?: string } | null)?.notice;

  const load = useCallback(async () => {
    try {
      const { workspaces } = await api.workspaces();
      setWorkspaces(workspaces);
      setListError("");
    } catch (err) {
      setListError((err as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  function toggleAction(action: Action) {
    setOpenAction((current) => current === action ? null : action);
  }

  async function create(e: React.FormEvent) {
    e.preventDefault();
    const workspaceName = name.trim();
    if (!workspaceName || pendingAction) return;
    setPendingAction("create");
    setCreateError("");
    try {
      const { workspace } = await api.createWorkspace(workspaceName, "");
      navigate(`/w/${workspace.id}`);
    } catch (err) { setCreateError((err as Error).message); }
    finally { setPendingAction(null); }
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!invite.trim() || pendingAction) return;
    setPendingAction("join");
    setJoinError("");
    try {
      const { workspaceId } = await api.acceptInvite(inviteToken(invite));
      navigate(`/w/${workspaceId}`);
    } catch (err) { setJoinError((err as Error).message); }
    finally { setPendingAction(null); }
  }

  return (
    <div className="scroll mx-auto flex min-h-0 w-full max-w-6xl flex-1 flex-col gap-7 overflow-y-auto px-6 py-10">
      <div>
        <h1 className="text-[30px] font-semibold tracking-[-0.03em]">Your workspaces</h1>
        <p className="mt-2 text-[14px] text-app-muted">Open a workspace to continue with your team and agents.</p>
        {notice && <p role="status" className="mt-3 text-[13px] text-app-text">{notice}</p>}
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Panel label={listError ? "Workspaces" : `${workspaces.length} workspace${workspaces.length === 1 ? "" : "s"}`}>
          {listError && <p role="alert" className="p-5 text-[13px] text-red-300">Couldn’t load workspaces. {listError}</p>}
          {!listError && workspaces.length === 0 && <p className="p-5 text-[13px] text-app-muted">Your workspaces will appear here. Create one to get started.</p>}
          <ul className="divide-y divide-white/[.08]">
            {workspaces.map((w) => (
              // The highlight and `group` are on the row, not the link, so they
              // hold while the pointer is on the delete button beside the link.
              <li key={w.id} className="group relative transition hover:bg-white/[.05]">
                <Link to={`/w/${w.id}`} className="flex items-start gap-4 py-6 pl-5 pr-14">
                  <span aria-hidden="true" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 bg-white/[.04] text-app-muted">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10H3Z" /></svg>
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-[17px] font-medium tracking-[-0.02em] group-hover:text-white">{w.name}</h2>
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
                    className="absolute right-4 top-5 grid h-7 w-7 place-items-center rounded-full text-[11px] text-app-faint opacity-0 transition hover:bg-white/[.08] hover:text-red-300 focus-visible:opacity-100 group-hover:opacity-100"
                  >
                    ✕
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Panel>
        <div className="divide-y divide-white/10 overflow-hidden rounded-xl border border-white/10 bg-app-surface/60">
          <WorkspaceAction
            label="Create a workspace"
            icon="M12 5v14M5 12h14"
            open={openAction === "create"}
            onToggle={() => toggleAction("create")}
            onSubmit={create}
            submitLabel={pendingAction === "create" ? "Creating…" : "Create workspace"}
            submitDisabled={pendingAction !== null || !name.trim()}
            pending={pendingAction === "create"}
          >
            <label className="block text-[12px] text-app-muted">Workspace name
              <input className="field mt-1.5" placeholder="e.g. Website redesign" value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            {createError && <p role="alert" className="text-[12px] text-red-300">{createError}</p>}
          </WorkspaceAction>
          <WorkspaceAction
            label="Join a workspace"
            icon="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7m2.2 5.8a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"
            open={openAction === "join"}
            onToggle={() => toggleAction("join")}
            onSubmit={join}
            submitLabel={pendingAction === "join" ? "Joining…" : "Join workspace"}
            submitDisabled={pendingAction !== null || !invite.trim()}
            pending={pendingAction === "join"}
          >
            <label className="block text-[12px] text-app-muted">Invite link
              <input className="field mt-1.5 font-mono text-[12px]" placeholder="Paste the invite link" value={invite} onChange={(e) => setInvite(e.target.value)} required />
            </label>
            {joinError && <p role="alert" className="text-[12px] text-red-300">{joinError}</p>}
          </WorkspaceAction>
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
