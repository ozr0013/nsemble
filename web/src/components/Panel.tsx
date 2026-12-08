import { createContext, useContext, type ReactNode } from "react";

/**
 * Inside a tab, a panel drops its own frame and becomes a section of the tab,
 * so the screen never shows boxes inside boxes.
 */
export const FlatPanels = createContext(false);

/** A frosted panel with a mono label, the unit every screen is built from. */
export default function Panel({
  label,
  right,
  handle,
  children,
  className = "",
  bodyClassName = "",
  flatHeader = true,
}: {
  label: ReactNode;
  right?: ReactNode;
  /** Before the label: a grip to drag the panel somewhere else (components/Dock.tsx). */
  handle?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Keep the header when flat. Off for a panel that is the whole tab, whose name the tab already shows. */
  flatHeader?: boolean;
}) {
  const flat = useContext(FlatPanels);
  return (
    <section className={`${flat ? "flex min-h-0 flex-col" : "panel"} ${className}`}>
      {(!flat || flatHeader) && (
        <div className={flat ? "flex shrink-0 items-center justify-between gap-2 px-3 pb-1 pt-2" : "panel-head"}>
          <span className="flex min-w-0 items-center gap-1.5">
            {handle}
            <span className="label truncate">{label}</span>
          </span>
          {right && <span className="flex shrink-0 items-center gap-2">{right}</span>}
        </div>
      )}
      <div className={`scroll min-h-0 flex-1 overflow-y-auto ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function LiveDot({ on = true }: { on?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2">
      {on && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-app-accent opacity-60" />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${on ? "bg-app-accent" : "bg-white/20"}`} />
    </span>
  );
}

export function clock(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}
