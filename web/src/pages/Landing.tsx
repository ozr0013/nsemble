import { useState } from "react";
import { Link } from "react-router-dom";

const REPO_URL = "https://github.com/ozr0013/WAM";

/* ---------- tiny inline icons (no icon package in this project) ---------- */

function IconArrow({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M5 12h14" />
      <path d="m12 5 7 7-7 7" />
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

/* -------------------------------- shell -------------------------------- */

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full border border-landing-line2 bg-landing-surface px-3 py-1 text-xs font-medium text-landing-ink2">
      {children}
    </span>
  );
}

function Container({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`mx-auto w-full max-w-6xl px-6 ${className}`}>{children}</div>;
}

function SectionHeading({
  eyebrow,
  title,
  sub,
}: {
  eyebrow?: string;
  title: string;
  sub?: string;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)] lg:items-start lg:gap-16">
      <div>
        {eyebrow && (
          <p className="mb-3 text-xs font-semibold uppercase tracking-[0.14em] text-landing-accent">{eyebrow}</p>
        )}
        <h2 className="max-w-2xl text-balance text-h2 font-medium leading-tight text-landing-ink">{title}</h2>
      </div>
      {sub && <p className="text-pretty text-base leading-relaxed text-landing-ink2 lg:pt-[3px]">{sub}</p>}
    </div>
  );
}

/* ------------------------------- hero mock ------------------------------ */

function TimelineMock() {
  return (
    <div className="overflow-hidden rounded-xl border border-landing-line2 bg-landing-surface shadow-[0_24px_60px_-24px_rgba(24,22,15,0.25)]">
      <div className="relative flex items-center border-b border-landing-line px-4 py-2.5">
        <span className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
        </span>
        <span className="pointer-events-none absolute inset-x-0 truncate px-16 text-center text-xs text-landing-ink2">
          Q3 pricing model · shared workspace
        </span>
        <span className="ml-auto flex -space-x-1.5">
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-landing-surface bg-landing-ink text-[10px] font-semibold text-white">O</span>
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-landing-surface bg-landing-accent text-[10px] font-semibold text-white">P</span>
          <span className="grid h-6 w-6 place-items-center rounded-full border-2 border-landing-surface bg-landing-surface2 text-[10px] font-semibold text-landing-ink2">+2</span>
        </span>
      </div>

      <div className="flex flex-col gap-3 p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-landing-accent text-[10px] font-semibold text-white">P</span>
          <div className="min-w-0">
            <p className="text-sm text-landing-ink">
              <span className="font-medium">Priya</span> reworked the discount-tier section
            </p>
            <p className="font-mono text-[11px] text-landing-ink3">seq #481 · 2m ago</p>
          </div>
        </div>

        <div className="rounded-lg border border-landing-accent/25 bg-landing-accent-soft p-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-landing-ink text-white">
              <IconAgent className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-landing-ink">
                <span className="font-medium">Priya's agent</span> proposes a change
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] text-landing-ink2">
                wam_propose → rewrite §2 “Discount tiers”
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-landing-ink px-2 py-0.5 text-[10px] font-medium text-white">
              pending
            </span>
          </div>
          <div className="mt-3 flex gap-2 pl-9">
            <button type="button" className="rounded-md bg-landing-ink px-2.5 py-1 text-[11px] font-medium text-white">
              Approve
            </button>
            <button type="button" className="rounded-md border border-landing-line2 px-2.5 py-1 text-[11px] font-medium text-landing-ink2">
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

        <div className="flex items-start gap-3 opacity-70">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-landing-ink text-white">
            <IconAgent className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm text-landing-ink">
              <span className="font-medium">Omar's agent</span> found a rounding bug in the annual-plan calc
            </p>
            <p className="font-mono text-[11px] text-landing-ink3">seq #483 · just now</p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- pillars -------------------------------- */

function ConnectMock() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-6 rounded-2xl border border-landing-line bg-landing-surface2 p-6">
      <span className="rounded-lg border border-landing-line2 bg-landing-surface px-4 py-2 text-sm font-medium text-landing-ink shadow-sm">
        Your workspace
        <span className="ml-2 font-mono text-[10px] text-landing-ink3">MCP server</span>
      </span>
      <svg viewBox="0 0 200 40" className="h-8 w-40 text-landing-line2" aria-hidden="true">
        <path d="M100 0 V16 M100 16 L20 16 V32 M100 16 L100 32 M100 16 L180 16 V32" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {["Claude Code", "Cursor", "Any MCP client"].map((label) => (
          <span key={label} className="rounded-full border border-landing-line2 bg-landing-surface px-3 py-1.5 text-xs font-medium text-landing-ink2">
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ApproveMock() {
  return (
    <div className="flex aspect-[4/3] w-full flex-col justify-center rounded-2xl border border-landing-line bg-landing-surface2 p-6">
      <div className="rounded-xl border border-landing-line2 bg-landing-surface p-4 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-landing-ink/5 px-2 py-0.5 font-mono text-[10px] text-landing-ink2">scope: read,propose</span>
        </div>
        <p className="mt-3 font-mono text-[12px] leading-snug text-landing-ink">
          wam_propose → update <span className="text-landing-accent">notes.md</span> §Runbook
        </p>
        <div className="mt-4 flex items-center justify-between border-t border-landing-line pt-3">
          <span className="text-xs text-landing-ink3">waiting on a human</span>
          <div className="flex gap-1.5">
            <button type="button" className="grid h-7 w-7 place-items-center rounded-md bg-landing-ink text-white">
              <IconCheck className="h-3.5 w-3.5" />
            </button>
            <button type="button" className="grid h-7 w-7 place-items-center rounded-md border border-landing-line2 text-landing-ink2">
              ✕
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function LogMock() {
  const rows = [
    ["479", "Omar", "created workspace"],
    ["480", "Priya", "joined"],
    ["481", "Priya", "edited §2"],
    ["482", "Priya's agent", "proposed a rewrite"],
    ["483", "Omar", "approved #482"],
  ];
  return (
    <div className="flex aspect-[4/3] w-full flex-col justify-center rounded-2xl border border-landing-line bg-landing-surface2 p-6">
      <div className="overflow-hidden rounded-xl border border-landing-line2 bg-landing-surface shadow-sm">
        {rows.map(([seq, actor, action], i) => (
          <div
            key={seq}
            className={`flex items-center gap-2.5 px-3 py-2 text-[11.5px] ${i !== rows.length - 1 ? "border-b border-landing-line" : ""}`}
          >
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
    title: "Bring the agent you already use",
    desc: "Any MCP client attaches with one token — Claude, Cursor, a custom script. No migration, no new agent to learn.",
    mock: ConnectMock,
  },
  {
    title: "Every write waits for a human",
    desc: "Agent tokens default to read + propose. A write only lands after a member approves it — full stop.",
    mock: ApproveMock,
  },
  {
    title: "One attributed, replayable log",
    desc: "Every action appends to a gapless, per-workspace sequence. Replay from seq 0 and see exactly how you got here.",
    mock: LogMock,
  },
];

/* -------------------------------- process -------------------------------- */

const STEPS = [
  {
    title: "Attach an agent",
    meta: "MCP · one token",
    desc: "Create an agent in the workspace UI, get a token once, and point any MCP client at the bridge.",
  },
  {
    title: "Propose a change",
    meta: "wam_propose",
    desc: "The agent's default scope is read + propose — it can look and suggest, never write directly.",
  },
  {
    title: "Review & approve",
    meta: "human in the loop",
    desc: "A teammate approves or rejects from the shared timeline. A decision can't be made twice.",
  },
  {
    title: "Replay the log",
    meta: "gapless seq",
    desc: "Every action — human or agent — is appended once, in order, attributed. Anyone can reconstruct how the workspace got here.",
  },
];

function StepMock({ index }: { index: number }) {
  if (index === 0) {
    return (
      <div className="overflow-hidden rounded-xl border border-white/10 bg-[#161409] font-mono text-[11.5px] leading-relaxed text-[#d8d2bf] shadow-[0_24px_60px_-24px_rgba(0,0,0,0.5)]">
        <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-2.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
          <span className="ml-2 text-[10px] text-[#8a836a]">mcp.config.json</span>
        </div>
        <pre className="overflow-x-auto p-4">{`{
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
      <div className="rounded-xl border border-landing-line2 bg-landing-surface p-5 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-landing-ink3">Shared timeline</p>
        <div className="mt-3 rounded-lg border border-landing-accent/25 bg-landing-accent-soft p-3">
          <p className="font-mono text-[12px] text-landing-ink">wam_propose → rewrite §2 “Discount tiers”</p>
          <span className="mt-2 inline-block rounded-full bg-landing-ink px-2 py-0.5 text-[10px] font-medium text-white">
            pending
          </span>
        </div>
      </div>
    );
  }
  if (index === 2) {
    return (
      <div className="rounded-xl border border-landing-line2 bg-landing-surface p-5 shadow-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-landing-ink3">Shared timeline</p>
        <div className="mt-3 rounded-lg border border-landing-line bg-landing-surface2 p-3">
          <p className="font-mono text-[12px] text-landing-ink line-through decoration-landing-ink3">
            wam_propose → rewrite §2 “Discount tiers”
          </p>
          <p className="mt-2 flex items-center gap-1.5 text-[11.5px] font-medium text-emerald-700">
            <IconCheck className="h-3.5 w-3.5" /> Approved by Priya · seq #482
          </p>
        </div>
      </div>
    );
  }
  return <LogMock />;
}

/* --------------------------------- page ---------------------------------- */

const TECH = ["MCP", "Yjs CRDT", "WebSocket", "SQLite", "TypeScript", "React"];

const SWITCH_CARDS = [
  {
    title: "The screen-share standup",
    body: "Nobody has to narrate what their agent did overnight. It's already in the timeline, attributed and timestamped.",
  },
  {
    title: "The silent rewrite",
    body: "An agent can't touch shared state unannounced. Every change sits as a proposal until a teammate signs off.",
  },
  {
    title: "The mystery diff",
    body: "Concurrent edits — human or agent — merge through the same CRDT document instead of clobbering each other.",
  },
];

const TRUST = [
  { title: "Scoped agent tokens", body: "Read, propose, or write — granted explicitly per agent, never assumed." },
  { title: "Approval gate", body: "A write only lands after a human decision, and that decision can't be made twice." },
  { title: "Gapless event log", body: "Every action recorded once, in order, attributed to the actor that made it." },
  { title: "CRDT-safe documents", body: "Concurrent human and agent edits merge through Yjs instead of overwriting." },
  { title: "Self-hosted", body: "Runs on your infrastructure. Postgres and Redis pub/sub swap in for multi-node." },
  { title: "Open source", body: "Read every line that touches your data — the repo is public on GitHub." },
];

export default function Landing() {
  const [activeStep, setActiveStep] = useState(0);

  return (
    <div className="min-h-screen bg-landing-bg font-sans text-landing-ink [color-scheme:light]">
      {/* nav */}
      <header className="sticky top-0 z-40 border-b border-landing-line bg-landing-bg/85 backdrop-blur">
        <Container className="flex h-16 items-center justify-between">
          <a href="#top" className="flex items-center gap-2">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-landing-ink text-xs font-bold text-white">W</span>
            <span className="text-sm font-semibold tracking-tight">WAM</span>
          </a>
          <nav className="hidden items-center gap-8 md:flex">
            <a href="#how-it-works" className="text-sm text-landing-ink2 transition-colors hover:text-landing-ink">
              How it works
            </a>
            <a href="#security" className="text-sm text-landing-ink2 transition-colors hover:text-landing-ink">
              Security
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-landing-ink2 transition-colors hover:text-landing-ink"
            >
              Docs
            </a>
          </nav>
          <div className="flex items-center gap-3">
            <Link to="/login" className="hidden text-sm font-medium text-landing-ink2 hover:text-landing-ink sm:block">
              Sign in
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 rounded-md bg-landing-ink px-3.5 py-2 text-sm font-medium text-white transition-colors hover:bg-black"
            >
              Get started <IconArrow className="h-3.5 w-3.5" />
            </Link>
          </div>
        </Container>
      </header>

      {/* hero */}
      <section id="top" className="border-b border-landing-line">
        <Container className="grid gap-12 py-16 md:py-24 lg:grid-cols-2 lg:items-center lg:gap-8">
          <div>
            <Pill>
              <span className="h-1.5 w-1.5 rounded-full bg-landing-accent" /> Self-hosted · built on MCP
            </Pill>
            <h1 className="mt-6 text-balance text-display font-medium leading-[1.04] text-landing-ink">
              Your team and their AI agents, in one workspace.
            </h1>
            <p className="mt-5 max-w-lg text-pretty text-lg leading-relaxed text-landing-ink2">
              Working with an agent today is single-player. WAM gives a small team one live workspace — every
              proposal, edit, and tool call lands in a shared, attributed timeline, gated by human approval.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-md bg-landing-ink px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-black"
              >
                Get started <IconArrow />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex items-center gap-2 rounded-md border border-landing-line2 bg-landing-surface px-4 py-2.5 text-sm font-medium text-landing-ink transition-colors hover:bg-landing-surface2"
              >
                See how it works <IconArrow />
              </a>
            </div>
          </div>
          <TimelineMock />
        </Container>
      </section>

      {/* tech row */}
      <section className="border-b border-landing-line bg-landing-surface">
        <Container className="py-10">
          <p className="text-center text-sm text-landing-ink2">Speaks the protocols you already run.</p>
          <ul className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
            {TECH.map((t) => (
              <li
                key={t}
                className="rounded-full border border-landing-line2 bg-landing-surface2 px-4 py-1.5 font-mono text-xs text-landing-ink2"
              >
                {t}
              </li>
            ))}
          </ul>
        </Container>
      </section>

      {/* pillars */}
      <section id="how-it-works" className="scroll-mt-16 border-b border-landing-line">
        <Container className="py-20 md:py-24">
          <SectionHeading
            eyebrow="How it works"
            title="Built like infrastructure, not a chat window."
            sub="The primitives a team needs to actually trust an agent with shared work."
          />
          <div className="mt-14 grid gap-x-8 gap-y-14 lg:grid-cols-3">
            {PILLARS.map((p) => (
              <div key={p.title}>
                <p.mock />
                <h3 className="mt-6 text-lg font-medium text-landing-ink">{p.title}</h3>
                <p className="mt-2 leading-relaxed text-landing-ink2">{p.desc}</p>
              </div>
            ))}
          </div>
        </Container>
      </section>

      {/* process */}
      <section className="border-b border-landing-line bg-landing-surface">
        <Container className="py-20 md:py-24">
          <SectionHeading
            eyebrow="End to end"
            title="Watch a write make it to the document."
            sub="Four steps. The same path for a person or an agent."
          />
          <div className="mt-14 grid gap-10 lg:grid-cols-[1fr_minmax(0,400px)] lg:gap-16">
            <ul>
              {STEPS.map((step, i) => {
                const active = i === activeStep;
                return (
                  <li key={step.title} className="relative border-b border-landing-line pl-5 last:border-b-0">
                    <span
                      aria-hidden="true"
                      className={`absolute left-0 top-0 h-full w-[2px] transition-colors ${
                        active ? "bg-landing-ink" : "bg-landing-line"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setActiveStep(i)}
                      className="w-full cursor-pointer py-5 text-left"
                    >
                      <span className="flex items-center gap-4">
                        <span className={`text-lg font-medium ${active ? "text-landing-ink" : "text-landing-ink2"}`}>
                          {step.title}
                        </span>
                        <span className="ml-auto hidden font-mono text-xs text-landing-ink3 sm:block">{step.meta}</span>
                      </span>
                      {active && (
                        <span className="mt-2 block max-w-md text-sm leading-relaxed text-landing-ink2">
                          {step.desc}
                        </span>
                      )}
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
      <section className="border-b border-landing-line">
        <Container className="py-20 md:py-24">
          <SectionHeading title="No more pasted transcripts." sub="What a shared workspace replaces." />
          <div className="mt-14 grid gap-6 md:grid-cols-3">
            {SWITCH_CARDS.map((c) => (
              <div key={c.title} className="rounded-xl border border-landing-line bg-landing-surface p-6">
                <h3 className="text-base font-medium text-landing-ink">{c.title}</h3>
                <p className="mt-2.5 text-sm leading-relaxed text-landing-ink2">{c.body}</p>
              </div>
            ))}
          </div>
        </Container>
      </section>

      {/* security / trust */}
      <section id="security" className="scroll-mt-16 border-b border-landing-line bg-landing-surface">
        <Container className="py-20 md:py-24">
          <SectionHeading
            eyebrow="Security"
            title="Built for teams who want to see everything an agent does."
            sub="What's true today — not a compliance checklist."
          />
          <dl className="mt-14 grid gap-x-10 gap-y-10 md:grid-cols-2 lg:grid-cols-3">
            {TRUST.map((t) => (
              <div key={t.title} className="border-t border-landing-line pt-6">
                <dt className="text-base font-medium text-landing-ink">{t.title}</dt>
                <dd className="mt-2.5 text-sm leading-relaxed text-landing-ink2">{t.body}</dd>
              </div>
            ))}
          </dl>
        </Container>
      </section>

      {/* cta */}
      <section className="bg-landing-dark">
        <Container className="grid gap-12 py-20 md:py-24 lg:grid-cols-2 lg:gap-16">
          <div>
            <h2 className="max-w-md text-balance text-h2 font-medium leading-tight text-white">
              Give your team the workspace back.
            </h2>
            <p className="mt-5 max-w-md text-pretty leading-relaxed text-white/60">
              Clone it, seed a demo workspace, and attach your first agent in a few minutes.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-md bg-white px-4 py-2.5 text-sm font-medium text-landing-ink transition-colors hover:bg-white/90"
              >
                Sign in <IconArrow />
              </Link>
              <a
                href={REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-md border border-white/20 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-white/10"
              >
                <IconGithub /> View on GitHub
              </a>
            </div>
          </div>
          <div className="overflow-hidden rounded-xl border border-landing-dark-line bg-black/40 font-mono text-[12.5px] leading-relaxed text-[#d8d2bf]">
            <div className="flex items-center gap-1.5 border-b border-landing-dark-line px-4 py-2.5" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
            </div>
            <pre className="overflow-x-auto p-4">{`git clone ${REPO_URL}.git
cd WAM
cp .env.example .env
npm install && npm run seed
npm run dev`}</pre>
            <p className="border-t border-landing-dark-line px-4 py-3 text-[11px] text-white/40">
              Seeded demo account: omar@wam.dev / password123
            </p>
          </div>
        </Container>
      </section>

      {/* footer */}
      <footer className="py-8">
        <Container className="flex flex-wrap items-center justify-between gap-4">
          <span className="text-sm text-landing-ink3">© 2026 WAM</span>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub"
            className="text-landing-ink3 transition-colors hover:text-landing-ink"
          >
            <IconGithub />
          </a>
        </Container>
      </footer>
    </div>
  );
}
