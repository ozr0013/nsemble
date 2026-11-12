/**
 * "How it fits together": the team's inputs on the left, nsemble in the
 * middle with what it provides above and below, the agents that attach on
 * the right — drawn live on a frosted panel over the coastal artwork. On
 * wide screens the panel sits where the artwork's own panel is, so the
 * landscape shows around it; on narrow screens the panel fills the card.
 */

const LEFT = [
  { label: "Team members", icon: "people" },
  { label: "Shared documents", icon: "doc" },
  { label: "Project goals", icon: "target" },
  { label: "Team decisions", icon: "chat" },
] as const;

const RIGHT = [
  { label: "Claude Code", icon: "code" },
  { label: "Codex", icon: "terminal" },
  { label: "Cursor", icon: "window" },
  { label: "MCP agents", icon: "nodes" },
] as const;

const TOP = ["Shared context", "Live timeline", "MCP"];
const BOTTOM = ["Proposals", "Human approval", "Attribution"];

type IconName = (typeof LEFT)[number]["icon"] | (typeof RIGHT)[number]["icon"];

/** 24×24 line glyphs, drawn at the given origin. */
function Glyph({ name, x, y }: { name: IconName; x: number; y: number }) {
  const common = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <g transform={`translate(${x} ${y})`} {...common}>
      {name === "people" && (
        <>
          <circle cx="9" cy="8" r="3.5" />
          <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
          <circle cx="17" cy="9" r="2.5" />
          <path d="M16 15a5 5 0 0 1 5.5 5" />
        </>
      )}
      {name === "doc" && (
        <>
          <path d="M6 3h8l5 5v13H6z" />
          <path d="M14 3v5h5M9 13h7M9 17h7" />
        </>
      )}
      {name === "target" && (
        <>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="5" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" />
        </>
      )}
      {name === "chat" && <path d="M4 5h16v11H9l-5 4z" />}
      {name === "code" && <path d="m8 7-5 5 5 5M16 7l5 5-5 5M14 4l-4 16" />}
      {name === "terminal" && <path d="m4 6 6 6-6 6M12 18h9" />}
      {name === "window" && (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M3 9h18M6.5 7h.01M9.5 7h.01" />
        </>
      )}
      {name === "nodes" && (
        <>
          <circle cx="6" cy="17" r="2.5" />
          <circle cx="12" cy="7" r="2.5" />
          <circle cx="18" cy="17" r="2.5" />
          <path d="m8 15 3-6M13 9l3 6" />
        </>
      )}
    </g>
  );
}

function SideBox({ x, y, label, icon }: { x: number; y: number; label: string; icon: IconName }) {
  return (
    <g>
      <rect x={x} y={y} width="290" height="78" rx="16" style={{ fill: "rgb(var(--night-line) / .05)", stroke: "rgb(var(--night-line) / .14)" }} />
      <Glyph name={icon} x={x + 30} y={y + 27} />
      <text x={x + 76} y={y + 46} fontSize="20" fontWeight="500" fill="currentColor">
        {label}
      </text>
    </g>
  );
}

function Chip({ cx, y, label, width }: { cx: number; y: number; label: string; width: number }) {
  return (
    <g>
      <rect x={cx - width / 2} y={y} width={width} height="44" rx="22" style={{ fill: "rgb(var(--night-line) / .05)", stroke: "rgb(var(--night-line) / .14)" }} />
      <text x={cx} y={y + 28} fontSize="16" textAnchor="middle" style={{ fill: "rgb(var(--night-text) / .78)" }}>
        {label}
      </text>
    </g>
  );
}

const LEFT_Y = [36, 140, 244, 348];
const TOP_CHIPS: [number, number][] = [
  [520, 170],
  [695, 150],
  [865, 90],
];
const BOTTOM_CHIPS: [number, number][] = [
  [485, 130],
  [650, 170],
  [820, 140],
];

export default function ConceptMap() {
  // Inline style, not attributes: SVG attributes can't read the theme's CSS variables.
  const line = { style: { stroke: "rgb(var(--night-line) / .3)", strokeWidth: 1.5, fill: "none" } };

  return (
    <div className="relative overflow-hidden rounded-[28px] ring-1 ring-night-line/[.1] md:aspect-[16/9]">
      <img src="/coast.jpg" alt="" aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full object-cover" />

      {/* On wide screens the panel is pinned over the artwork's own panel (a hair larger, so the frosted edge meets real landscape). */}
      <div className="glass-panel relative m-3 flex flex-col rounded-[22px] p-5 sm:m-4 sm:p-6 md:absolute md:left-[10%] md:top-[19.5%] md:m-0 md:h-[60.5%] md:w-[80%] md:p-6 lg:p-8">
        {/* wide: one diagram */}
        <svg
          viewBox="0 0 1320 480"
          preserveAspectRatio="xMidYMid meet"
          className="hidden min-h-0 w-full flex-1 text-night-text md:block"
          role="img"
          aria-label="nsemble sits between a team's members, documents, goals and decisions on one side and the agents they attach on the other, providing shared context, a live timeline, MCP, proposals, human approval and attribution."
        >
          {/* left bus */}
          {LEFT_Y.map((y) => (
            <path key={y} d={`M330 ${y + 39} H385`} {...line} />
          ))}
          <path d="M385 75 V387" {...line} />
          <path d="M385 240 H440" {...line} />
          {/* right bus */}
          {LEFT_Y.map((y) => (
            <path key={y} d={`M990 ${y + 39} H935`} {...line} />
          ))}
          <path d="M935 75 V387" {...line} />
          <path d="M935 240 H880" {...line} />
          {/* chip stems */}
          {TOP_CHIPS.map(([cx]) => (
            <path key={cx} d={`M${cx} 134 V180`} {...line} />
          ))}
          {BOTTOM_CHIPS.map(([cx]) => (
            <path key={cx} d={`M${cx} 300 V346`} {...line} />
          ))}

          {LEFT.map((b, i) => (
            <SideBox key={b.label} x={40} y={LEFT_Y[i]} label={b.label} icon={b.icon} />
          ))}
          {RIGHT.map((b, i) => (
            <SideBox key={b.label} x={990} y={LEFT_Y[i]} label={b.label} icon={b.icon} />
          ))}
          {TOP.map((t, i) => (
            <Chip key={t} cx={TOP_CHIPS[i][0]} width={TOP_CHIPS[i][1]} y={90} label={t} />
          ))}
          {BOTTOM.map((t, i) => (
            <Chip key={t} cx={BOTTOM_CHIPS[i][0]} width={BOTTOM_CHIPS[i][1]} y={346} label={t} />
          ))}

          {/* centre node */}
          <rect x="440" y="180" width="440" height="120" rx="22" fill="rgba(17,17,17,.9)" stroke="rgba(255,255,255,.22)" />
          <path
            transform="translate(530 215) scale(0.13)"
            fill="#ff6b47"
            d="M0 352V115A115 115 0 0 1 115 0C155 0 175 15 193 35L225 80C173 90 115 132 115 217V237A115 115 0 0 1 0 352ZM225 80C323 99 392 147 392 237V383C293 377 225 317 225 247Z"
          />
          <text x="600" y="256" fontFamily="Outfit, Inter, sans-serif" fontSize="46" fontWeight="700" letterSpacing="-1" fill="#f3f1ea">
            nsemble
          </text>
        </svg>

        {/* narrow: three stacked groups */}
        <div className="grid gap-5 md:hidden">
          {[
            ["Your team brings", LEFT.map((b) => b.label)],
            ["nsemble provides", [...TOP, ...BOTTOM]],
            ["Your agents attach", RIGHT.map((b) => b.label)],
          ].map(([title, items]) => (
            <div key={title as string}>
              <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-night-muted">{title as string}</p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {(items as string[]).map((t) => (
                  <span key={t} className="rounded-full bg-night-line/[.06] px-3 py-1.5 text-[13px] text-night-text ring-1 ring-night-line/[.1]">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>

        <p className="mt-5 font-mono text-[11px] uppercase tracking-[0.14em] text-night-faint md:mt-0">How it fits together</p>
      </div>
    </div>
  );
}
