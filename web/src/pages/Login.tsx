import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, setToken, type User } from "../lib/api";

export default function Login({ onAuth }: { onAuth: (u: User) => void }) {
  // The landing page's email box hands off here as ?mode=register&email=…
  const [params] = useSearchParams();
  const [mode, setMode] = useState<"login" | "register">(params.get("mode") === "register" ? "register" : "login");
  const [email, setEmail] = useState(params.get("email") ?? "omar@wam.dev");
  const [password, setPassword] = useState("password123");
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
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-28 w-full max-w-sm px-6">
      <p className="eyebrow">{mode === "login" ? "Welcome back" : "Get started"}</p>
      <h1 className="mt-2 text-3xl font-semibold text-landing-ink">
        {mode === "login" ? "Sign in" : "Create an account"}
      </h1>
      <p className="mt-2 text-sm text-landing-ink2">Seeded demo account: omar@wam.dev / password123</p>

      <form onSubmit={submit} className="mt-7 space-y-3">
        {mode === "register" && (
          <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
        )}
        <input
          className="input"
          placeholder="Email"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          className="input"
          placeholder="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button className="btn-primary w-full" disabled={busy}>
          {busy ? "Working…" : mode === "login" ? "Sign in" : "Create account"}
        </button>
      </form>

      <button
        className="mt-4 text-sm text-landing-ink2 hover:text-landing-ink"
        onClick={() => setMode(mode === "login" ? "register" : "login")}
      >
        {mode === "login" ? "Need an account? Register" : "Have an account? Sign in"}
      </button>
    </div>
  );
}
