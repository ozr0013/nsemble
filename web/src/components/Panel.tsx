import type { ReactNode } from "react";

/** A frosted panel with a mono label, the unit every screen is built from. */
export default function Panel({
  label,
  right,
  children,
  className = "",
  bodyClassName = "",
}: {
  label: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <div className="panel-head">
        <span className="label truncate">{label}</span>
        {right && <span className="flex shrink-0 items-center gap-2">{right}</span>}
      </div>
      <div className={`scroll min-h-0 flex-1 overflow-y-auto ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function LiveDot({ on = true }: { on?: boolean }) {
  return (
    <span className="relative inline-flex h-2 w-2">
      {on && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-landing-accent-light opacity-60" />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${on ? "bg-landing-accent-light" : "bg-white/20"}`} />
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
