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
    <div className="mx-auto max-w-4xl px-6 py-14">
      <p className="eyebrow">Workspaces</p>
      <h1 className="mt-2 text-3xl font-semibold text-landing-ink">Pick up where you left off.</h1>

      <div className="mt-8 border border-landing-ink">
        {workspaces.length === 0 && (
          <p className="p-5 text-sm text-landing-ink2">No workspaces yet. Open one below.</p>
        )}
        {workspaces.map((w, i) => (
          <Link
            key={w.id}
            to={`/w/${w.id}`}
            className={`block px-5 py-4 transition-colors hover:bg-white ${
              i !== workspaces.length - 1 ? "border-b border-landing-ink/15" : ""
            }`}
          >
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <span className="font-medium text-landing-ink">{w.name}</span>
              <span className="font-mono text-xs text-landing-ink3">
                {w.counts.members} members · {w.counts.agents} agents · {w.counts.events} events
              </span>
            </div>
            {w.goal && <p className="mt-1 text-sm text-landing-ink2">{w.goal}</p>}
          </Link>
        ))}
      </div>

      <div className="mt-12 grid gap-px border border-landing-ink bg-landing-ink md:grid-cols-2">
        <form onSubmit={create} className="space-y-3 bg-landing-bg p-5">
          <h2 className="eyebrow">Open a workspace</h2>
          <input className="input" placeholder="Task name" value={name} onChange={(e) => setName(e.target.value)} />
          <input
            className="input"
            placeholder="Goal (optional)"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
          <button className="btn-primary">Create</button>
        </form>

        <form onSubmit={join} className="space-y-3 bg-landing-bg p-5">
          <h2 className="eyebrow">Join a teammate's workspace</h2>
          <input
            className="input font-mono text-xs"
            placeholder="Workspace ID"
            value={joinId}
            onChange={(e) => setJoinId(e.target.value)}
          />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button className="btn-ghost">Join</button>
        </form>
      </div>
    </div>
  );
}
