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
    <div className="scroll mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-8 overflow-y-auto px-6 pb-10 pt-[8vh]">
      <div>
        <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-app-muted">Workspaces</p>
        <h1 className="mt-3 text-[clamp(2.2rem,4.4vw,3.6rem)] font-semibold leading-[1] tracking-[-0.035em]">Pick up where you left off.</h1>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel label={`Your workspaces · ${workspaces.length}`}>
          {workspaces.length === 0 && <p className="p-4 text-[13px] text-app-muted">No workspaces yet. Open one on the right.</p>}
          <ul className="divide-y divide-white/[.06]">
            {workspaces.map((w) => (
              <li key={w.id}>
                <Link to={`/w/${w.id}`} className="block px-5 py-4 transition hover:bg-white/[.05]">
                  <div className="flex items-baseline justify-between gap-4">
                    <span className="truncate text-[16px] font-medium tracking-[-0.01em]">{w.name}</span>
                    <span className="shrink-0 font-mono text-[10.5px] text-app-faint">
                      {w.counts.members} {w.counts.members === 1 ? "person" : "people"} · {w.counts.agents} agent{w.counts.agents === 1 ? "" : "s"}
                    </span>
                  </div>
                  {w.goal && <p className="mt-1 truncate text-[13px] text-app-muted">{w.goal}</p>}
                </Link>
              </li>
            ))}
          </ul>
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel label="New workspace" bodyClassName="p-4">
            <form onSubmit={create} className="space-y-2.5">
              <input className="field" placeholder="What are you working on?" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="field" placeholder="Goal (optional)" value={goal} onChange={(e) => setGoal(e.target.value)} />
              <button className="btn-go" disabled={!name.trim()}>Create</button>
            </form>
          </Panel>
          <Panel label="Join a teammate" bodyClassName="p-4">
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
