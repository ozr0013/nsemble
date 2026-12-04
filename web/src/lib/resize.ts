/**
 * The arithmetic behind the resizable panes (components/Splitter.tsx), kept
 * apart from React so it can be unit tested.
 */

export type Axis = "x" | "y";
/** Smallest and largest size a pane may take, in pixels. */
export type Bounds = { min: number; max: number };

/** Within bounds. When they cross (a window too small for both panes), the minimum wins. */
export function clampSize(size: number, { min, max }: Bounds): number {
  return Math.max(min, Math.min(size, Math.max(min, max)));
}

/** Arrow keys move a divider this far; with Shift, further. */
export const KEY_STEP = 16;
export const KEY_STEP_LARGE = 64;

/**
 * The size a key press on a divider asks for: arrows nudge it, Home and End
 * take the pane to its smallest and largest, Enter resets it. Null when the key
 * doesn't resize. `grow` is 1 when moving the divider right (or down) grows the
 * pane, -1 when it shrinks it (a pane on the far side of the divider).
 */
export function sizeForKey(
  key: string,
  shift: boolean,
  current: number,
  axis: Axis,
  grow: 1 | -1,
  bounds: Bounds,
): number | "reset" | null {
  const step = shift ? KEY_STEP_LARGE : KEY_STEP;
  if (key === (axis === "x" ? "ArrowRight" : "ArrowDown")) return clampSize(current + step * grow, bounds);
  if (key === (axis === "x" ? "ArrowLeft" : "ArrowUp")) return clampSize(current - step * grow, bounds);
  if (key === "Home") return bounds.min;
  // Before the container is measured there is no largest size to go to.
  if (key === "End") return Number.isFinite(bounds.max) ? clampSize(bounds.max, bounds) : current;
  if (key === "Enter") return "reset";
  return null;
}

/** The size a drag asks for: where it started, plus how far the pointer moved, toward or away from the pane. */
export function sizeForDrag(startSize: number, startPointer: number, pointer: number, grow: 1 | -1, bounds: Bounds): number {
  return clampSize(startSize + (pointer - startPointer) * grow, bounds);
}

/** A remembered size, or null when there is none or it isn't a sensible number of pixels. */
export function parseStoredSize(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n < 100_000 ? Math.round(n) : null;
}
