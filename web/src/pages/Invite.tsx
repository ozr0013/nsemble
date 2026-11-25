import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";

/** Where an invite link lands. Joins straight away, then opens the workspace. */
export default function Invite() {
  const { token = "" } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    api
      .acceptInvite(token)
      .then(({ workspaceId }) => { if (alive) navigate(`/w/${workspaceId}`, { replace: true }); })
      .catch((err: Error) => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, [token, navigate]);

  return (
    <div className="grid flex-1 place-items-center px-6 text-center">
      {error ? (
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.02em]">This invite didn't work</h1>
          <p role="alert" className="mt-2 text-[13px] text-app-muted">{error}. Ask the workspace owner for a new link.</p>
          <Link to="/" className="btn-quiet mt-4 inline-flex">Back to your workspaces</Link>
        </div>
      ) : (
        <p className="font-mono text-[12px] uppercase tracking-wide text-app-faint">Joining workspace…</p>
      )}
    </div>
  );
}
