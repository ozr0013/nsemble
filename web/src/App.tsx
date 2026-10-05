import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, clearToken, getToken, type User } from "./lib/api";
import { desktop, isDesktop } from "./lib/desktop";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Landing from "./pages/Landing";
import Workspace from "./pages/Workspace";
import { LogoMark } from "./components/Logo";

function Shell({ user, onSignOut, children }: { user: User | null; onSignOut: () => void; children: React.ReactNode }) {
  const navigate = useNavigate();
  const macDesktop = isDesktop && desktop?.platform === "darwin";
  return (
    <div className="app flex h-screen flex-col font-display">
      <header className={`drag flex h-11 shrink-0 items-center justify-between border-b border-white/[.06] pr-3 ${macDesktop ? "pl-20" : "pl-4"}`}>
        <button onClick={() => navigate("/")} className="no-drag flex items-center gap-2 text-left">
          <LogoMark className="h-5 w-5 text-landing-accent-light" />
          <span className="text-[15px] font-semibold leading-none tracking-tight">nsemble</span>
          <span className="label ml-2 hidden md:inline">one workspace · many people · many agents</span>
        </button>
        {user && (
          <div className="no-drag flex items-center gap-2 text-[13px]">
            <span className="text-night-muted">{user.name}</span>
            {isDesktop && <span className="pill">desktop</span>}
            <button className="btn-link" onClick={onSignOut}>Sign out</button>
          </div>
        )}
      </header>
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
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

  // The desktop shell keeps its own socket for the tray and notifications.
  useEffect(() => {
    desktop?.session({ token: user ? getToken() : null, ...(user ? {} : { workspaceId: null, workspaceName: null }) });
  }, [user]);

  async function signOut() {
    await api.logout().catch(() => {});
    clearToken();
    setUser(null);
    navigate("/login");
  }

  if (loading) {
    return (
      <div className="app grid h-screen place-items-center font-mono text-[12px] uppercase tracking-wide text-night-faint">
        Loading nsemble…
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
          ) : isDesktop ? (
            <Navigate to="/login" />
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
