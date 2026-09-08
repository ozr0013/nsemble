import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type WorkspaceSummary } from "../lib/api";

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
    <div className="mx-auto max-w-4xl px-6 py-10">
      <h1 className="text-lg font-semibold">Workspaces</h1>

      <div className="mt-4 space-y-2">
        {workspaces.length === 0 && (
          <p className="text-sm text-neutral-500">No workspaces yet. Open one below.</p>
        )}
        {workspaces.map((w) => (
          <Link key={w.id} to={`/w/${w.id}`} className="card block px-4 py-3 hover:border-neutral-700">
            <div className="flex items-baseline justify-between">
              <span className="font-medium">{w.name}</span>
              <span className="text-xs text-neutral-500">
                {w.counts.members} members · {w.counts.agents} agents · {w.counts.events} events
              </span>
            </div>
            {w.goal && <p className="mt-1 text-sm text-neutral-400">{w.goal}</p>}
          </Link>
        ))}
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2">
        <form onSubmit={create} className="card space-y-3 p-4">
          <h2 className="text-sm font-semibold">Open a workspace</h2>
          <input className="input" placeholder="Task name" value={name} onChange={(e) => setName(e.target.value)} />
          <input
            className="input"
            placeholder="Goal (optional)"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <button className="btn-primary">Create</button>
        </form>

        <form onSubmit={join} className="card space-y-3 p-4">
          <h2 className="text-sm font-semibold">Join a teammate's workspace</h2>
          <input
            className="input font-mono text-xs"
            placeholder="Workspace ID"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value)}
          />
          {error && <p className="text-sm text-red-400">{error}</p>}
          <button className="btn-ghost">Join</button>
        </form>
      </div>
    </div>
  );
}
