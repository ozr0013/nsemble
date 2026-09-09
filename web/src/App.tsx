import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, clearToken, type User } from "./lib/api";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Landing from "./pages/Landing";
import Workspace from "./pages/Workspace";

function Shell({ user, onSignOut, children }: { user: User | null; onSignOut: () => void; children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="dot-field min-h-screen">
      <header className="sticky top-0 z-40 flex items-center justify-between border-b border-landing-ink bg-landing-bg/95 px-6 py-3 backdrop-blur">
        <button onClick={() => navigate("/")} className="flex items-center gap-2.5 text-left">
          <span className="grid h-8 w-8 place-items-center border border-landing-ink bg-landing-accent font-mono text-xs font-bold text-landing-ink">
            W
          </span>
          <span className="font-mono text-sm font-semibold text-landing-ink">WAM</span>
          <span className="hidden font-mono text-xs uppercase tracking-wide text-landing-ink3 sm:inline">
            one workspace, many people, many agents
          </span>
        </button>
        {user && (
          <div className="flex items-center gap-3 text-sm">
            <span className="text-landing-ink2">{user.name}</span>
            <button className="btn-ghost" onClick={onSignOut}>
              Sign out
            </button>
          </div>
        )}
      </header>
      {children}
    </div>
  );
}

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
    return (
      <div className="dot-field grid h-screen place-items-center font-mono text-sm text-landing-ink3">
        Loading WAM…
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          user ? (
            <Shell user={user} onSignOut={signOut}>
              <Home />
            </Shell>
          ) : (
            <Landing />
          )
        }
      />
      <Route
        path="/login"
        element={
          user ? (
            <Navigate to="/" />
          ) : (
            <Shell user={null} onSignOut={signOut}>
              <Login onAuth={setUser} />
            </Shell>
          )
        }
      />
      <Route
        path="/w/:id"
        element={
          user ? (
            <Shell user={user} onSignOut={signOut}>
              <Workspace me={user} />
            </Shell>
          ) : (
            <Navigate to="/login" />
          )
        }
      />
    </Routes>
  );
}
