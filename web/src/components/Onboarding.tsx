import type { ReactNode } from "react";
import Panel from "./Panel";

export type OnboardingStep = "plan" | "agent" | "invite";

/**
 * Three first steps for a new workspace, each going straight to where it's
 * done. Hides itself once all are done, or when the person closes it.
 */
export default function Onboarding({
  hasPlan,
  hasAgent,
  hasTeammate,
  onStep,
  handle,
  onClose,
}: {
  hasPlan: boolean;
  hasAgent: boolean;
  hasTeammate: boolean;
  onStep: (step: OnboardingStep) => void;
  /** A grip to move the card (components/Dock.tsx). */
  handle?: ReactNode;
  /** Closes the card for good (here, in this browser); Reset layout brings it back. */
  onClose?: () => void;
}) {
  const steps: { step: OnboardingStep; label: string; done: boolean }[] = [
    { step: "plan", label: "Set a plan", done: hasPlan },
    { step: "agent", label: "Add an agent", done: hasAgent },
    { step: "invite", label: "Invite a teammate", done: hasTeammate },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;

  return (
    <Panel
      label="Get started"
      handle={handle}
      right={
        <>
          <span className="text-[11px] text-app-muted">{3 - left} of 3</span>
          {onClose && (
            <button
              type="button"
              aria-label="Close Get started"
              title="Close this checklist. Reset layout, in any ⋯ menu, brings it back."
              onClick={onClose}
              className="no-drag grid h-6 w-6 place-items-center rounded-md text-[15px] leading-none text-app-muted transition hover:bg-white/[.07] hover:text-app-text"
            >
              <span aria-hidden="true">×</span>
            </button>
          )}
        </>
      }
      className="shrink-0"
      bodyClassName="px-4 py-2"
    >
      <ul className="space-y-1 text-[13px]">
        {steps.map((s) => (
          <li key={s.step}>
            <button
              onClick={() => onStep(s.step)}
              disabled={s.done}
              className={`flex w-full items-center gap-2 text-left transition ${s.done ? "text-app-muted line-through" : "hover:text-app-accent"}`}
            >
              <span
                className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border text-[9px] ${
                  s.done ? "border-app-accent/60 text-app-accent" : "border-white/20"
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
