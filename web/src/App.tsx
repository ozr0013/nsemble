import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, clearToken, type User } from "./lib/api";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Workspace from "./pages/Workspace";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    api
      .me()
      .then(({ user }) => setUser(user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  async function signOut() {
    await api.logout().catch(() => {});
    clearToken();
    setUser(null);
    navigate("/login");
  }

  if (loading) {
    return <div className="grid h-screen place-items-center text-sm text-neutral-500">Loading WAM…</div>;
  }

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-neutral-800 px-6 py-3">
        <button onClick={() => navigate("/")} className="flex items-center gap-2 text-left">
          <span className="grid h-7 w-7 place-items-center rounded-md bg-indigo-500 text-xs font-bold text-white">
            W
          </span>
          <span className="text-sm font-semibold tracking-tight">
            WAM
            <span className="ml-2 font-normal text-neutral-500">
              one workspace, many people, many agents
            </span>
          </span>
        </button>
        {user && (
          <div className="flex items-center gap-3 text-sm">
            <span className="text-neutral-400">{user.name}</span>
            <button className="btn-ghost" onClick={signOut}>
              Sign out
            </button>
          </div>
        )}
      </header>

      <Routes>
        <Route path="/login" element={user ? <Navigate to="/" /> : <Login onAuth={setUser} />} />
        <Route path="/" element={user ? <Home /> : <Navigate to="/login" />} />
        <Route path="/w/:id" element={user ? <Workspace me={user} /> : <Navigate to="/login" />} />
      </Routes>
    </div>
  );
}
