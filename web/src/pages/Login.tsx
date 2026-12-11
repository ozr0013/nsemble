import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, setToken, type User } from "../lib/api";
import { desktop, isDesktop } from "../lib/desktop";
import { demoSignIn } from "../lib/demo";
import { isUIPreview } from "../lib/preview-mode";

// Set only by `npm run demo:safe`, whose local-only account fills itself in.
const DEMO_EMAIL: string = import.meta.env.VITE_DEMO_EMAIL ?? "";
const DEMO_PASSWORD: string = import.meta.env.VITE_DEMO_PASSWORD ?? "";

export default function Login({ onAuth }: { onAuth: (u: User) => void }) {
  // The landing page's email box hands off here as ?mode=register&email=…
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">(params.get("mode") === "register" ? "register" : "login");
  const [email, setEmail] = useState(params.get("email") ?? demoSignIn()?.email ?? DEMO_EMAIL);
  const [password, setPassword] = useState(demoSignIn()?.password ?? DEMO_PASSWORD);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result =
        mode === "login"
          ? await api.login(email, password)
          : await api.register(email, password, name || email.split("@")[0]);
      setToken(result.token);
      onAuth(result.user);
      if (isUIPreview) navigate("/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid flex-1 place-items-center px-6 pb-14">
      <div className="panel w-full max-w-sm p-8">
        <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-app-muted">{mode === "login" ? "Welcome back" : "Get started"}</p>
        <h1 className="mt-3 text-[34px] font-semibold leading-none tracking-[-0.03em]">
          {mode === "login" ? "Sign in" : "Create an account"}
        </h1>
        {isDesktop && (
          <p className="mt-2 font-mono text-[11px] text-app-faint">server · {desktop?.serverURL}</p>
        )}

        <form onSubmit={submit} className="mt-7 space-y-2.5">
          {mode === "register" && (
            <input className="field" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
          )}
          <input className="field" placeholder="Email" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          <input className="field" placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && <p className="text-[13px] text-red-400">{error}</p>}
          <button className="btn-go w-full py-2" disabled={busy || !email || !password}>
            {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
          </button>
          {mode === "register" && (
            <p className="pt-1 text-[11.5px] leading-snug text-app-faint">
              By creating an account you agree to the{" "}
              <Link to="/terms" className="underline decoration-white/25 underline-offset-2 hover:text-app-text">
                terms
              </Link>{" "}
              and{" "}
              <Link to="/privacy" className="underline decoration-white/25 underline-offset-2 hover:text-app-text">
                privacy policy
              </Link>
              .
            </p>
          )}
        </form>

        <div className="mt-5 flex flex-col items-start gap-2">
          <button className="btn-link" onClick={() => setMode(mode === "login" ? "register" : "login")}>
            {mode === "login" ? "Need an account? Register" : "Have an account? Sign in"}
          </button>
          <span className="font-mono text-[10.5px] text-app-faint">{isUIPreview ? "preview · use any sample email and password" : DEMO_EMAIL || demoSignIn() ? "demo · just click Sign in" : "demo · omar@wam.dev / password123"}</span>
        </div>
      </div>
    </div>
  );
}
