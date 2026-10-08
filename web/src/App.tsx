import { useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, clearToken, getToken, type User } from "./lib/api";
import { desktop, isDesktop } from "./lib/desktop";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Landing from "./pages/Landing";
import Workspace from "./pages/Workspace";
import { LogoMark } from "./components/Logo";

/**
 * The app wears the landing page's material: the team photo, blurred far
 * past recognition, under frosted panels, with the same floating pill nav.
 */
function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <img src="/hero.jpg" alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-75 blur-3xl saturate-[.9]" />
      <div className="absolute inset-0 bg-gradient-to-b from-app-bg/45 via-app-bg/30 to-app-bg/70" />
    </div>
  );
}

function Shell({ user, onSignOut, children }: { user: User | null; onSignOut: () => void; children: React.ReactNode }) {
  const navigate = useNavigate();
  return (
    <div className="app relative isolate flex h-screen flex-col font-display">
      <Backdrop />
      {/* The strip drags the window in the desktop app; the pill floats in it. */}
      <header className="drag flex h-14 shrink-0 items-center justify-center px-3">
        <nav className="glass no-drag flex items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
          <button onClick={() => navigate("/")} className="flex items-center gap-2 pr-2 text-left">
            <LogoMark className="h-[18px] w-[18px] text-app-accent" />
            <span className="font-brand text-[16px] font-bold leading-none tracking-[-0.02em]">nsemble</span>
          </button>
          {user ? (
            <>
              <button onClick={() => navigate("/")} className="rounded-full px-3 py-1.5 text-[13px] text-app-muted transition hover:text-app-text">
                Workspaces
              </button>
              <span className="px-2 text-[13px] text-app-muted">{user.name}</span>
              <button className="rounded-full bg-white/[.08] px-3.5 py-1.5 text-[13px] text-app-text transition hover:bg-white/[.14]" onClick={onSignOut}>
                Sign out
              </button>
            </>
          ) : null}
        </nav>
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
      <div className="app relative isolate grid h-screen place-items-center font-mono text-[12px] uppercase tracking-wide text-app-faint">
        <Backdrop />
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
