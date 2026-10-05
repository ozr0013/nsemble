import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type WorkspaceSummary } from "../lib/api";
import Panel from "../components/Panel";

export default function Home() {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[]>([]);
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const [joinId, setJoinId] = useState("");
  const [error, setError] = useState("");

  const load = () => api.workspaces().then(({ workspaces }) => setWorkspaces(workspaces));
  useEffect(() => {
    void load();
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    await api.createWorkspace(name.trim(), goal.trim());
    setName("");
    setGoal("");
    await load();
  }

  async function join(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api.joinWorkspace(joinId.trim());
      setJoinId("");
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-4 px-6 py-6">
      <div className="flex items-end justify-between">
        <div>
          <p className="label">Workspaces</p>
          <h1 className="mt-1.5 text-[26px] font-semibold leading-none tracking-[-0.02em]">Pick up where you left off.</h1>
        </div>
        <span className="font-mono text-[11px] text-night-faint">{workspaces.length} open</span>
      </div>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel label="Your workspaces" className="min-h-[16rem]">
          {workspaces.length === 0 && <p className="p-4 text-[13px] text-night-muted">No workspaces yet. Open one on the right.</p>}
          <ul className="divide-y divide-white/[.06]">
            {workspaces.map((w) => (
              <li key={w.id}>
                <Link to={`/w/${w.id}`} className="block px-4 py-3 transition hover:bg-white/[.04]">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="truncate text-[14px] font-medium">{w.name}</span>
                    <span className="shrink-0 font-mono text-[10.5px] text-night-faint">
                      {w.counts.members} people · {w.counts.agents} agents · {w.counts.events} events
                    </span>
                  </div>
                  {w.goal && <p className="mt-0.5 truncate text-[12.5px] text-night-muted">{w.goal}</p>}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel label="Open a workspace" bodyClassName="p-4">
            <form onSubmit={create} className="space-y-2.5">
              <input className="field" placeholder="Task name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="field" placeholder="Goal (optional)" value={goal} onChange={(e) => setGoal(e.target.value)} />
              <button className="btn-go" disabled={!name.trim()}>Create</button>
            </form>
          </Panel>
          <Panel label="Join a teammate's workspace" bodyClassName="p-4">
            <form onSubmit={join} className="space-y-2.5">
              <input className="field font-mono text-[12px]" placeholder="Workspace ID" value={joinId} onChange={(e) => setJoinId(e.target.value)} />
              {error && <p className="text-[12.5px] text-red-400">{error}</p>}
              <button className="btn-quiet" disabled={!joinId.trim()}>Join</button>
            </form>
          </Panel>
        </div>
      </div>
    </div>
  );
}
