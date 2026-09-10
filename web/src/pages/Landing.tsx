import { useEffect, useState } from "react";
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

function IconX({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/* -------------------------------- primitives ------------------------------ */

function Container({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`mx-auto w-full max-w-[1180px] px-5 sm:px-8 ${className}`}>{children}</div>;
}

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
      ? "bg-landing-ink text-landing-bg hover:bg-black"
      : "bg-landing-accent text-landing-ink hover:bg-white";
  const inner = (
    <span className={`inline-flex items-center gap-2.5 rounded-full py-2 pl-4 pr-2 text-sm font-medium transition-colors ${cls}`}>
      {children}
      <span className="grid h-6 w-6 place-items-center rounded-full bg-black/15">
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

function SectionHead({ label, title, sub }: { label?: string; title: string; sub?: string }) {
  return (
    <div className="max-w-2xl">
      {label && <p className="eyebrow text-landing-ink">{label}</p>}
      <h2 className={`text-h2 font-semibold leading-[1.08] text-landing-ink ${label ? "mt-3" : ""}`}>{title}</h2>
      {sub && <p className="mt-4 max-w-lg text-pretty leading-relaxed text-landing-ink2">{sub}</p>}
    </div>
  );
}

/* ------------------------------- hero logbook ----------------------------- */

function LogbookCard() {
  return (
    <div className="border border-landing-ink bg-white">
      <div className="flex items-center gap-2 border-b border-landing-ink/15 px-4 py-3">
        <span className="h-2 w-2 rounded-full bg-emerald-500" />
        <span className="font-mono text-[11px] uppercase tracking-wide text-landing-ink2">Q3 pricing model · live</span>
        <span className="ml-auto font-mono text-[10px] text-landing-ink3">seq 481–483</span>
      </div>

      <div className="divide-y divide-landing-ink/10">
        <div className="flex items-start gap-3 px-4 py-3">
          <span className="mt-0.5 shrink-0 font-mono text-[10px] text-landing-ink3">481</span>
          <p className="min-w-0 text-sm text-landing-ink">
            <span className="font-medium">Ava</span> reworked the discount-tier section
            <span className="ml-2 text-xs text-landing-ink3">2m ago</span>
          </p>
        </div>

        <div className="bg-[#fbfbe9] px-4 py-3.5">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 shrink-0 font-mono text-[10px] text-landing-ink3">482</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm text-landing-ink">
                <span className="agent-dot" />
                <span className="font-medium">Ava's agent</span> proposes a change
              </p>
              <p className="mt-1 truncate font-mono text-[11px] text-landing-ink2">wam_propose → rewrite §2, discount tiers</p>
            </div>
            <span className="shrink-0 border border-landing-ink/30 px-2 py-0.5 font-mono text-[10px] uppercase text-landing-ink2">pending</span>
          </div>
          <div className="mt-3 flex gap-2 pl-6">
            <button type="button" className="flex items-center gap-1 bg-landing-ink px-2.5 py-1 font-mono text-[11px] text-landing-bg">
              <IconCheck className="h-3 w-3" /> Approve
            </button>
            <button type="button" className="flex items-center gap-1 border border-landing-ink/40 px-2.5 py-1 font-mono text-[11px] text-landing-ink2">
              <IconX className="h-3 w-3" /> Reject
            </button>
          </div>
        </div>

        <div className="flex items-start gap-3 px-4 py-3">
          <span className="mt-0.5 shrink-0 font-mono text-[10px] text-landing-ink3">483</span>
          <p className="min-w-0 text-sm text-landing-ink">
            <span className="font-medium">Omar</span> approved seq #482
            <span className="ml-2 text-xs text-landing-ink3">just now</span>
          </p>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- pillars -------------------------------- */

function ConnectMock() {
  return (
    <div className="dot-field flex aspect-[4/3] w-full flex-col items-center justify-center gap-4 border-b border-landing-ink/12 p-5">
      <span className="border border-landing-ink/25 bg-white px-3.5 py-2 text-xs font-medium text-landing-ink">
        Your workspace
      </span>
      <svg viewBox="0 0 200 40" className="h-7 w-36 text-landing-ink/25" aria-hidden="true">
        <path d="M100 0 V16 M100 16 L20 16 V32 M100 16 L100 32 M100 16 L180 16 V32" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-1.5">
        {["Claude Code", "Cursor", "Any MCP client"].map((label) => (
          <span key={label} className="border border-landing-ink/20 bg-white px-2.5 py-1 font-mono text-[10px] text-landing-ink2">
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ApproveMock() {
  return (
    <div className="dot-field flex aspect-[4/3] w-full flex-col justify-center border-b border-landing-ink/12 p-5">
      <div className="border border-landing-ink/25 bg-white p-4">
        <span className="border border-landing-ink/15 px-2 py-0.5 font-mono text-[10px] text-landing-ink2">scope: read, propose</span>
        <p className="mt-3 font-mono text-[12px] leading-snug text-landing-ink">
          wam_propose → update <span className="mark">notes.md</span>
        </p>
        <div className="mt-4 flex items-center justify-between border-t border-landing-ink/10 pt-3">
          <span className="text-xs text-landing-ink3">waiting on a human</span>
          <div className="flex gap-1.5">
            <span className="grid h-6 w-6 place-items-center bg-landing-ink text-landing-bg">
              <IconCheck className="h-3 w-3" />
            </span>
            <span className="grid h-6 w-6 place-items-center border border-landing-ink/30 text-landing-ink2">
              <IconX className="h-3 w-3" />
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function LogMock() {
  const rows = [
    ["481", "Ava", "edited §2", false],
    ["482", "Ava's agent", "proposed a rewrite", true],
    ["483", "Omar", "approved #482", false],
  ] as const;
  return (
    <div className="dot-field flex aspect-[4/3] w-full flex-col justify-center border-b border-landing-ink/12 p-5">
      <div className="border border-landing-ink/25 bg-white">
        {rows.map(([seq, actor, action, isAgent], i) => (
          <div key={seq} className={`flex items-center gap-2.5 px-3.5 py-2.5 text-[11.5px] ${i !== rows.length - 1 ? "border-b border-landing-ink/10" : ""}`}>
            <span className="font-mono text-landing-ink3">#{seq}</span>
            {isAgent && <span className="agent-dot" />}
            <span className="font-medium text-landing-ink">{actor}</span>
            <span className="min-w-0 truncate text-landing-ink2">{action}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------- showcase -------------------------------- */

function IconPlay({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M8 5.5v13l11-6.5-11-6.5Z" />
    </svg>
  );
}

function IconPause({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" />
      <rect x="14" y="5" width="4" height="14" />
    </svg>
  );
}

/** One isometric slab: a top face plus two shaded side faces. */
function Layer({ oy, dotted, delay }: { oy: number; dotted: boolean; delay: number }) {
  const t = 22;
  const top = `0,${oy - 50} 100,${oy} 0,${oy + 50} -100,${oy}`;
  const left = `-100,${oy} 0,${oy + 50} 0,${oy + 50 + t} -100,${oy + t}`;
  const right = `0,${oy + 50} 100,${oy} 100,${oy + t} 0,${oy + 50 + t}`;
  const fill = dotted ? "url(#stack-dots)" : "#ffffff";
  return (
    <g style={{ animation: "layer-drop .5s ease-out both", animationDelay: `${delay}ms` }}>
      <polygon points={left} fill={fill} fillOpacity={dotted ? 1 : 0.88} stroke="#17170f" strokeWidth="1.5" />
      <polygon points={right} fill={fill} fillOpacity={dotted ? 0.7 : 0.72} stroke="#17170f" strokeWidth="1.5" />
      <polygon points={top} fill={fill} stroke="#17170f" strokeWidth="1.5" />
    </g>
  );
}

function LayerStack({ replayKey }: { replayKey: number }) {
  return (
    <svg viewBox="-130 -80 260 300" className="h-full w-full" role="img" aria-label="Three stacked layers: a proposal, a review, and the merged document">
      <defs>
        <pattern id="stack-dots" width="8" height="8" patternUnits="userSpaceOnUse">
          <circle cx="1.4" cy="1.4" r="1.4" fill="#17170f" fillOpacity="0.55" />
        </pattern>
      </defs>
      <g key={replayKey}>
        <Layer oy={128} dotted delay={0} />
        <Layer oy={64} dotted delay={120} />
        <Layer oy={0} dotted={false} delay={240} />
      </g>
      <g style={{ animation: "layer-drop .5s ease-out both", animationDelay: "360ms" }} key={`badge-${replayKey}`}>
        <circle cx="58" cy="-22" r="30" fill="#eef22a" stroke="#17170f" strokeWidth="1.5" />
        <path d="M46 -22 51 -14 71 -32" fill="none" stroke="#17170f" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}

function AttachVisual() {
  return (
    <div className="flex flex-col items-center gap-5">
      <span className="border border-landing-ink bg-white px-4 py-2.5 text-sm font-medium text-landing-ink">Your workspace</span>
      <svg viewBox="0 0 220 44" className="h-9 w-48 text-landing-ink/30" aria-hidden="true">
        <path d="M110 0 V18 M110 18 L20 18 V36 M110 18 L110 36 M110 18 L200 18 V36" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {["Claude Code", "Cursor", "Any MCP client"].map((label) => (
          <span key={label} className="border border-landing-ink bg-white px-3 py-1.5 font-mono text-[11px] text-landing-ink2">
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function ProposeVisual() {
  return (
    <div className="w-full max-w-[280px] border border-landing-ink bg-white p-4">
      <span className="border border-landing-ink/20 px-2 py-0.5 font-mono text-[10px] text-landing-ink2">scope: read, propose</span>
      <p className="mt-3 font-mono text-[13px] leading-snug text-landing-ink">
        wam_propose → update <span className="mark">notes.md</span>
      </p>
      <div className="mt-4 flex items-center justify-between border-t border-landing-ink/15 pt-3">
        <span className="text-xs text-landing-ink3">waiting on a human</span>
        <span className="border border-amber-600/40 bg-amber-50 px-2 py-0.5 font-mono text-[10px] uppercase text-amber-700">pending</span>
      </div>
    </div>
  );
}

function ApproveVisual() {
  return (
    <div className="w-full max-w-[280px] border border-landing-ink bg-white p-4">
      <span className="border border-landing-ink/20 px-2 py-0.5 font-mono text-[10px] text-landing-ink2">scope: read, propose</span>
      <p className="mt-3 font-mono text-[13px] leading-snug text-landing-ink3 line-through">wam_propose → update notes.md</p>
      <div className="mt-4 flex items-center gap-1.5 border-t border-landing-ink/15 pt-3 text-[12.5px] font-medium text-emerald-700">
        <IconCheck className="h-3.5 w-3.5" /> Approved by Ava · seq #482
      </div>
    </div>
  );
}

type Scene = { tag: string; big: string; sub: string; body: string };

const SCENES: Scene[] = [
  {
    tag: "01 · Attach",
    big: "1 token",
    sub: "and any MCP client is in the room",
    body: "Claude, Cursor, or a script you wrote — point it at the bridge and it sees what a member sees.",
  },
  {
    tag: "02 · Propose",
    big: "Read + propose",
    sub: "the default scope for every agent",
    body: "An agent can look around and suggest a change. It cannot touch shared state without a human saying yes.",
  },
  {
    tag: "03 · Approve",
    big: "1 decision",
    sub: "made once, by a person",
    body: "A teammate approves or rejects from the timeline. The same proposal can't be decided twice.",
  },
  {
    tag: "04 · Merge",
    big: "Zero",
    sub: "merge conflicts, by construction",
    body: "The approved write and every concurrent edit pass through the same Yjs document.",
  },
  {
    tag: "05 · Replay",
    big: "Seq 0",
    sub: "replay the whole log, in order",
    body: "Every action — human or agent — appended once. Anyone can reconstruct exactly how the workspace got here.",
  },
];

const DWELL_MS = 3600;

function SceneVisual({ index, replayKey }: { index: number; replayKey: number }) {
  if (index === 0) return <AttachVisual />;
  if (index === 1) return <ProposeVisual />;
  if (index === 2) return <ApproveVisual />;
  if (index === 3) return <LayerStack replayKey={replayKey} />;
  return (
    <div className="w-full max-w-[360px]">
      <LogMock />
    </div>
  );
}

function Showcase() {
  const [index, setIndex] = useState(0);
  const [replayKey, setReplayKey] = useState(0);
  const [playing, setPlaying] = useState(true);

  // A viewer who has asked for less motion gets a still frame they drive by hand.
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.matches) setPlaying(false);
    const onChange = () => setPlaying(!mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  function goTo(i: number) {
    setIndex(i);
    setReplayKey((k) => k + 1);
    setPlaying(true);
  }

  function advance() {
    setIndex((i) => (i + 1) % SCENES.length);
    setReplayKey((k) => k + 1);
  }

  const scene = SCENES[index];

  return (
    <section className="dot-field-deep border-b border-landing-ink">
      <Container className="py-16 md:py-20">
        <div className="mb-8 flex gap-1.5">
          {SCENES.map((s, i) => (
            <button
              key={s.tag}
              type="button"
              onClick={() => goTo(i)}
              aria-label={`Jump to ${s.tag}`}
              aria-current={i === index}
              className="h-1 flex-1 overflow-hidden bg-landing-ink/15"
            >
              {i < index && <span className="block h-full w-full bg-landing-ink" />}
              {i === index && (
                <span
                  key={replayKey}
                  className="block h-full bg-landing-ink"
                  style={{ animation: `scene-fill ${DWELL_MS}ms linear forwards`, animationPlayState: playing ? "running" : "paused" }}
                  onAnimationEnd={advance}
                />
              )}
            </button>
          ))}
        </div>

        <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
          <div className="relative flex h-[280px] items-center justify-center sm:h-[340px]">
            <div key={replayKey} className="flex h-full w-full items-center justify-center">
              <SceneVisual index={index} replayKey={replayKey} />
            </div>
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-label={playing ? "Pause" : "Play"}
              className="absolute bottom-[10%] left-[10%] grid h-12 w-12 place-items-center rounded-full border border-landing-ink bg-landing-accent text-landing-ink shadow-[0_2px_0_#17170f] transition-transform hover:scale-105 active:scale-95"
            >
              {playing ? <IconPause className="h-4 w-4" /> : <IconPlay className="h-4 w-4 translate-x-[1px]" />}
            </button>
          </div>

          <div key={`copy-${index}`} style={{ animation: "scene-copy-in .4s ease-out both" }}>
            <span className="border border-landing-ink px-2.5 py-1 font-mono text-[11px] uppercase tracking-wide text-landing-ink2">{scene.tag}</span>
            <p className="mt-5 text-[3rem] font-bold leading-none text-landing-ink sm:text-[4rem]">{scene.big}</p>
            <p className="mt-2 text-2xl text-landing-ink2">{scene.sub}</p>
            <p className="mt-6 max-w-sm text-sm leading-relaxed text-landing-ink2">{scene.body}</p>
          </div>
        </div>
      </Container>
    </section>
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
      <div className="dot-field-dark border border-black font-mono text-[11.5px] leading-relaxed text-[#e7e4d3]">
        <div className="flex items-center gap-1.5 border-b border-white/10 px-4 py-3" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F57]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FEBC2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#28C840]" />
          <span className="ml-2 text-[10px] text-[#8a836a]">mcp.config.json</span>
        </div>
        <pre className="overflow-x-auto px-4 py-4">{`{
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
      <div className="border border-landing-ink/25 bg-white p-5">
        <p className="eyebrow">Shared timeline</p>
        <div className="mt-3 border border-landing-ink/20 bg-[#fbfbe9] p-3.5">
          <p className="font-mono text-[12px] text-landing-ink">wam_propose → rewrite §2</p>
          <span className="mt-2 inline-block border border-landing-ink/30 px-2 py-0.5 font-mono text-[10px] uppercase text-landing-ink2">pending</span>
        </div>
      </div>
    );
  }
  if (index === 2) {
    return (
      <div className="border border-landing-ink/25 bg-white p-5">
        <p className="eyebrow">Shared timeline</p>
        <div className="mt-3 border border-landing-ink/15 bg-landing-bg p-3.5">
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

const FACTS = ["MCP-NATIVE", "GAPLESS SEQ LOG", "YJS CRDT", "APPROVAL-GATED WRITES", "SELF-HOSTED", "OPEN SOURCE"];

const COMPARE_ROWS = [
  { label: "What an agent changed overnight", before: "Narrated on the next standup call", after: "Already in the timeline, attributed and timestamped" },
  { label: "An agent's write to shared state", before: "Lands silently, discovered later", after: "Sits as a proposal until a teammate approves it" },
  { label: "Two people editing at once", before: "Last save wins — someone's work vanishes", after: "Merges through the same CRDT document" },
  { label: "Reconstructing how you got here", before: "Scroll back through a chat transcript", after: "Replay the gapless log from seq 0" },
];

const TRUST = [
  { tag: "scope", title: "Scoped agent tokens", body: "Read, propose, or write — granted explicitly per agent, never assumed." },
  { tag: "gate", title: "Approval gate", body: "A write only lands after a human decision, and that decision can't be made twice." },
  { tag: "log", title: "Gapless event log", body: "Every action recorded once, in order, attributed to the actor that made it." },
  { tag: "crdt", title: "CRDT-safe documents", body: "Concurrent human and agent edits merge through Yjs instead of overwriting." },
  { tag: "host", title: "Self-hosted", body: "Runs on your infrastructure. Postgres and Redis pub/sub swap in for multi-node." },
  { tag: "src", title: "Open source", body: "Read every line that touches your data — the repo is public on GitHub." },
];

/* --------------------------------- page ---------------------------------- */

export default function Landing() {
  const [activeStep, setActiveStep] = useState(0);

  return (
    <div className="dot-field min-h-screen font-sans text-landing-ink [color-scheme:light]">
      {/* status ribbon */}
      <div className="flex items-center justify-center gap-2 border-b border-landing-ink bg-landing-accent px-3 py-1.5 text-center font-mono text-[11px] uppercase tracking-wide text-landing-ink">
        <span className="h-1.5 w-1.5 rounded-full bg-landing-ink" />
        Now shipping: conflicting proposals get flagged before you approve either one
      </div>

      {/* nav */}
      <div className="sticky top-0 z-40 border-b border-landing-ink bg-landing-bg/95 backdrop-blur">
        <Container>
          <nav className="flex items-center justify-between py-3.5">
            <a href="#top" className="flex items-center gap-2.5">
              <span className="grid h-7 w-7 place-items-center border border-landing-ink bg-landing-accent font-mono text-xs font-bold text-landing-ink">
                W
              </span>
              <span className="font-mono text-sm font-semibold tracking-tight">WAM</span>
            </a>
            <div className="hidden items-center gap-7 md:flex">
              <a href="#how-it-works" className="font-mono text-[12px] uppercase tracking-wide text-landing-ink2 transition-colors hover:text-landing-ink">
                How it works
              </a>
              <a href="#security" className="font-mono text-[12px] uppercase tracking-wide text-landing-ink2 transition-colors hover:text-landing-ink">
                Security
              </a>
              <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="font-mono text-[12px] uppercase tracking-wide text-landing-ink2 transition-colors hover:text-landing-ink">
                Repo ↗
              </a>
            </div>
            <div className="flex items-center gap-4">
              <Link to="/login" className="hidden font-mono text-[12px] uppercase tracking-wide text-landing-ink2 hover:text-landing-ink sm:block">
                Sign in
              </Link>
              <PillButton to="/login">Get started</PillButton>
            </div>
          </nav>
        </Container>
      </div>

      <main>
        {/* hero */}
        <section id="top" className="border-b border-landing-ink bg-landing-accent">
          <Container className="pt-12 sm:pt-16">
            <p
              className="select-none whitespace-nowrap font-pixel leading-none text-landing-ink"
              style={{ fontSize: "clamp(2rem, 9.5vw, 6.5rem)" }}
              aria-hidden="true"
            >
              WAM
            </p>
          </Container>
          <Container className="grid gap-14 pb-16 pt-10 md:pb-24 md:pt-14 lg:grid-cols-[1.2fr_1fr] lg:items-center lg:gap-14">
            <div>
              <p className="font-mono text-xs uppercase tracking-[0.12em] text-landing-ink/60">
                Multiplayer workspace · MCP-native
              </p>
              <h1 className="mt-3 max-w-xl text-balance font-sans text-display font-semibold text-landing-ink">
                One workspace for humans and the agents they run.
              </h1>
              <p className="mt-6 max-w-md text-pretty text-lg leading-relaxed text-landing-ink/75">
                Working with an agent today is single-player. WAM gives a small team one live workspace — every
                proposal, edit, and tool call lands in a shared, attributed timeline, gated by human approval.
              </p>
              <div className="mt-9 flex flex-wrap items-center gap-5">
                <Link to="/login" className="inline-flex items-center gap-2.5 border border-landing-ink bg-landing-ink px-5 py-2.5 text-sm font-medium text-landing-accent transition-colors hover:bg-black">
                  Get started
                  <IconArrow className="h-3.5 w-3.5" />
                </Link>
                <a href="#how-it-works" className="inline-flex items-center gap-2 border border-landing-ink px-5 py-2.5 font-mono text-[12px] uppercase tracking-wide text-landing-ink transition-colors hover:bg-landing-ink hover:text-landing-accent">
                  See how it works
                </a>
              </div>
              <p className="mt-8 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wide text-landing-ink/60">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-700" /> Self-hosted · open source
              </p>
            </div>
            <LogbookCard />
          </Container>
        </section>

        {/* facts ribbon */}
        <section className="overflow-hidden border-b border-landing-ink bg-landing-ink py-3">
          <div className="flex animate-[marquee_24s_linear_infinite] gap-10 whitespace-nowrap font-mono text-[11px] uppercase tracking-[0.16em] text-landing-bg/70">
            {[...FACTS, ...FACTS, ...FACTS].map((f, i) => (
              <span key={i} className="flex items-center gap-10">
                <span className="flex items-center gap-2">
                  <span className="h-1 w-1 rounded-full bg-landing-accent" /> {f}
                </span>
              </span>
            ))}
          </div>
        </section>

        <Showcase />

        {/* pillars */}
        <section id="how-it-works" className="scroll-mt-16 border-b border-landing-ink py-16 md:py-20">
          <Container>
            <SectionHead
              label="How it works"
              title="Built like infrastructure, not a chat window."
              sub="The primitives a team needs to actually trust an agent with shared work."
            />
            <div className="mt-12 grid border border-landing-ink lg:grid-cols-3">
              {PILLARS.map((p, i) => (
                <div key={p.title} className={`p-5 ${i !== PILLARS.length - 1 ? "border-b border-landing-ink lg:border-b-0 lg:border-r" : ""}`}>
                  <p.mock />
                  <p className="mt-5 font-mono text-xs text-landing-ink3">{p.n}</p>
                  <h3 className="mt-1 text-lg font-semibold text-landing-ink">{p.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-landing-ink2">{p.desc}</p>
                </div>
              ))}
            </div>
          </Container>
        </section>

        {/* process */}
        <section className="border-b border-landing-ink bg-white py-16 md:py-20">
          <Container>
            <SectionHead label="End to end" title="Watch a write reach the document." />

            <div className="mt-8 inline-flex flex-wrap items-center gap-1 border border-landing-ink p-1">
              {STEPS.map((s, i) => (
                <button
                  key={s.title}
                  type="button"
                  onClick={() => setActiveStep(i)}
                  className={`px-3 py-1.5 font-mono text-[11px] uppercase tracking-wide transition-colors ${
                    i === activeStep ? "bg-landing-ink text-landing-bg" : "text-landing-ink2 hover:bg-landing-bg"
                  }`}
                >
                  {String(i + 1).padStart(2, "0")} · {s.title}
                </button>
              ))}
            </div>

            <div className="mt-10 grid gap-10 lg:grid-cols-[1fr_minmax(0,420px)] lg:gap-16">
              <ul>
                {STEPS.map((step, i) => {
                  const active = i === activeStep;
                  return (
                    <li key={step.title} className="relative border-b border-landing-ink/15 pl-5 last:border-b-0">
                      <span aria-hidden="true" className={`absolute left-0 top-0 h-full w-[3px] transition-colors ${active ? "bg-landing-accent" : "bg-transparent"}`} />
                      <button type="button" onClick={() => setActiveStep(i)} className="w-full cursor-pointer py-5 text-left">
                        <span className="flex items-center gap-4">
                          <span className={`text-xl font-semibold ${active ? "text-landing-ink" : "text-landing-ink3"}`}>{step.title}</span>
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

        {/* comparison */}
        <section className="border-b border-landing-ink py-16 md:py-20">
          <Container>
            <SectionHead title="No more pasted transcripts." sub="What changes when a team puts an agent inside the workspace instead of next to it." />

            <div className="mt-10 overflow-x-auto">
              <table className="w-full min-w-[640px] border border-landing-ink text-left text-sm">
                <thead>
                  <tr className="border-b border-landing-ink font-mono text-[11px] uppercase tracking-wide text-landing-ink3">
                    <th className="w-1/3 px-4 py-3 font-medium">&nbsp;</th>
                    <th className="px-4 py-3 font-medium">Without WAM</th>
                    <th className="border-l border-landing-ink/15 bg-[#fbfbe9] px-4 py-3 font-medium text-landing-ink">With WAM</th>
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_ROWS.map((r, i) => (
                    <tr key={r.label} className={i !== COMPARE_ROWS.length - 1 ? "border-b border-landing-ink/15" : ""}>
                      <td className="px-4 py-4 font-medium text-landing-ink">{r.label}</td>
                      <td className="px-4 py-4 text-landing-ink3">{r.before}</td>
                      <td className="border-l border-landing-ink/15 bg-[#fbfbe9] px-4 py-4 text-landing-ink">
                        <span className="flex items-start gap-2">
                          <IconCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-landing-ink" />
                          {r.after}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Container>
        </section>

        {/* security */}
        <section id="security" className="scroll-mt-16 border-b border-landing-ink bg-white py-16 md:py-20">
          <Container>
            <SectionHead title="Built for teams who want to see everything an agent does." sub="What's true today — not a compliance checklist." />
            <div className="mt-10 grid border border-landing-ink sm:grid-cols-2 lg:grid-cols-3">
              {TRUST.map((t, i) => {
                const smRight = i % 2 === 0;
                const smBottom = i < TRUST.length - (TRUST.length % 2 === 0 ? 2 : 1);
                const lgRight = i % 3 !== 2;
                const lgBottom = i < TRUST.length - (TRUST.length % 3 === 0 ? 3 : TRUST.length % 3);
                return (
                  <div
                    key={t.title}
                    className={[
                      "border-landing-ink/15 p-6",
                      smRight ? "sm:border-r" : "",
                      smBottom ? "border-b sm:border-b" : "",
                      lgRight ? "lg:border-r" : "lg:border-r-0",
                      lgBottom ? "lg:border-b" : "lg:border-b-0",
                    ].join(" ")}
                  >
                    <span className="border border-landing-ink/25 px-1.5 py-0.5 font-mono text-[10px] uppercase text-landing-ink3">{t.tag}</span>
                    <h3 className="mt-3 text-base font-semibold text-landing-ink">{t.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-landing-ink2">{t.body}</p>
                  </div>
                );
              })}
            </div>
          </Container>
        </section>

        {/* dark quick-start panel */}
        <section className="dot-field-dark border-b border-black">
          <Container className="grid gap-10 py-16 md:py-20 lg:grid-cols-2 lg:items-center lg:gap-16">
            <div className="border border-white/15 bg-black/40 font-mono text-[12.5px] leading-relaxed text-[#e7e4d3]">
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
              <h2 className="mt-3 text-h2 font-semibold leading-[1.08] text-white">Clone it, and ship.</h2>
              <div className="mt-8">
                <PillButton href={REPO_URL} target="_blank" variant="light">
                  <IconGithub className="h-3.5 w-3.5" /> View on GitHub
                </PillButton>
              </div>
            </div>
          </Container>
        </section>

        {/* footer cta */}
        <section className="border-b border-landing-ink bg-landing-accent">
          <Container className="py-16 md:py-20">
            <p className="font-mono text-xs uppercase tracking-[0.14em] text-landing-ink/60">Ready when you are</p>
            <h2 className="mt-4 max-w-xl text-balance text-h2 font-semibold leading-[1.05] text-landing-ink">
              Give your team the workspace back.
            </h2>
            <div className="mt-8">
              <Link to="/login" className="inline-flex items-center gap-2 border border-landing-ink bg-landing-ink px-5 py-2.5 text-sm font-medium text-landing-bg transition-colors hover:bg-black">
                Sign in and open one
                <IconArrow className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="mt-14 flex flex-wrap items-center justify-between gap-4 border-t border-landing-ink/25 pt-6 font-mono text-xs uppercase tracking-wide text-landing-ink/70">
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
