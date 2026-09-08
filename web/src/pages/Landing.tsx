import { useState } from "react";
import { Link } from "react-router-dom";

const REPO_URL = "https://github.com/ozr0013/WAM";

/* ---------- tiny inline icons (no icon package in this project) ---------- */

function IconArrow({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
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

function IconGithub({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 2C6.48 2 2 6.58 2 12.2c0 4.5 2.87 8.32 6.84 9.67.5.1.68-.22.68-.49 0-.24-.01-1.05-.01-1.9-2.78.62-3.37-1.22-3.37-1.22-.46-1.2-1.11-1.52-1.11-1.52-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.57 2.34 1.12 2.91.86.09-.66.35-1.12.64-1.38-2.22-.26-4.56-1.14-4.56-5.06 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.31.1-2.73 0 0 .84-.28 2.75 1.05a9.3 9.3 0 0 1 5 0c1.91-1.33 2.75-1.05 2.75-1.05.55 1.42.2 2.47.1 2.73.64.72 1.03 1.63 1.03 2.75 0 3.93-2.34 4.79-4.57 5.05.36.32.68.94.68 1.9 0 1.37-.01 2.47-.01 2.81 0 .27.18.6.69.49A10.21 10.21 0 0 0 22 12.2C22 6.58 17.52 2 12 2Z" />
    </svg>
  );
}

function IconAgent({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 8V4H8" />
      <rect width="16" height="12" x="4" y="8" rx="2" />
      <path d="M2 14h2" />
      <path d="M20 14h2" />
      <path d="M15 13v2" />
      <path d="M9 13v2" />
    </svg>
  );
}

/* -------------------------------- primitives ------------------------------ */

function Container({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-4 sm:px-6 ${className}`}>{children}</div>;
}

/** Pill CTA — dark, with a lighter inset circle carrying the arrow, matching the reference site's buttons. */
function PillButton({
  to,
  href,
  variant = "dark",
  target,
  children,
}: {
  to?: string;
  href?: string;
  variant?: "dark" | "light";
  target?: string;
  children: React.ReactNode;
}) {
  const cls =
    variant === "dark"
      ? "bg-landing-ink text-white hover:bg-black"
      : "bg-white text-landing-ink hover:bg-white/90";
  const inner = (
    <span className={`inline-flex items-center gap-2.5 rounded-full py-1.5 pl-4 pr-1.5 text-sm font-medium transition-colors ${cls}`}>
      {children}
      <span className="grid h-6 w-6 place-items-center rounded-full bg-white/15">
        <IconArrow className="h-3 w-3" />
      </span>
    </span>
  );
  if (to) return <Link to={to}>{inner}</Link>;
  return (
    <a href={href} target={target} rel={target ? "noopener noreferrer" : undefined}>
      {inner}
    </a>
  );
}

function TextLink({ href, to, children }: { href?: string; to?: string; children: React.ReactNode }) {
  const cls = "inline-flex items-center gap-1.5 text-sm font-medium text-landing-ink underline decoration-landing-ink/25 decoration-2 underline-offset-4 transition-colors hover:decoration-landing-accent";
  if (to) return <Link to={to} className={cls}>{children}</Link>;
  return <a href={href} className={cls}>{children}</a>;
}

function Eyebrow({ n, label }: { n: string; label: string }) {
  return (
    <p className="font-mono text-xs font-medium uppercase tracking-[0.14em] text-landing-accent">
      {n} / {label}
    </p>
  );
}

/** Two-line serif headline: first line ink, second line italic accent-orange. */
function Headline({ lead, accent, className = "" }: { lead: string; accent: string; className?: string }) {
  return (
    <h2 className={`font-serif text-h2 font-normal leading-[1.05] text-landing-ink ${className}`}>
      {lead}
      <br />
      <em className="text-landing-accent not-italic italic">{accent}</em>
    </h2>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-black/[0.06] bg-white px-3 py-1 font-mono text-[11px] uppercase tracking-wide text-landing-ink2">
      {children}
    </span>
  );
}

/* ------------------------------- hero card ------------------------------ */

function TimelineCard() {
  return (
    <div className="overflow-hidden rounded-[26px] bg-white shadow-[0_30px_70px_-30px_rgba(11,15,26,0.35)]">
      <div className="flex items-center gap-2 px-5 pt-5">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        <span className="font-mono text-[11px] uppercase tracking-wide text-landing-ink2">Live workspace</span>
        <span className="ml-auto flex -space-x-1.5">
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-landing-ink text-[10px] font-semibold text-white">O</span>
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-landing-accent text-[10px] font-semibold text-white">A</span>
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-white bg-[#ececea] text-[10px] font-semibold text-landing-ink2">+2</span>
        </span>
      </div>
      <p className="px-5 pt-2 font-serif text-xl italic text-landing-ink">Q3 pricing model</p>

      <div className="mt-4 flex flex-col gap-3 border-t border-black/[0.06] px-5 py-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-landing-accent text-[10px] font-semibold text-white">A</span>
          <div className="min-w-0">
            <p className="text-sm text-landing-ink">
              <span className="font-medium">Ava</span> reworked the discount-tier section
            </p>
            <p className="font-mono text-[11px] text-landing-ink3">seq #481 · 2m ago</p>
          </div>
        </div>

        <div className="rounded-2xl bg-landing-accent-soft p-3.5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-landing-ink text-white">
              <IconAgent className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-landing-ink">
                <span className="font-medium">Ava's agent</span> proposes a change
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] text-landing-ink2">wam_propose → rewrite §2</p>
            </div>
            <span className="shrink-0 rounded-full bg-landing-accent px-2 py-0.5 text-[10px] font-medium text-white">pending</span>
          </div>
          <div className="mt-3 flex gap-2 pl-9">
            <button type="button" className="rounded-full bg-landing-ink px-3 py-1 text-[11px] font-medium text-white">
              Approve
            </button>
            <button type="button" className="rounded-full border border-black/10 px-3 py-1 text-[11px] font-medium text-landing-ink2">
              Reject
            </button>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-landing-ink text-[10px] font-semibold text-white">O</span>
          <div className="min-w-0">
            <p className="text-sm text-landing-ink">
              <span className="font-medium">Omar</span> approved the proposal
            </p>
            <p className="font-mono text-[11px] text-landing-ink3">seq #482 · just now</p>
          </div>
        </div>
      </div>
    </div>
  );
}

function HeroVisual() {
  return (
    <div className="relative">
      <span className="absolute -left-10 -top-8 z-10 hidden -rotate-6 rounded-2xl bg-white px-3.5 py-2.5 text-left shadow-[0_16px_40px_-16px_rgba(11,15,26,0.35)] sm:block">
        <span className="block font-mono text-[10px] uppercase tracking-wide text-landing-ink2">Scope</span>
        <span className="block font-serif text-lg italic text-landing-ink">read, propose</span>
      </span>
      <TimelineCard />
      <span className="absolute -bottom-5 -right-4 z-10 hidden rotate-3 items-center gap-2 rounded-full bg-white px-4 py-2 shadow-[0_16px_40px_-16px_rgba(11,15,26,0.35)] sm:flex">
        <span className="font-serif text-xl italic text-landing-accent">#483</span>
        <span className="font-mono text-[10px] uppercase tracking-wide text-landing-ink2">gapless seq</span>
      </span>
    </div>
  );
}

/* ------------------------------- pillars -------------------------------- */

function ConnectMock() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-4 rounded-2xl bg-[#ececea] p-5">
      <span className="rounded-xl bg-white px-3.5 py-2 text-xs font-medium text-landing-ink shadow-sm">
        Your workspace
      </span>
      <svg viewBox="0 0 200 40" className="h-7 w-36 text-black/10" aria-hidden="true">
        <path d="M100 0 V16 M100 16 L20 16 V32 M100 16 L100 32 M100 16 L180 16 V32" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {["Claude Code", "Cursor", "Any MCP client"].map((label) => (
          <span key={label} className="rounded-full bg-white px-2.5 py-1 font-mono text-[10px] text-landing-ink2 shadow-sm">
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ApproveMock() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col justify-center rounded-2xl bg-[#ececea] p-5">
      <div className="rounded-xl bg-white p-4 shadow-sm">
        <span className="rounded-full bg-black/[0.04] px-2 py-0.5 font-mono text-[10px] text-landing-ink2">scope: read,propose</span>
        <p className="mt-3 font-mono text-[12px] leading-snug text-landing-ink">
          wam_propose → update <span className="text-landing-accent">notes.md</span>
        </p>
        <div className="mt-4 flex items-center justify-between border-t border-black/[0.06] pt-3">
          <span className="text-xs text-landing-ink3">waiting on a human</span>
          <div className="flex gap-1.5">
            <span className="grid h-6 w-6 place-items-center rounded-full bg-landing-ink text-white">
              <IconCheck className="h-3 w-3" />
            </span>
            <span className="grid h-6 w-6 place-items-center rounded-full border border-black/10 text-landing-ink2">✕</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function LogMock() {
  const rows = [
    ["481", "Ava", "edited §2"],
    ["482", "Ava's agent", "proposed a rewrite"],
    ["483", "Omar", "approved #482"],
  ];
  return (
    <div className="flex aspect-[4/3] w-full flex-col justify-center rounded-2xl bg-[#ececea] p-5">
      <div className="overflow-hidden rounded-xl bg-white shadow-sm">
        {rows.map(([seq, actor, action], i) => (
          <div key={seq} className={`flex items-center gap-2.5 px-3.5 py-2.5 text-[11.5px] ${i !== rows.length - 1 ? "border-b border-black/[0.06]" : ""}`}>
            <span className="font-mono text-landing-ink3">#{seq}</span>
            <span className="font-medium text-landing-ink">{actor}</span>
            <span className="min-w-0 truncate text-landing-ink2">{action}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const PILLARS = [
  {
    n: "01",
    title: "Bring the agent you already use",
    desc: "Any MCP client attaches with one token — Claude, Cursor, a custom script. No migration, no new agent to learn.",
    mock: ConnectMock,
  },
  {
    n: "02",
    title: "Every write waits for a human",
    desc: "Agent tokens default to read + propose. A write only lands after a member approves it — full stop.",
    mock: ApproveMock,
  },
  {
    n: "03",
    title: "One attributed, replayable log",
    desc: "Every action appends to a gapless, per-workspace sequence. Replay from seq 0 and see exactly how you got here.",
    mock: LogMock,
  },
];

/* -------------------------------- process -------------------------------- */

const STEPS = [
  { title: "Attach an agent", meta: "MCP · one token", desc: "Create an agent in the workspace UI, get a token once, and point any MCP client at the bridge." },
  { title: "Propose a change", meta: "wam_propose", desc: "The agent's default scope is read + propose — it can look and suggest, never write directly." },
  { title: "Review & approve", meta: "human in the loop", desc: "A teammate approves or rejects from the shared timeline. A decision can't be made twice." },
  { title: "Replay the log", meta: "gapless seq", desc: "Every action — human or agent — is appended once, in order, attributed. Anyone can reconstruct how the workspace got here." },
];

function StepMock({ index }: { index: number }) {
  if (index === 0) {
    return (
      <div className="overflow-hidden rounded-2xl bg-landing-dark font-mono text-[11.5px] leading-relaxed text-[#d8d2bf] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.5)]">
        <div className="flex items-center gap-1.5 px-4 py-3" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
          <span className="ml-2 text-[10px] text-[#8a836a]">mcp.config.json</span>
        </div>
        <pre className="overflow-x-auto px-4 pb-4">{`{
  "mcpServers": {
    "wam": {
      "command": "npx",
      "args": ["tsx", ".../mcp/src/index.ts"],
      "env": {
        "WAM_AGENT_TOKEN": "wam_...",
        "WAM_URL": "http://localhost:4000"
      }
    }
  }
}`}</pre>
      </div>
    );
  }
  if (index === 1) {
    return (
      <div className="rounded-2xl bg-white p-5 shadow-sm">
        <p className="font-mono text-[10px] uppercase tracking-wide text-landing-ink3">Shared timeline</p>
        <div className="mt-3 rounded-xl bg-landing-accent-soft p-3.5">
          <p className="font-mono text-[12px] text-landing-ink">wam_propose → rewrite §2</p>
          <span className="mt-2 inline-block rounded-full bg-landing-accent px-2 py-0.5 text-[10px] font-medium text-white">pending</span>
        </div>
      </div>
    );
  }
  if (index === 2) {
    return (
      <div className="rounded-2xl bg-white p-5 shadow-sm">
        <p className="font-mono text-[10px] uppercase tracking-wide text-landing-ink3">Shared timeline</p>
        <div className="mt-3 rounded-xl bg-[#ececea] p-3.5">
          <p className="font-mono text-[12px] text-landing-ink3 line-through">wam_propose → rewrite §2</p>
          <p className="mt-2 flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-700">
            <IconCheck className="h-3.5 w-3.5" /> Approved by Ava · seq #482
          </p>
        </div>
      </div>
    );
  }
  return <LogMock />;
}

/* --------------------------------- data ---------------------------------- */

const TECH = ["MCP", "Yjs CRDT", "WebSocket", "SQLite", "TypeScript", "React"];

const SWITCH_ROWS = [
  { n: "01", title: "The screen-share standup", body: "Nobody has to narrate what their agent did overnight — it's already in the timeline, attributed and timestamped.", tag: "async" },
  { n: "02", title: "The silent rewrite", body: "An agent can't touch shared state unannounced. Every change sits as a proposal until a teammate signs off.", tag: "approval gate" },
  { n: "03", title: "The mystery diff", body: "Concurrent edits — human or agent — merge through the same CRDT document instead of clobbering each other.", tag: "CRDT" },
];

const TRUST = [
  { n: "01", title: "Scoped agent tokens", body: "Read, propose, or write — granted explicitly per agent, never assumed." },
  { n: "02", title: "Approval gate", body: "A write only lands after a human decision, and that decision can't be made twice." },
  { n: "03", title: "Gapless event log", body: "Every action recorded once, in order, attributed to the actor that made it." },
  { n: "04", title: "CRDT-safe documents", body: "Concurrent human and agent edits merge through Yjs instead of overwriting." },
  { n: "05", title: "Self-hosted", body: "Runs on your infrastructure. Postgres and Redis pub/sub swap in for multi-node." },
  { n: "06", title: "Open source", body: "Read every line that touches your data — the repo is public on GitHub." },
];

/* --------------------------------- page ---------------------------------- */

export default function Landing() {
  const [activeStep, setActiveStep] = useState(0);

  return (
    <div className="min-h-screen bg-landing-bg font-sans text-landing-ink [color-scheme:light]">
      {/* nav */}
      <div className="sticky top-3 z-40 px-3 sm:px-4">
        <Container className="!px-0">
          <nav className="flex items-center justify-between rounded-full border border-black/[0.05] bg-white/95 py-2 pl-2 pr-2.5 shadow-[0_8px_30px_-12px_rgba(11,15,26,0.25)] backdrop-blur">
            <a href="#top" className="flex items-center gap-2 rounded-full py-1 pl-1.5 pr-3">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-landing-accent text-xs font-bold text-white">W</span>
              <span className="text-sm font-semibold tracking-tight">WAM</span>
            </a>
            <div className="hidden items-center gap-6 md:flex">
              <a href="#how-it-works" className="text-sm text-landing-ink2 transition-colors hover:text-landing-ink">
                How it works
              </a>
              <a href="#security" className="text-sm text-landing-ink2 transition-colors hover:text-landing-ink">
                Security
              </a>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="text-sm text-landing-ink2 transition-colors hover:text-landing-ink">
                Docs
              </a>
            </div>
            <div className="flex items-center gap-3">
              <Link to="/login" className="hidden text-sm font-medium text-landing-ink2 hover:text-landing-ink sm:block">
                Sign in
              </Link>
              <PillButton to="/login">Get started</PillButton>
            </div>
          </nav>
        </Container>
      </div>

      <main className="space-y-3 px-3 pb-3 pt-3 sm:space-y-4 sm:px-4 sm:pb-4 sm:pt-4">
        {/* hero */}
        <section
          id="top"
          className="relative overflow-hidden rounded-[32px] bg-[radial-gradient(120%_100%_at_85%_0%,#f7ded0_0%,#e9e7de_46%)] sm:rounded-[40px]"
        >
          <Container className="grid gap-14 py-20 md:py-28 lg:grid-cols-2 lg:items-center lg:gap-8">
            <div>
              <div className="flex items-center gap-3 font-mono text-xs uppercase tracking-[0.14em] text-landing-ink2">
                <span className="flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Self-hosted · open source
                </span>
              </div>
              <p className="mt-6 font-mono text-xs uppercase tracking-[0.14em] text-landing-accent">
                Multiplayer workspace · MCP-native
              </p>
              <h1 className="mt-3 text-balance font-serif text-display font-normal leading-[1.02] text-landing-ink">
                One workspace,
                <br />
                <em className="text-landing-accent not-italic italic">built for humans and agents.</em>
              </h1>
              <p className="mt-6 max-w-md text-pretty text-lg leading-relaxed text-landing-ink2">
                Working with an agent today is single-player. WAM gives a small team one live workspace — every
                proposal, edit, and tool call lands in a shared, attributed timeline, gated by human approval.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-4">
                <PillButton to="/login">Get started</PillButton>
                <a href="#how-it-works" className="text-sm font-medium text-landing-ink2 underline decoration-landing-ink/20 decoration-2 underline-offset-4 transition-colors hover:text-landing-ink hover:decoration-landing-accent">
                  See how it works ↓
                </a>
              </div>
            </div>
            <HeroVisual />
          </Container>
        </section>

        {/* tech row */}
        <section className="py-6">
          <Container>
            <p className="text-center text-sm text-landing-ink2">Speaks the protocols you already run.</p>
            <ul className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {TECH.map((t) => (
                <li key={t}>
                  <Chip>{t}</Chip>
                </li>
              ))}
            </ul>
          </Container>
        </section>

        {/* pillars */}
        <section id="how-it-works" className="scroll-mt-24 py-10 md:py-14">
          <Container>
            <Eyebrow n="01" label="How it works" />
            <Headline lead="Built like infrastructure," accent="not a chat window." className="mt-3 max-w-xl" />
            <p className="mt-5 max-w-lg text-pretty leading-relaxed text-landing-ink2">
              The primitives a team needs to actually trust an agent with shared work.
            </p>
            <div className="mt-12 grid gap-6 lg:grid-cols-3">
              {PILLARS.map((p) => (
                <div key={p.title} className="rounded-[28px] bg-white p-5 shadow-[0_1px_2px_rgba(11,15,26,0.04)]">
                  <p.mock />
                  <p className="mt-5 font-serif text-2xl italic text-landing-accent">{p.n}</p>
                  <h3 className="mt-1 text-lg font-medium text-landing-ink">{p.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-landing-ink2">{p.desc}</p>
                </div>
              ))}
            </div>
          </Container>
        </section>

        {/* process */}
        <section className="rounded-[32px] bg-white py-14 sm:rounded-[40px] md:py-20">
          <Container>
            <Eyebrow n="02" label="End to end" />
            <Headline lead="Watch a write" accent="reach the document." className="mt-3 max-w-xl" />

            <div className="mt-8 inline-flex flex-wrap items-center gap-1.5 rounded-full bg-[#ececea] p-1.5">
              {STEPS.map((s, i) => (
                <span key={s.title} className="flex items-center">
                  <button
                    type="button"
                    onClick={() => setActiveStep(i)}
                    className={`rounded-full px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${
                      i === activeStep ? "bg-landing-ink text-white" : "text-landing-ink2 hover:text-landing-ink"
                    }`}
                  >
                    {s.title}
                  </button>
                  {i < STEPS.length - 1 && <span className="px-1 text-landing-ink3">→</span>}
                </span>
              ))}
            </div>

            <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_minmax(0,420px)] lg:gap-16">
              <ul>
                {STEPS.map((step, i) => {
                  const active = i === activeStep;
                  return (
                    <li key={step.title} className="relative border-b border-black/[0.06] pl-5 last:border-b-0">
                      <span aria-hidden="true" className={`absolute left-0 top-0 h-full w-[2px] transition-colors ${active ? "bg-landing-accent" : "bg-black/10"}`} />
                      <button type="button" onClick={() => setActiveStep(i)} className="w-full cursor-pointer py-5 text-left">
                        <span className="flex items-center gap-4">
                          <span className={`font-serif text-2xl italic ${active ? "text-landing-ink" : "text-landing-ink2"}`}>{step.title}</span>
                          <span className="ml-auto hidden font-mono text-[11px] text-landing-ink3 sm:block">{step.meta}</span>
                        </span>
                        {active && <span className="mt-2 block max-w-md text-sm leading-relaxed text-landing-ink2">{step.desc}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="lg:sticky lg:top-24">
                <StepMock index={activeStep} />
              </div>
            </div>
          </Container>
        </section>

        {/* what it replaces */}
        <section className="py-10 md:py-14">
          <Container>
            <Eyebrow n="03" label="Why teams switch" />
            <Headline lead="No more pasted" accent="transcripts." className="mt-3 max-w-xl" />

            <div className="mt-10 overflow-hidden rounded-[28px] border border-landing-accent/15 bg-white shadow-[0_1px_2px_rgba(11,15,26,0.04)]">
              {SWITCH_ROWS.map((r, i) => (
                <div
                  key={r.n}
                  className={`flex flex-col gap-3 px-6 py-6 sm:flex-row sm:items-center sm:gap-6 sm:px-8 ${
                    i !== SWITCH_ROWS.length - 1 ? "border-b border-black/[0.06]" : ""
                  }`}
                >
                  <span className="font-serif text-2xl italic text-landing-accent sm:w-10">{r.n}</span>
                  <div className="flex-1">
                    <h3 className="font-serif text-xl text-landing-ink">{r.title}</h3>
                    <p className="mt-1 max-w-xl text-sm leading-relaxed text-landing-ink2">{r.body}</p>
                  </div>
                  <Chip>{r.tag}</Chip>
                </div>
              ))}
            </div>
          </Container>
        </section>

        {/* security */}
        <section id="security" className="scroll-mt-24 py-10 md:py-14">
          <Container>
            <Eyebrow n="04" label="Security" />
            <Headline lead="Built for teams who want to see" accent="everything an agent does." className="mt-3 max-w-2xl" />
            <p className="mt-5 max-w-lg text-pretty leading-relaxed text-landing-ink2">
              What's true today — not a compliance checklist.
            </p>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {TRUST.map((t) => (
                <div key={t.n} className="rounded-[22px] bg-white p-6 shadow-[0_1px_2px_rgba(11,15,26,0.04)]">
                  <p className="font-serif text-2xl italic text-landing-accent">{t.n}</p>
                  <h3 className="mt-2 text-base font-medium text-landing-ink">{t.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-landing-ink2">{t.body}</p>
                </div>
              ))}
            </div>
          </Container>
        </section>

        {/* dark quick-start panel */}
        <section className="overflow-hidden rounded-[32px] bg-landing-dark sm:rounded-[40px]">
          <Container className="grid gap-10 py-16 md:py-20 lg:grid-cols-2 lg:items-center lg:gap-16">
            <div className="overflow-hidden rounded-2xl bg-black/40 font-mono text-[12.5px] leading-relaxed text-[#d8d2bf]">
              <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-3" aria-hidden="true">
                <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
                <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
              </div>
              <pre className="overflow-x-auto p-5">{`git clone ${REPO_URL}.git
cd WAM
cp .env.example .env
npm install && npm run seed
npm run dev`}</pre>
              <p className="border-t border-white/10 px-5 py-3 text-[11px] text-white/40">
                Seeded demo account: omar@wam.dev / password123
              </p>
            </div>
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.14em] text-white/40">Two minutes to first agent</p>
              <h2 className="mt-3 font-serif text-h2 font-normal leading-[1.05] text-white">
                Clone it,
                <br />
                <em className="text-landing-peach not-italic italic">and ship.</em>
              </h2>
              <div className="mt-8">
                <PillButton href={REPO_URL} target="_blank" variant="light">
                  <IconGithub className="h-3.5 w-3.5" /> View on GitHub
                </PillButton>
              </div>
            </div>
          </Container>
        </section>

        {/* footer cta */}
        <section className="overflow-hidden rounded-[32px] bg-gradient-to-br from-landing-peach to-landing-peach-deep sm:rounded-[40px]">
          <Container className="py-16 md:py-20">
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-landing-ink/60">Ready when you are</p>
            <h2 className="mt-4 max-w-xl text-balance font-serif text-h2 font-normal leading-[1.03] text-landing-ink">
              Give your team
              <br />
              <em className="text-landing-ink not-italic italic">the workspace back.</em>
            </h2>
            <div className="mt-8">
              <TextLink to="/login">
                <span className="font-serif text-2xl italic">Sign in and open one</span>
                <IconArrow className="h-4 w-4" />
              </TextLink>
            </div>

            <div className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-black/10 pt-6 text-sm text-landing-ink/60">
              <span>© 2026 WAM</span>
              <div className="flex items-center gap-5">
                <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-landing-ink">
                  GitHub
                </a>
              </div>
              <a href="#top" className="hover:text-landing-ink">
                Back to top ↑
              </a>
            </div>
          </Container>
        </section>
      </main>
    </div>
  );
}
