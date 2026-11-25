import type { ReactNode } from "react";
import type { Tint } from "../lib/colors";

/** The author's color for shared code; an agent's is the lighter shade, with a ring like the app's agent dot. */
export function Dot({ tint, agent }: { tint: Tint; agent: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${agent ? "ring-1 ring-white/50" : ""}`}
      style={{ background: tint.ink }}
    />
  );
}

/** Marks files changed since you last opened a session, in its author's color. */
export function NewBadge({ tint, children = "NEW" }: { tint: Tint; children?: ReactNode }) {
  return (
    <span className="shrink-0 rounded px-1 py-px font-mono text-[9.5px] font-medium tracking-wide" style={{ color: tint.ink, background: tint.wash }}>
      {children}
    </span>
  );
}
