import { useEffect, useRef } from "react";
import type { LiveEdit } from "../lib/api";

const SIZE = 28;
const RADIUS = 11.5;
const RINGS = 7;
const TAU = 2 * Math.PI;

// A compact version of Oxyn's rotating dot globe (https://oxyn.space/components/dot-globe).
const points = Array.from({ length: RINGS + 1 }, (_, row) => {
  const latitude = row * Math.PI / RINGS;
  const radius = Math.sin(latitude);
  const count = Math.max(1, Math.round(2 * RINGS * radius));
  return Array.from({ length: count }, (_, dot) => ({
    latitude, radius, longitude: TAU * (dot + (row % 2) / 2) / count,
  }));
}).flat();

function DotGlobe({ rotating }: { rotating: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext("2d");
    if (!element || !context) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    element.width = element.height = SIZE * ratio;
    context.scale(ratio, ratio);
    context.fillStyle = getComputedStyle(element).color;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let frame = 0;

    const draw = (angle: number) => {
      context.clearRect(0, 0, SIZE, SIZE);
      for (const point of points) {
        const longitude = point.longitude + angle;
        const depth = Math.sin(longitude) * point.radius;
        if (depth < -0.15) continue;
        const x = SIZE / 2 + Math.cos(longitude) * point.radius * RADIUS;
        const y = SIZE / 2 - Math.cos(point.latitude) * RADIUS;
        context.globalAlpha = 0.38 + 0.62 * Math.max(0, depth);
        context.beginPath();
        context.arc(x, y, 0.66 + 0.27 * Math.max(0, depth), 0, TAU);
        context.fill();
      }
    };

    const animate = (time: number) => {
      draw(time * TAU / 3200);
      frame = requestAnimationFrame(animate);
    };
    const update = () => {
      cancelAnimationFrame(frame);
      draw(0.3);
      if (rotating && !reducedMotion.matches) frame = requestAnimationFrame(animate);
    };
    update();
    reducedMotion.addEventListener("change", update);
    return () => {
      cancelAnimationFrame(frame);
      reducedMotion.removeEventListener("change", update);
    };
  }, [rotating]);

  return <canvas ref={canvas} width={SIZE} height={SIZE} aria-hidden="true" className="block h-7 w-7 shrink-0 text-app-accent" />;
}

export default function LiveEdits({ edits }: { edits: LiveEdit[] }) {
  return (
    <div aria-live="polite" className="shrink-0">
      {edits.length > 0 && (
        <div className="flex items-start gap-3 border-b border-white/[.08] bg-white/[.025] px-4 py-2">
          <DotGlobe rotating={edits.some((edit) => edit.phase === "editing")} />
          <ul aria-label="Current file edits" className="scroll max-h-32 min-w-0 flex-1 space-y-2 overflow-y-auto">
            {edits.map(({ id, agent, phase, paths }) => (
              <li key={id} className="min-w-0 text-[12px] leading-5 text-app-muted">
                <span className="font-medium text-app-text">{agent.name}</span>
                {phase === "editing" ? " is editing" : " is waiting for approval"}
                <div className="flex flex-wrap gap-x-2 gap-y-1">
                  {paths.map((file) => (
                    <code key={file} className="min-w-0 break-all rounded bg-white/[.055] px-1.5 text-[11px] leading-5 text-app-text">{file}</code>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
