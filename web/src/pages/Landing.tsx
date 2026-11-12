import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { LogoMark } from "../components/Logo";
import ConceptMap from "../components/ConceptMap";
import ThemeToggle from "../components/ThemeToggle";

const REPO_URL = "https://github.com/ozr0013/WAM";

/* ---------- tiny inline icons (no icon package in this project) ---------- */

function IconArrow({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

function IconCheck({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

function IconX({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

function IconMenu({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={className} aria-hidden="true">
      <path d="M4 8h16M4 16h16" />
    </svg>
  );
}

function IconBolt({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M13 2 3 14h7l-1 8 10-12h-7l1-8Z" />
    </svg>
  );
}

function IconGithub({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.58 2 12.2c0 4.5 2.87 8.32 6.84 9.67.5.1.68-.22.68-.49 0-.24-.01-1.05-.01-1.9-2.78.62-3.37-1.22-3.37-1.22-.46-1.2-1.11-1.52-1.11-1.52-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.34 1.12 2.91.86.09-.66.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.31.1-2.73 0 0 .84-.28 2.75 1.05a9.3 9.3 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.47.1 2.73.64.72 1.03 1.63 1.03 2.75 0 3.93-2.34 4.79-4.57 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.69.49A10.21 10.21 0 0 0 22 12.2C22 6.58 17.52 2 12 2Z" />
    </svg>
  );
}

/* -------------------------------- primitives ------------------------------ */

/** Fades a block in the first time it scrolls into view. */
function Reveal({ children, className = "", delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true);
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.1 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={`reveal ${shown ? "is-shown" : ""} ${className}`} style={{ transitionDelay: `${delay}ms` }}>
      {children}
    </div>
  );
}

/** Email capture that hands off to the register form. */
function EmailForm({ id }: { id: string }) {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");

  function go(e: React.FormEvent) {
    e.preventDefault();
    const v = email.trim();
    navigate(v ? `/login?mode=register&email=${encodeURIComponent(v)}` : "/login");
  }

  return (
    <form onSubmit={go} className="flex w-full max-w-2xl flex-wrap items-center gap-2">
      <label htmlFor={id} className="sr-only">
        Work email
      </label>
      <input
        id={id}
        type="email"
        autoComplete="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="you@yourteam.com"
        className="field-pill h-12 min-w-[220px] flex-1 rounded-full bg-night-line/[.08] px-5 text-[15px] text-night-text outline-none ring-1 ring-night-line/10 backdrop-blur-md transition placeholder:text-night-muted focus:bg-night-line/[.12] focus:ring-night-line/30"
      />
      <button type="submit" className="btn-accent inline-flex h-12 items-center gap-2 rounded-full px-5 text-[15px] font-medium text-white">
        <IconBolt className="h-4 w-4" /> Get started
      </button>
      <a
        href={REPO_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="ghost-pill inline-flex h-12 items-center gap-2 rounded-full bg-night-line/[.08] px-5 text-[15px] text-night-text ring-1 ring-night-line/10 transition hover:bg-night-line/[.14]"
      >
        View the code <IconArrow className="h-3.5 w-3.5" />
      </a>
    </form>
  );
}

/** A dark app-window frame for code and UI mocks. */
function Window({ title, tabs, children, className = "" }: { title?: string; tabs?: string[]; children: React.ReactNode; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-2xl bg-night-raised ring-1 ring-night-line/[.06] ${className}`}>
      <div className="relative flex items-center gap-1.5 border-b border-night-line/[.06] px-4 py-3" aria-hidden="true">
        <span className="h-2.5 w-2.5 rounded-full bg-night-line/15" />
        <span className="h-2.5 w-2.5 rounded-full bg-night-line/15" />
        <span className="h-2.5 w-2.5 rounded-full bg-night-line/15" />
        {title && <span className="ml-2 font-mono text-[11px] text-night-faint">{title}</span>}
        {tabs && (
          <div className="absolute inset-x-0 flex justify-center gap-4 text-[12px] text-night-faint">
            {tabs.map((t, i) => (
              <span key={t} className={i === 1 ? "font-medium text-night-text" : ""}>
                {t}
              </span>
            ))}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

/* ----------------------------------- nav ---------------------------------- */

const NAV = [
  { href: "#how", label: "How it works" },
  { href: "#trust", label: "Security" },
  { href: REPO_URL, label: "GitHub", external: true },
];

function Nav() {
  const [open, setOpen] = useState(false);

  return (
    <header className="pointer-events-none fixed inset-x-0 top-4 z-50 flex flex-col items-center px-4">
      <nav className="glass pointer-events-auto flex items-center gap-1 rounded-full py-1.5 pl-4 pr-1.5">
        <a href="#top" className="mr-2 flex items-center gap-2" onClick={() => setOpen(false)}>
          <LogoMark className="h-[22px] w-[22px] text-landing-accent-light" />
          <span className="font-brand text-[18px] font-bold leading-none tracking-[-0.02em] text-night-text">nsemble</span>
        </a>
        <div className="hidden items-center md:flex">
          {NAV.map((l) => (
            <a
              key={l.label}
              href={l.href}
              target={l.external ? "_blank" : undefined}
              rel={l.external ? "noopener noreferrer" : undefined}
              className="rounded-full px-3 py-1.5 text-[13px] text-night-muted transition hover:bg-night-line/5 hover:text-night-text"
            >
              {l.label}
            </a>
          ))}
        </div>
        <ThemeToggle className="text-night-muted hover:bg-night-line/[.06] hover:text-night-text" />
        <Link
          to="/login"
          className="ml-1 hidden rounded-full bg-night-text px-3.5 py-1.5 text-[13px] font-medium text-night-bg transition hover:bg-night-text/85 md:inline-flex"
        >
          Sign in
        </Link>
        <button
          type="button"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
          className="grid h-8 w-8 place-items-center rounded-full text-night-text md:hidden"
        >
          {open ? <IconX className="h-4 w-4" /> : <IconMenu className="h-4 w-4" />}
        </button>
      </nav>

      {open && (
        <div className="glass pointer-events-auto mt-2 flex w-full max-w-xs flex-col rounded-3xl p-2 md:hidden">
          {NAV.map((l) => (
            <a
              key={l.label}
              href={l.href}
              target={l.external ? "_blank" : undefined}
              rel={l.external ? "noopener noreferrer" : undefined}
              onClick={() => setOpen(false)}
              className="rounded-2xl px-4 py-2.5 text-sm text-night-text hover:bg-night-line/5"
            >
              {l.label}
            </a>
          ))}
          <Link to="/login" className="mt-1 rounded-2xl bg-night-text px-4 py-2.5 text-center text-sm font-medium text-night-bg">
            Sign in
          </Link>
        </div>
      )}
    </header>
  );
}

/* --------------------------------- hero ----------------------------------- */

/** The hand-drawn underline under the headline's accent word. */
function Swash() {
  return (
    <svg aria-hidden="true" viewBox="0 0 200 12" preserveAspectRatio="none" fill="none" className="absolute -bottom-[0.12em] left-[-2%] h-[0.2em] w-[104%] text-[#d9541e]">
      <path d="M2 8.5C40 3.5 120 2 198 6.5" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" />
    </svg>
  );
}

function IconPin({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </svg>
  );
}

/** Proposals approved per day, Monday to Sunday; the busiest day is filled. */
const WEEK = [5, 7, 4, 8, 6, 12, 3];

function WeekCard({ className = "" }: { className?: string }) {
  const max = Math.max(...WEEK);
  return (
    <div className={`w-[180px] rounded-xl bg-night-surface p-3 shadow-[0_14px_32px_-14px_rgba(0,0,0,.35)] ring-1 ring-night-line/[.08] ${className}`}>
      <p className="text-[11px] text-night-muted">Approved this week</p>
      <p className="mt-1 text-[22px] font-semibold leading-none tracking-[-0.03em] text-night-text">
        45 <span className="text-[11.5px] font-medium tracking-normal text-night-muted">proposals</span>
      </p>
      <div className="mt-3 flex h-7 items-end gap-1" aria-hidden="true">
        {WEEK.map((n, i) => (
          <span key={i} className={`flex-1 rounded-[4px] ${n === max ? "bg-night-text" : "bg-night-line/[.12]"}`} style={{ height: `${Math.max(22, (n / max) * 100)}%` }} />
        ))}
      </div>
    </div>
  );
}

const AWAY: { what: string; t: string; pending?: boolean }[] = [
  { what: "Claude Code drafted §2 of the spec", t: "8:02 AM" },
  { what: "Ava approved Codex's test plan", t: "8:31 AM" },
  { what: "Coordinator folded 3 notes into the plan", t: "8:47 AM" },
  { what: "Cursor proposes a rewrite of §4", t: "", pending: true },
];

function AwayCard({ className = "" }: { className?: string }) {
  return (
    <div className={`w-[330px] rounded-2xl bg-night-surface p-4 shadow-[0_24px_50px_-18px_rgba(0,0,0,.4)] ring-1 ring-night-line/[.08] ${className}`}>
      <div className="flex items-center justify-between pb-2 text-[12.5px]">
        <span className="font-semibold text-night-text">While you were away</span>
        <span className="text-night-muted">Today, 9:14 AM</span>
      </div>
      <ul className="divide-y divide-night-line/[.07]">
        {AWAY.map((a) => (
          <li key={a.what} className="flex items-center gap-3 py-2.5 text-[12.5px]">
            {a.pending ? (
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full ring-[1.5px] ring-[#d9541e]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#d9541e]" />
              </span>
            ) : (
              <span className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-night-text text-night-bg">
                <IconCheck className="h-2.5 w-2.5" />
              </span>
            )}
            <span className="min-w-0 flex-1 text-night-text">{a.what}</span>
            {a.pending ? (
              <span className="shrink-0 text-[11.5px] font-medium text-[#d9541e]">Needs you</span>
            ) : (
              <span className="shrink-0 text-[11.5px] text-night-muted">{a.t}</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A framed black-and-white photo on an offset burnt-orange slab, with the
    workspace's own cards pinned over its corners. */
function HeroVisual() {
  return (
    <div className="relative mx-auto w-full max-w-[540px] pb-20 pr-6 sm:pl-10 lg:-mr-6 lg:ml-auto lg:pl-14">
      <div className="relative">
        <div aria-hidden="true" className="absolute inset-0 translate-x-5 translate-y-5 rounded-[28px] bg-[#d9541e]" />
        <div className="relative aspect-[9/10] overflow-hidden rounded-[26px] bg-night-raised ring-1 ring-night-line/10">
          {/* Matte black and white: no colour, softened contrast, lifted
              blacks under a faint grain, so it reads as printed rather than glossy. */}
          <img
            src="/team.jpg"
            alt="Four teammates talking through a plan in front of a whiteboard"
            className="h-full w-full object-cover object-[50%_60%] contrast-[.72] brightness-[1.08] grayscale"
          />
          <div aria-hidden="true" className="matte-photo pointer-events-none absolute inset-0" />
          <span className="absolute left-4 top-4 inline-flex items-center gap-1.5 rounded-full bg-black/45 px-3 py-1.5 text-[12px] font-medium text-white ring-1 ring-white/15 backdrop-blur-md">
            <IconPin /> Built at the University of Utah
          </span>
        </div>
        <WeekCard className="absolute right-4 top-4 hidden sm:block" />
        <AwayCard className="absolute -bottom-14 -left-4 hidden sm:block lg:-left-24" />
      </div>
    </div>
  );
}

const WORKS_WITH = ["Claude Code", "Codex", "ChatGPT", "Cursor", "OpenCode", "Gemini CLI"];

/* ------------------------------ feature blocks ---------------------------- */

function Feature({ n, title, children }: { n: string; title: string; children: React.ReactNode }) {
  return (
    <section className="px-5 py-12 sm:px-6 md:py-20">
      <Reveal className="flex items-start gap-5 md:gap-8">
        <span className="outline-num mt-1 shrink-0 text-[clamp(2.5rem,5vw,4.5rem)] font-light leading-none tracking-tight">{n}</span>
        <h2 className="max-w-[22ch] text-[clamp(1.9rem,3.8vw,3.4rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-night-text">{title}</h2>
      </Reveal>
      <Reveal delay={120} className="mt-10 md:mt-14">
        <div className="rounded-[28px] bg-night-surface p-5 ring-1 ring-night-line/[.06] sm:p-10 md:p-14">{children}</div>
      </Reveal>
    </section>
  );
}

/** Any MCP client can attach. Monogram badges stand in for vendor marks so
    the page has no third-party assets to load. */
const AGENTS: { name: string; short: string; bg: string; fg?: string; active?: boolean }[] = [
  { name: "Claude Code", short: "✱", bg: "#d97757", fg: "#fff" },
  { name: "Cursor", short: "Cu", bg: "#0f0f0f" },
  { name: "Codex", short: "Cx", bg: "#10a37f", fg: "#fff" },
  { name: "Windsurf", short: "W", bg: "#0ea5e9", fg: "#fff" },
  { name: "Gemini CLI", short: "G", bg: "#4285f4", fg: "#fff" },
  { name: "Copilot", short: "Co", bg: "#8b5cf6", fg: "#fff" },
  { name: "Zed", short: "Z", bg: "#084ccf", fg: "#fff" },
  { name: "Any MCP client", short: "MCP", bg: "#f3f1ea", fg: "#121412", active: true },
];

function AgentBadge({ a }: { a: (typeof AGENTS)[number] }) {
  return (
    <span
      title={a.name}
      aria-label={a.name}
      className={`grid h-9 w-9 place-items-center rounded-full font-mono text-[10px] font-semibold ring-1 ring-night-line/10 ${a.active ? "shadow-[0_0_0_4px_rgba(243,241,234,.12)]" : ""}`}
      style={{ background: a.bg, color: a.fg ?? "#f3f1ea" }}
    >
      {a.short}
    </span>
  );
}

function AttachCard() {
  return (
    <div className="grid items-center gap-10 lg:grid-cols-[1.45fr_.55fr] lg:gap-16">
      <div>
        <Window tabs={["Chat", "Claude Code", "Terminal"]}>
          <div className="space-y-4 p-5 text-[13px] leading-relaxed">
            <div className="flex justify-end">
              <p className="max-w-[80%] rounded-2xl rounded-br-md bg-night-line/[.08] px-4 py-2.5 text-night-text">
                Rewrite §2 of the pricing notes with tiered discounts and send it to the team.
              </p>
            </div>
            <div className="flex gap-3">
              <LogoMark className="mt-1 h-4 w-4 shrink-0 text-landing-accent-light" />
              <div className="min-w-0 flex-1 space-y-2.5">
                <p className="rounded-xl border border-landing-accent-light/40 bg-landing-accent/20 px-3.5 py-2.5 font-medium text-night-text">
                  Proposed to nsemble · <span className="font-mono font-normal text-night-muted">wam_propose → rewrite §2, discount tiers</span>
                </p>
                <p className="text-night-muted">
                  I read the current draft through <span className="font-mono text-night-text/80">wam_read_doc</span> and queued the rewrite as proposal #482.
                  Nothing in the shared document changes until Omar or Ava approves it.
                </p>
                <p className="text-night-muted">I'll pick up their decision on my next read of the workspace.</p>
              </div>
            </div>
            <div className="flex items-center justify-between rounded-xl well px-4 py-2.5 text-night-faint ring-1 ring-night-line/[.06]">
              <span>Reply…</span>
              <span className="font-mono text-[11px]">mcp · wam · read, propose</span>
            </div>
          </div>
        </Window>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {AGENTS.map((a) => (
            <AgentBadge key={a.name} a={a} />
          ))}
        </div>
      </div>

      <div className="flex flex-col items-center gap-6 text-center">
        <LogoMark className="h-28 w-28 text-landing-accent-light sm:h-36 sm:w-36" />
        <p className="max-w-[18rem] text-[15px] leading-relaxed text-night-muted">
          The workspace is the MCP server; your assistant is the client. One token, six tools, nothing to migrate.
        </p>
      </div>
    </div>
  );
}

function Stage({ label, who, children }: { label: string; who: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col rounded-2xl bg-night-raised p-5 ring-1 ring-night-line/[.06]">
      <div className="flex items-center justify-between font-mono text-[10.5px] uppercase tracking-wide text-night-faint">
        <span>{label}</span>
        <span>{who}</span>
      </div>
      <div className="mt-4 flex-1">{children}</div>
    </div>
  );
}

function ApproveCard() {
  return (
    <div>
      <div className="grid gap-3 md:grid-cols-3">
        <Stage label="01 · agent" who="scope: read, propose">
          <p className="text-sm text-night-text">
            <span className="agent-dot-dark" />
            <b className="font-medium">Ava's agent</b>
          </p>
          <p className="mt-2 rounded-xl well p-3 font-mono text-[12px] leading-snug text-night-text/90">wam_propose → rewrite §2, discount tiers</p>
          <p className="mt-3 text-xs text-night-muted">Queued as proposal #482. Nothing in the document changes yet.</p>
        </Stage>

        <Stage label="02 · human" who="member">
          <p className="text-sm text-night-text">
            <b className="font-medium">Omar</b> reviews the diff
          </p>
          <div className="mt-3 flex gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-landing-accent px-3.5 py-1.5 text-[12px] font-medium text-white shadow-[0_4px_16px_rgba(248,70,35,.3)]">
              <IconCheck className="h-3.5 w-3.5" /> Approve
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-night-line/[.06] px-3.5 py-1.5 text-[12px] text-night-muted ring-1 ring-night-line/[.08]">
              <IconX className="h-3.5 w-3.5" /> Reject
            </span>
          </div>
          <p className="mt-3 text-xs text-night-muted">One decision, made once. The same proposal can't be decided twice.</p>
        </Stage>

        <Stage label="03 · document" who="notes.md · seq 483">
          <div className="rounded-xl well p-3 font-mono text-[12px] leading-relaxed text-night-muted">
            <p>## Pricing</p>
            <p className="rounded bg-landing-accent/25 px-1 text-night-text">+ Tiered discounts from 10 seats.</p>
            <p>Billing stays monthly.</p>
          </div>
          <p className="mt-3 text-xs text-night-muted">Lands through the same CRDT document as every human edit, so nothing gets clobbered.</p>
        </Stage>
      </div>
      <p className="mt-8 max-w-2xl text-[15px] leading-relaxed text-night-muted">
        Agent tokens default to read + propose. Only an agent a member has explicitly granted <span className="text-night-text">write</span> can skip the gate.
      </p>
    </div>
  );
}

const LOG = [
  ["478", "Omar", "set the goal", false, "9:02"],
  ["479", "Omar's agent", "posted a summary", true, "9:04"],
  ["480", "Ava", "joined the workspace", false, "9:10"],
  ["481", "Ava", "reworked §2", false, "9:31"],
  ["482", "Ava's agent", "proposed a rewrite", true, "9:33"],
  ["483", "Omar", "approved #482", false, "9:34"],
] as const;

function LogCard() {
  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_1.4fr] lg:gap-16">
      <div className="grid content-start gap-8">
        {[
          ["Seq 0", "Replay from the first event and watch the workspace get to where it is."],
          ["Gapless", "Every action — human or agent — appended exactly once, in order."],
          ["Attributed", "An agent's actions are its own, with the member who attached it alongside."],
        ].map(([big, body]) => (
          <div key={big}>
            <p className="text-[2.25rem] font-semibold leading-none tracking-[-0.03em] text-night-text sm:text-[2.75rem]">{big}</p>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-night-muted">{body}</p>
          </div>
        ))}
      </div>
      <Window title="timeline · Q3 pricing model">
        <ul className="divide-y divide-night-line/[.06]">
          {LOG.map(([seq, actor, action, isAgent, t]) => (
            <li key={seq} className="flex items-center gap-3 px-4 py-3 text-[13px]">
              <span className="w-8 font-mono text-[11px] text-night-faint">{seq}</span>
              {isAgent && <span className="agent-dot-dark" />}
              <span className="font-medium text-night-text">{actor}</span>
              <span className="min-w-0 truncate text-night-muted">{action}</span>
              <span className="ml-auto font-mono text-[11px] text-night-faint">{t}</span>
            </li>
          ))}
        </ul>
        <div className="flex items-center justify-between border-t border-night-line/[.06] px-4 py-3">
          <span className="font-mono text-[11px] text-night-faint">6 of 484 events</span>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-night-line/[.08] px-3 py-1 text-[12px] text-night-text ring-1 ring-night-line/[.08]">
            Replay from seq 0 <IconArrow className="h-3 w-3" />
          </span>
        </div>
      </Window>
    </div>
  );
}

/* --------------------------------- trust ---------------------------------- */

const TRUST = [
  { tag: "scope", title: "Scoped agent tokens", body: "Read, propose, or write — granted explicitly per agent, never assumed." },
  { tag: "gate", title: "Approval gate", body: "A write only lands after a human decision, and that decision can't be made twice." },
  { tag: "log", title: "Gapless event log", body: "Every action recorded once, in order, attributed to the actor that made it." },
  { tag: "crdt", title: "CRDT-safe documents", body: "Concurrent human and agent edits merge through Yjs instead of overwriting." },
  { tag: "host", title: "Self-hosted", body: "Runs on your infrastructure. Postgres and Redis pub/sub swap in for multi-node." },
  { tag: "src", title: "Open source", body: "Read every line that touches your data — the repo is public on GitHub." },
];

/* --------------------------------- page ----------------------------------- */

export default function Landing() {
  // Paint the body the page's ground while it's up, so rubber-band scrolling
  // doesn't flash another colour. The variable follows the theme.
  useEffect(() => {
    const prev = document.body.style.backgroundColor;
    document.body.style.backgroundColor = "rgb(var(--night-bg))";
    return () => {
      document.body.style.backgroundColor = prev;
    };
  }, []);

  return (
    <div className="landing bg-night-bg font-display text-night-text">
      <Nav />

      <main>
        {/* hero: headline left, the framed photo and live cards right */}
        <section id="top" className="relative isolate overflow-hidden px-5 pt-28 sm:px-6 lg:px-12 lg:pt-36">
          {/* Dark only: a faint warm glow so the ground isn't flat black. */}
          <div aria-hidden="true" className="hero-glow absolute inset-0 -z-10 bg-[radial-gradient(55%_60%_at_80%_40%,rgba(217,84,30,.16),transparent_70%),radial-gradient(50%_60%_at_10%_90%,rgba(31,90,56,.3),transparent_70%)]" />

          <div className="mx-auto grid max-w-7xl items-center gap-16 lg:grid-cols-[1.08fr_.92fr] lg:gap-8">
            <Reveal>
              <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-night-muted">Introducing nsemble</p>
              <h1 className="hero-title mt-5 max-w-[13ch] text-[clamp(2.75rem,5.6vw,5.1rem)] font-semibold leading-[0.98] tracking-[-0.04em] text-night-text">
                One workspace for humans and the{" "}
                <span className="relative whitespace-nowrap pr-[0.04em] font-accent font-normal italic tracking-[-0.01em]">
                  agents
                  <Swash />
                </span>{" "}
                they run.
              </h1>
              <p className="mt-7 max-w-[34rem] text-[17px] leading-relaxed text-night-muted">
                Your team and the AI agents you already use share one live workspace. Agents read and propose. People approve. Every change is on
                the record.
              </p>
              <div className="mt-9">
                <EmailForm id="hero-email" />
              </div>
            </Reveal>

            <Reveal delay={140}>
              <HeroVisual />
            </Reveal>
          </div>

          {/* works-with strip */}
          <div className="mx-auto mt-16 flex max-w-7xl flex-col gap-5 border-t border-night-line/[.08] py-8 md:flex-row md:items-center md:gap-10 lg:mt-20">
            <p className="max-w-[11rem] shrink-0 text-[12.5px] leading-snug text-night-muted">Works with the agents your team already uses</p>
            <ul className="flex flex-1 flex-wrap items-center justify-between gap-x-8 gap-y-3">
              {WORKS_WITH.map((name) => (
                <li key={name} className="text-[19px] font-semibold tracking-[-0.02em] text-night-text/55">
                  {name}
                </li>
              ))}
              <li className="font-accent text-[22px] italic text-night-text/55">any MCP client</li>
            </ul>
          </div>
        </section>

        {/* manifesto — the frosted panel over the team photo, first thing under the hero */}
        <section id="how" className="relative isolate scroll-mt-24 overflow-hidden px-5 py-20 sm:px-6 md:py-28">
          <img src="/hero.jpg" alt="" aria-hidden="true" className="photo-bg pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover" />
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-night-bg via-transparent to-night-bg" />
          <Reveal>
            <div className="glass-panel mx-auto max-w-5xl rounded-[28px] p-7 sm:p-10 md:p-14">
              <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-night-muted">Why nsemble</p>
              <p className="mt-4 text-[clamp(1.6rem,3.2vw,2.9rem)] font-medium leading-[1.12] tracking-[-0.025em] text-night-text">
                nsemble puts a small team and the agents they already use in one live workspace — every proposal, edit, and tool call attributed,
                every write approved by a person.
              </p>
            </div>
          </Reveal>
        </section>

        {/* concept map */}
        <section className="px-5 py-12 sm:px-6 md:py-20">
          <Reveal>
            <ConceptMap />
          </Reveal>
        </section>

        <Feature n="01" title="Bring the agent you already use.">
          <AttachCard />
        </Feature>

        <Feature n="02" title="Every write waits for a human.">
          <ApproveCard />
        </Feature>

        <Feature n="03" title="One attributed, replayable log.">
          <LogCard />
        </Feature>

        {/* trust */}
        <section id="trust" className="scroll-mt-24 px-5 py-20 sm:px-6 md:py-28">
          <Reveal>
            <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-night-muted">Security</p>
            <h2 className="mt-4 max-w-[22ch] text-[clamp(1.9rem,3.8vw,3.4rem)] font-semibold leading-[1.05] tracking-[-0.03em] text-night-text">
              Built for teams who want to see everything an agent does.
            </h2>
            <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-night-muted">What's true today — not a compliance checklist.</p>
          </Reveal>
          <div className="mt-12 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TRUST.map((t, i) => (
              <Reveal key={t.title} delay={i * 60}>
                <div className="h-full rounded-2xl bg-night-surface p-6 ring-1 ring-night-line/[.06]">
                  <span className="rounded-full bg-night-line/[.06] px-2 py-0.5 font-mono text-[10px] uppercase text-night-muted">{t.tag}</span>
                  <h3 className="mt-4 text-base font-semibold text-night-text">{t.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-night-muted">{t.body}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* final cta */}
        <section className="relative isolate overflow-hidden px-5 py-20 sm:px-6 md:py-28">
          {/* the team photo again, bookending the page, under a frosted panel */}
          <img src="/hero.jpg" alt="" aria-hidden="true" className="photo-bg pointer-events-none absolute inset-0 -z-20 h-full w-full object-cover" />
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-night-bg via-transparent to-night-bg" />
          <Reveal>
            <div className="glass-panel mx-auto max-w-5xl rounded-[28px] p-7 sm:p-10 md:p-14">
              <p className="font-mono text-[12px] uppercase tracking-[0.18em] text-night-muted">Ready when you are</p>
              <h2 className="mt-4 max-w-[14ch] text-[clamp(2.5rem,6vw,5rem)] font-semibold leading-[0.98] tracking-[-0.035em] text-night-text">
                Give your team the workspace back.
              </h2>
              <div className="mt-8">
                <EmailForm id="cta-email" />
              </div>
              <p className="mt-5 font-mono text-[11px] uppercase tracking-wide text-night-faint">
                Self-hosted · open source
              </p>
            </div>
          </Reveal>
        </section>
      </main>

      <footer className="flex justify-center px-4 pb-6 pt-4">
        <div className="glass flex flex-wrap items-center justify-center gap-x-5 gap-y-2 rounded-full px-5 py-2.5 font-mono text-[11px] uppercase tracking-wide text-night-muted">
          <span className="flex items-center gap-2 text-night-text">
            <LogoMark className="h-3.5 w-3.5 text-landing-accent-light" /> © 2026 nsemble
          </span>
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 hover:text-night-text">
            <IconGithub className="h-3.5 w-3.5" /> GitHub
          </a>
          <Link to="/privacy" className="hover:text-night-text">
            Privacy
          </Link>
          <Link to="/terms" className="hover:text-night-text">
            Terms
          </Link>
          <a href="#top" className="hover:text-night-text">
            Back to top ↑
          </a>
        </div>
      </footer>
    </div>
  );
}
