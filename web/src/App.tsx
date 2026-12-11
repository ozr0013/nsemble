import { useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useMatch, useNavigate, useSearchParams } from "react-router-dom";
import { api, clearToken, getToken, type User } from "./lib/api";
import { demoSignIn, useDemo } from "./lib/demo";
import { desktop, isDesktop } from "./lib/desktop";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Landing from "./pages/Landing";
import Workspace from "./pages/Workspace";
import Account from "./pages/Account";
import Invite from "./pages/Invite";
import { Privacy, Terms } from "./pages/Legal";
import { LogoMark } from "./components/Logo";
import { isUIPreview } from "./lib/preview-mode";
import { WorkspaceLocation, workspaceSection, workspaceSections } from "./lib/workspace-navigation";

/**
 * The app wears the landing page's material: the team photo, blurred far
 * past recognition, under frosted panels, with the same floating pill nav.
 */
function Backdrop() {
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10 overflow-hidden">
      <img src="/hero.jpg" alt="" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-40 blur-3xl saturate-[.6]" />
      <div className="absolute inset-0 bg-gradient-to-b from-app-bg/70 via-app-bg/65 to-app-bg/90" />
    </div>
  );
}

/** Breadcrumb names for pages outside a workspace. */
const PAGE_NAMES: Record<string, string> = { "/account": "Account", "/privacy": "Privacy policy", "/terms": "Terms of service" };

function Shell({ user, onSignOut, children }: { user: User | null; onSignOut: () => void; children: React.ReactNode }) {
  const match = useMatch("/w/:id");
  const [params] = useSearchParams();
  const [workspace, setWorkspace] = useState<{ id: string; name: string }>();
  const currentSection = workspaceSections[workspaceSection(params.get("view"))];
  const pageName = PAGE_NAMES[useLocation().pathname];
  const demo = useDemo();
  return (
    <div className={`app relative isolate flex flex-col font-display ${isUIPreview ? "h-[calc(100dvh-2.5rem)]" : "h-screen"}`}>
      <Backdrop />
      <header className={`drag flex h-16 shrink-0 items-center gap-6 border-b border-white/[.08] bg-app-bg/50 px-5 ${isDesktop ? "pl-24" : ""}`}>
          <Link to="/" aria-label="nsemble home" className="no-drag flex shrink-0 items-center gap-2.5 text-left">
            <LogoMark className="h-[18px] w-[18px] text-app-accent" />
            <span className="font-brand text-[16px] font-bold leading-none tracking-[-0.02em]">nsemble</span>
          </Link>
          <nav aria-label="Breadcrumb" className="no-drag min-w-0 flex-1">
            <ol className="flex min-w-0 items-center gap-2 text-[13px]">
              <li><Link to="/" aria-current={!match && user ? "page" : undefined} className={!match && user ? "font-medium text-app-text" : "text-app-muted hover:text-app-text"}>{user ? "Workspaces" : "Home"}</Link></li>
              <li aria-hidden="true" className="text-app-faint">/</li>
              {match && user ? <>
                <li className="min-w-0 truncate"><Link to={`/w/${match.params.id}`} className="text-app-muted hover:text-app-text">{workspace && workspace.id === match.params.id ? workspace.name : "Workspace"}</Link></li>
                <li aria-hidden="true" className="text-app-faint">/</li>
                <li aria-current="page" className="shrink-0 font-medium text-app-text">{currentSection}</li>
              </> : <li className="text-app-muted">{pageName ?? (user ? "All workspaces" : "Sign in")}</li>}
            </ol>
          </nav>
          {demo && user && <a href={demo.gameUrl} target="_blank" rel="noopener" className="btn-quiet no-drag shrink-0 py-1">Play the game ↗</a>}
          {user ? (
            <details className="no-drag relative shrink-0">
              <summary className="flex cursor-pointer list-none items-center gap-2 rounded px-2 py-1.5 text-[13px] text-app-muted hover:bg-white/[.06] hover:text-app-text">
                <span className="grid h-7 w-7 place-items-center rounded-full border border-white/15 bg-app-raised text-[11px] font-medium text-app-text">{user.name.slice(0, 1)}</span>
                {user.name}<span aria-hidden="true">⌄</span>
              </summary>
              <div className="absolute right-0 top-full z-50 mt-2 w-56 rounded border border-white/15 bg-app-surface p-2 shadow-xl">
                <p className="truncate px-2 py-2 text-[12px] text-app-muted">{user.email}</p>
              <Link to="/account" className="block w-full rounded px-2 py-2 text-left text-[13px] text-app-text hover:bg-white/[.08]">
                Account
              </Link>
              <button className="w-full rounded px-2 py-2 text-left text-[13px] text-app-text hover:bg-white/[.08]" onClick={onSignOut}>
                Sign out
              </button>
              </div>
            </details>
          ) : null}
      </header>
      <main className="flex min-h-0 flex-1 flex-col"><WorkspaceLocation.Provider value={setWorkspace}>{children}</WorkspaceLocation.Provider></main>
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const route = useLocation();
  // Set when a signed-out visitor was sent to sign in first, e.g. from an invite.
  const returnTo = (route.state as { returnTo?: string } | null)?.returnTo ?? demoSignIn()?.to ?? "/";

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

  // The server already cleared the cookie and the account is gone; drop the
  // local token too so nothing tries to use it.
  function accountDeleted() {
    clearToken();
    setUser(null);
    navigate("/", { replace: true });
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
    <>
    {isUIPreview && (
      <div className="sticky top-0 z-50 flex h-10 items-center justify-between gap-3 border-b border-white/10 bg-app-raised px-4 text-[12px] text-app-text" role="region" aria-label="UI preview">
        <span className="truncate">UI preview · sample data · reload to reset</span>
        <nav className="flex shrink-0 items-center gap-4" aria-label="Preview screens">
          <Link className="btn-link" to="/preview/landing">Landing</Link>
          <Link className="btn-link" to="/login">Login</Link>
          <Link className="btn-link" to="/">Workspaces</Link>
          <Link className="btn-link" to="/w/preview-workspace">Workspace</Link>
          <button className="btn-link" onClick={() => location.reload()}>Reset</button>
        </nav>
      </div>
    )}
    <Routes>
      {isUIPreview && <Route path="/preview/landing" element={<Landing />} />}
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
          user && !isUIPreview ? (
            <Navigate to={returnTo} replace />
          ) : (
            <Shell user={null} onSignOut={signOut}>
              <Login onAuth={setUser} />
            </Shell>
          )
        }
      />
      {/* Readable signed in or out: linked from the landing page and sign-up. */}
      <Route
        path="/privacy"
        element={
          <Shell user={user} onSignOut={signOut}>
            <Privacy />
          </Shell>
        }
      />
      <Route
        path="/terms"
        element={
          <Shell user={user} onSignOut={signOut}>
            <Terms />
          </Shell>
        }
      />
      <Route
        path="/account"
        element={
          user ? (
            <Shell user={user} onSignOut={signOut}>
              <Account me={user} onDeleted={accountDeleted} />
            </Shell>
          ) : (
            <Navigate to="/login" />
          )
        }
      />
      <Route
        path="/invite/:token"
        element={
          user ? (
            <Shell user={user} onSignOut={signOut}>
              <Invite />
            </Shell>
          ) : (
            <Navigate to="/login" replace state={{ returnTo: route.pathname }} />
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
    </>
  );
}
