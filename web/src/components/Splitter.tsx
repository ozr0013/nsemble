import { useEffect, useRef, useState, type ReactNode } from "react";
import { clampSize, parseStoredSize, sizeForDrag, sizeForKey, type Axis, type Bounds } from "../lib/resize";

/**
 * A size the person chose for a pane, remembered in this browser (a layout
 * preference, so localStorage, which may be unavailable: then it just isn't
 * remembered). Null until they first drag, so the pane keeps its default.
 */
export function useStoredSize(key: string) {
  const [size, setSize] = useState<number | null>(() => {
    try {
      return parseStoredSize(localStorage.getItem(key));
    } catch {
      return null;
    }
  });
  useEffect(() => {
    // A drag changes the size many times a second; write once it settles.
    const timer = setTimeout(() => {
      try {
        if (size === null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(Math.round(size)));
      } catch {
        /* storage unavailable: the size lasts until the page closes */
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [key, size]);
  return [size, setSize] as const;
}

/**
 * An element's size, kept current as the window or its neighbours change.
 * Takes the element itself (from a callback ref), since panes mount after the
 * page has loaded its data. Zero until measured.
 */
export function useElementSize(el: HTMLElement | null) {
  const [box, setBox] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setBox({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return box;
}

/**
 * A draggable divider between two panes, as in VS Code: drag it, or focus it
 * and use the arrow keys (Shift for bigger steps, Home and End for the
 * limits); double-click or Enter puts the pane back to its default size.
 *
 * It sizes one pane (the other takes the rest). `grow` says which side that
 * pane is on: 1 if it is before the divider (left or above), -1 if after.
 */
export default function Splitter({
  axis,
  label,
  size,
  measure,
  bounds,
  grow,
  onResize,
  onReset,
  thin = false,
  className = "",
}: {
  /** "x": a vertical bar between side-by-side panes. "y": a horizontal bar between stacked ones. */
  axis: Axis;
  /** What it resizes, for screen readers and the tooltip. */
  label: string;
  /** The pane's chosen size, or null while it has its default. */
  size: number | null;
  /** The pane's size right now, for when it is still at its default. */
  measure: () => number;
  bounds: Bounds;
  grow: 1 | -1;
  onResize: (size: number) => void;
  onReset: () => void;
  /** A 1px rule that is always shown, standing in for a border between panes that touch. Otherwise it fills a gap and shows on hover. */
  thin?: boolean;
  className?: string;
}) {
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ pointer: number; size: number } | null>(null);
  const current = () => size ?? measure();
  const pointerOf = (e: React.PointerEvent) => (axis === "x" ? e.clientX : e.clientY);

  // While dragging, the resize cursor holds everywhere and text doesn't get selected.
  useEffect(() => {
    if (!dragging) return;
    const { style } = document.body;
    const before = { cursor: style.cursor, userSelect: style.userSelect };
    style.cursor = axis === "x" ? "col-resize" : "row-resize";
    style.userSelect = "none";
    return () => {
      style.cursor = before.cursor;
      style.userSelect = before.userSelect;
    };
  }, [dragging, axis]);

  const end = () => {
    start.current = null;
    setDragging(false);
  };

  const vertical = axis === "x";
  const color = dragging ? "bg-white/50" : thin ? "bg-white/[.08] group-hover:bg-white/30" : "bg-transparent group-hover:bg-white/20";
  // The rule thickens while it is grabbed, except a thin one, which stands in for a border.
  const thick = dragging && !thin;
  const rule = vertical
    ? `left-1/2 -translate-x-1/2 ${thin ? "inset-y-0" : "inset-y-3"} ${thick ? "w-[3px]" : thin ? "w-px" : "w-px group-hover:w-[3px]"}`
    : `top-1/2 -translate-y-1/2 ${thin ? "inset-x-0" : "inset-x-3"} ${thick ? "h-[3px]" : thin ? "h-px" : "h-px group-hover:h-[3px]"}`;
  return (
    <div
      role="separator"
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={Math.round(clampSize(current(), bounds))}
      aria-valuemin={bounds.min}
      aria-valuemax={Number.isFinite(bounds.max) ? Math.max(bounds.min, Math.round(bounds.max)) : undefined}
      tabIndex={0}
      title={`${label}: drag, or use the arrow keys. Double-click to reset.`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // no text selection, no focus jump
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { pointer: pointerOf(e), size: current() };
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (start.current) onResize(sizeForDrag(start.current.size, start.current.pointer, pointerOf(e), grow, bounds));
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={onReset}
      onKeyDown={(e) => {
        const next = sizeForKey(e.key, e.shiftKey, current(), axis, grow, bounds);
        if (next === null) return;
        e.preventDefault();
        if (next === "reset") onReset();
        else onResize(next);
      }}
      // no-drag: in the desktop app, a window drag region would swallow the drag.
      // A thin one overlaps the panes either side by 3px, so it's easy to grab, and sits above them.
      className={`no-drag group relative shrink-0 touch-none select-none outline-none ${vertical ? "cursor-col-resize" : "cursor-row-resize"} ${
        thin ? `z-10 ${vertical ? "-mx-[3px] w-[7px]" : "-my-[3px] h-[7px]"}` : vertical ? "w-5" : "h-4"
      } ${className}`}
    >
      <span aria-hidden="true" className={`pointer-events-none absolute rounded-full transition-colors group-focus-visible:bg-app-text/60 ${rule} ${color}`} />
    </div>
  );
}

/**
 * A panel in a column whose height can be dragged, by a divider on its bottom
 * edge. Until then it is left exactly as it was laid out (the wrapper is
 * `display: contents`, so the panel's own sizing still applies); once dragged,
 * it holds the chosen height and the panel inside fills it and scrolls.
 */
export function SizedPane({
  storageKey,
  label,
  bounds,
  thin = false,
  splitterClassName = "",
  children,
}: {
  storageKey: string;
  /** What the divider resizes, e.g. "Resize the review card". */
  label: string;
  /** Limits, from the pane's own element when they depend on where it sits. */
  bounds: Bounds | ((pane: HTMLElement | null) => Bounds);
  thin?: boolean;
  splitterClassName?: string;
  children: ReactNode;
}) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [height, setHeight] = useStoredSize(storageKey);
  // While the wrapper is display: contents it has no box of its own; the panel does.
  const pane = (height === null ? el?.firstElementChild : el) as HTMLElement | null;
  const limits = typeof bounds === "function" ? bounds(pane) : bounds;
  return (
    <>
      <div
        ref={setEl}
        style={height === null ? undefined : { height: clampSize(height, limits) }}
        className={height === null ? "contents" : "flex min-h-0 shrink-0 flex-col [&>*]:min-h-0 [&>*]:max-h-none [&>*]:flex-1"}
      >
        {children}
      </div>
      <Splitter
        axis="y"
        thin={thin}
        label={label}
        size={height}
        measure={() => pane?.getBoundingClientRect().height ?? 0}
        bounds={limits}
        grow={1}
        onResize={setHeight}
        onReset={() => setHeight(null)}
        className={splitterClassName}
      />
    </>
  );
}

/** How far `el` sits below the top of the scrolling column `column`, scrolled content included. */
export function offsetWithin(column: HTMLElement | null, el: HTMLElement | null): number {
  if (!column || !el) return 0;
  return el.getBoundingClientRect().top - column.getBoundingClientRect().top + column.scrollTop;
}

/** What a panel keeps besides its message box: header, tabs, a few messages, the box's label and hint. */
const MESSAGE_BOX_ROOM = 240;

/**
 * A message box (a textarea docked at the bottom of a panel) that can be
 * dragged taller by a thin divider on its top edge, from one line to half the
 * window. Put `divider` just above the box's form, and give the textarea `ref`
 * and `style`; while `sized` is false its own min and max height classes apply.
 */
export function useMessageBox(storageKey: string, label = "Resize the message box") {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [height, setHeight] = useStoredSize(storageKey);
  // As tall as its panel allows while leaving room for the panel's header, a
  // few messages, and the box's own label and buttons; half the window until
  // the panel is on screen to measure. Watched, since dragging the cards above
  // the panel changes its height.
  const [panelEl, setPanelEl] = useState<HTMLElement | null>(null);
  useEffect(() => setPanelEl(ref.current?.closest("section") ?? null), []);
  const panel = useElementSize(panelEl);
  const room = panel.height ? panel.height - MESSAGE_BOX_ROOM : window.innerHeight / 2;
  const bounds = { min: 40, max: Math.round(room) };
  return {
    ref,
    sized: height !== null,
    style: height === null ? undefined : { height: clampSize(height, bounds) },
    divider: (
      <Splitter
        axis="y"
        thin
        grow={-1}
        label={label}
        size={height}
        measure={() => ref.current?.offsetHeight ?? 0}
        bounds={bounds}
        onResize={setHeight}
        onReset={() => setHeight(null)}
      />
    ),
  };
}
