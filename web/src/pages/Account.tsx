import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type User, type WorkspaceSummary } from "../lib/api";
import Panel from "../components/Panel";
import ConfirmDialog from "../components/ConfirmDialog";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The signed-in account, and the way to delete it. What deletion does is
 * spelled out with this user's own numbers before the password is asked for.
 * The rules live in `deleteAccount` (server/src/lib/deletion.ts).
 */
export default function Account({ me, onDeleted }: { me: User; onDeleted: () => void }) {
  const [workspaces, setWorkspaces] = useState<WorkspaceSummary[] | null>(null);
  const [password, setPassword] = useState("");
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    api
      .workspaces()
      .then(({ workspaces }) => setWorkspaces(workspaces))
      .catch(() => setWorkspaces([]));
  }, []);

  const solo = workspaces?.filter((w) => w.counts.members === 1).length ?? 0;
  const shared = workspaces?.filter((w) => w.counts.members > 1) ?? [];
  const handedOn = shared.filter((w) => w.role === "owner").length;

  return (
    <div className="scroll mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-8 overflow-y-auto px-6 pb-10 pt-[8vh]">
      <div>
        <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-app-muted">Account</p>
        <h1 className="mt-3 text-[clamp(2.2rem,4.4vw,3.6rem)] font-semibold leading-[1] tracking-[-0.035em]">{me.name}</h1>
        <p className="mt-3 text-[14px] text-app-muted">{me.email}</p>
      </div>

      <Panel label="Delete account" bodyClassName="p-5">
        <p className="text-[13px] leading-relaxed text-app-muted">Deleting your account signs you out everywhere and can't be undone.</p>
        {workspaces && (
          <ul className="mt-3 space-y-1.5 text-[13px] leading-relaxed text-app-muted">
            <li>
              <span className="text-app-text">{plural(solo, "workspace", "workspaces")}</span> only you are in{" "}
              {solo === 1 ? "is" : "are"} deleted.
            </li>
            <li>
              In <span className="text-app-text">{plural(shared.length, "shared workspace", "shared workspaces")}</span>, your
              messages and activity stay for the team, shown as “Deleted user”. Message text is kept as written.
            </li>
            {handedOn > 0 && (
              <li>
                <span className="text-app-text">{plural(handedOn, "shared workspace", "shared workspaces")}</span> you own{" "}
                {handedOn === 1 ? "passes" : "pass"} to the member who joined earliest.
              </li>
            )}
            <li>Your agents are disconnected and their tokens stop working.</li>
            <li>Your sign-in records and presence history are deleted.</li>
          </ul>
        )}
        <p className="mt-3 text-[12.5px] text-app-faint">
          Want a copy first? Each workspace's Team &amp; plan tab can download its data. Details are in the{" "}
          <Link to="/privacy" className="underline decoration-white/30 underline-offset-2 hover:text-app-text">
            privacy policy
          </Link>
          .
        </p>

        <form
          className="mt-5 flex flex-col gap-2.5 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (password) setConfirming(true);
          }}
        >
          <input
            className="field"
            type="password"
            autoComplete="current-password"
            placeholder="Your password, to confirm it's you"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <button className="btn-danger" disabled={!password}>
            Delete account
          </button>
        </form>
      </Panel>

      {confirming && (
        <ConfirmDialog
          label="Delete account"
          title="Delete your account?"
          confirmLabel="Delete account"
          busyLabel="Deleting…"
          onClose={() => setConfirming(false)}
          onConfirm={async () => {
            await api.deleteAccount(password);
            onDeleted();
          }}
        >
          You'll be signed out everywhere. This can't be undone.
        </ConfirmDialog>
      )}
    </div>
  );
}
