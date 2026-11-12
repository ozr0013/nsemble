import Panel from "./Panel";

/** Three first steps for a new workspace. Hides itself once all are done. */
export default function Onboarding({
  hasPlan,
  hasAgent,
  hasTeammate,
  onOpenTeam,
}: {
  hasPlan: boolean;
  hasAgent: boolean;
  hasTeammate: boolean;
  onOpenTeam: () => void;
}) {
  const steps = [
    { label: "Set a plan", done: hasPlan },
    { label: "Attach an agent", done: hasAgent },
    { label: "Invite a teammate", done: hasTeammate },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;

  return (
    <Panel label="Get started" right={<span className="text-[11px] text-app-muted">{3 - left} of 3</span>} className="shrink-0" bodyClassName="px-4 py-2">
      <ul className="space-y-1 text-[13px]">
        {steps.map((s) => (
          <li key={s.label}>
            <button
              onClick={onOpenTeam}
              disabled={s.done}
              className={`flex w-full items-center gap-2 text-left transition ${s.done ? "text-app-muted line-through" : "hover:text-app-accent"}`}
            >
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border text-[9px] ${
                  s.done ? "border-app-accent/60 text-app-accent" : "border-app-line/25"
                }`}
              >
                {s.done ? "✓" : ""}
              </span>
              {s.label}
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
