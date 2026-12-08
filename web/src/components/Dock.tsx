import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { DOCKS, DOCK_NAMES, type Dock, type Docking, type Layout } from "../lib/dock";

/**
 * The workspace's panels in docks around the screen, which the person can
 * drag anywhere, or move from a menu (lib/dock.ts has the rules). A tab is
 * dragged by the tab, a whole panel of tabs by the ⠿ grip on its tab bar, and
 * a pinned card by the ⠿ grip in its header.
 *
 * Dragging uses the browser's own drag and drop, so it works the same in the
 * desktop app. The menus are the way to do it from the keyboard.
 */

/** What a dragged panel carries: a type no text field accepts, so a stray drop types nothing. */
const DRAG_TYPE = "application/x-nsemble-panel";

/**
 * The layout the person arranged, remembered in this browser (a preference,
 * so localStorage, which may be unavailable: then it lasts until the page
 * closes). `restore` adjusts a remembered layout once, when it's read.
 */
export function useDockLayout<V extends string>(key: string, docking: Docking<V>, restore: (layout: Layout<V>) => Layout<V> = (l) => l) {
  const [layout, setLayout] = useState<Layout<V>>(() => {
    try {
      const raw = localStorage.getItem(key);
      return restore(raw ? docking.normalize(JSON.parse(raw)) : docking.defaults());
    } catch {
      return restore(docking.defaults());
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(layout));
    } catch {
      /* storage unavailable: the layout lasts until the page closes */
    }
  }, [key, layout]);
  return [layout, setLayout] as const;
}

/**
 * An on/off preference remembered in this browser under `key`, such as a card
 * the person closed. Follows `key` when it changes (another workspace).
 */
export function useStoredFlag(key: string) {
  const read = () => {
    try {
      return localStorage.getItem(key) === "1";
    } catch {
      return false;
    }
  };
  const [state, setState] = useState(() => ({ key, on: read() }));
  const on = state.key === key ? state.on : read();
  const set = (value: boolean) => {
    try {
      if (value) localStorage.setItem(key, "1");
      else localStorage.removeItem(key);
    } catch {
      /* storage unavailable: it lasts until the page closes */
    }
    setState({ key, on: value });
  };
  return [on, set] as const;
}

/** What is being dragged: one panel, or every tab of a dock at once. */
export type Drag<V extends string> = { panel: V } | { dock: Dock };

/** What every dock needs to know about a drag in progress, and to report a move. */
export type DockActions<V extends string> = {
  docking: Docking<V>;
  layout: Layout<V>;
  labels: Record<V, string>;
  dragging: Drag<V> | null;
  onDragChange: (drag: Drag<V> | null) => void;
  onShow: (view: V) => void;
  /** `index` counts all of the dock's panels, cards included. */
  onMove: (view: V, to: Dock, index?: number) => void;
  /** Moves every tab in `from` to `to`. */
  onMoveDock: (from: Dock, to: Dock) => void;
  onReset: () => void;
};

const draggedPanel = <V extends string>(drag: Drag<V> | null) => (drag && "panel" in drag ? drag.panel : null);
const draggedDock = <V extends string>(drag: Drag<V> | null) => (drag && "dock" in drag ? drag.dock : null);

/** Starts dragging `what`, for a tab, a card's grip, or a panel's grip. */
function dragProps<V extends string>(what: Drag<V>, actions: DockActions<V>) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.stopPropagation(); // a tab's drag isn't also its panel's
      e.dataTransfer.effectAllowed = "move";
      // Firefox won't start a drag without data. Not text/plain: the shared document is a
      // textarea, and dropping a panel on it would type the panel's name into everyone's doc.
      e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(what));
      actions.onDragChange(what);
    },
    onDragEnd: () => actions.onDragChange(null),
  };
}

/**
 * Makes an element a drop target for dragged panels while a drag is on: a
 * panel lands at the index `at` gives, a whole panel of tabs after the tabs
 * here. A panel's own tabs dropped back on it go nowhere.
 */
function useDropTarget<V extends string>(dock: Dock, actions: DockActions<V>, at: (e: React.DragEvent) => number) {
  const [over, setOver] = useState(false);
  const { dragging, onMove, onMoveDock, onDragChange } = actions;
  const accepts = dragging !== null && draggedDock(dragging) !== dock;
  useEffect(() => {
    if (!dragging) setOver(false);
  }, [dragging]);
  return {
    over,
    props: {
      onDragOver: (e: React.DragEvent) => {
        if (!accepts) return;
        e.preventDefault(); // allows the drop
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        setOver(false);
        const panel = draggedPanel(dragging);
        const from = draggedDock(dragging);
        if (panel) onMove(panel, dock, at(e));
        else if (from) onMoveDock(from, dock);
        onDragChange(null);
      },
    },
  };
}

/** A ⠿ grip for dragging, drawn the same everywhere. */
const GRIP = "grid h-6 w-5 shrink-0 cursor-grab place-items-center rounded-sm text-[13px] leading-none text-app-muted transition hover:bg-white/[.07] hover:text-app-text active:cursor-grabbing";

/**
 * One dock's tabs: a panel with a tab per view and the showing view under
 * them. Drag a tab to move it, or the ⠿ grip to move the whole panel. A tab
 * dragged onto it lands where the marker shows (between tabs), or at the end
 * if dropped on the body.
 */
export function DockTabs<V extends string>({
  dock,
  layout,
  actions,
  extra,
  children,
  className = "",
}: {
  dock: Dock;
  layout: Layout<V>;
  actions: DockActions<V>;
  /** A row under the tabs for the showing view (the console's Run and Notes). */
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const { docking, labels, dragging, onShow } = actions;
  const all = layout.docks[dock];
  const tabs = all.filter(docking.isTab);
  const active = layout.active[dock];
  const nav = useRef<HTMLElement>(null);
  const tabEls = useRef(new Map<V, HTMLButtonElement>());
  // Where over the tab bar a dragged tab would land: before tabs[index], and the marker's x.
  const [marker, setMarker] = useState<{ index: number; x: number } | null>(null);

  function overTabs(e: React.DragEvent) {
    const bar = nav.current?.getBoundingClientRect();
    if (!bar || !nav.current?.contains(e.target as Node)) return null;
    const boxes = tabs.map((v) => tabEls.current.get(v)?.getBoundingClientRect()).filter((b): b is DOMRect => Boolean(b));
    const index = boxes.filter((b) => e.clientX > b.left + b.width / 2).length;
    const edge = index < boxes.length ? boxes[index].left : boxes[boxes.length - 1]?.right ?? bar.left;
    // The marker sits in the bar's scrolled content, which may be scrolled sideways.
    return { index, x: edge - bar.left + (nav.current.scrollLeft ?? 0) };
  }

  // A tab dropped between tabs goes before that tab in the dock's full list; anywhere else, at the end.
  const drop = useDropTarget(dock, actions, (e) => {
    const spot = overTabs(e);
    return spot && spot.index < tabs.length ? all.indexOf(tabs[spot.index]) : all.length;
  });
  useEffect(() => {
    if (!drop.over) setMarker(null);
  }, [drop.over]);
  const movingThis = draggedDock(dragging) === dock;

  return (
    <section
      className={`panel transition ${drop.over ? "ring-2 ring-app-accent/50" : ""} ${movingThis ? "opacity-50" : ""} ${className}`}
      {...drop.props}
      onDragOver={(e) => {
        drop.props.onDragOver(e);
        if (draggedPanel(dragging)) setMarker(overTabs(e));
      }}
    >
      <div className="flex shrink-0 flex-col border-b border-white/[.08] px-1">
        <div className="flex min-w-0 items-center gap-1">
          {/* Mouse only; the ⋯ menu's "Move the whole panel" does the same from the keyboard. */}
          <span aria-hidden="true" title="Drag to move this whole panel, with all its tabs" className={`no-drag ${GRIP}`} {...dragProps<V>({ dock }, actions)}>
            ⠿
          </span>
          <nav ref={nav} className="relative flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]" aria-label={`Panels in the ${DOCK_NAMES[dock]}`}>
            {tabs.map((view) => (
              <button
                key={view}
                ref={(el) => {
                  if (el) tabEls.current.set(view, el);
                  else tabEls.current.delete(view);
                }}
                {...dragProps<V>({ panel: view }, actions)}
                aria-pressed={active === view}
                title={`${labels[view]}. Drag to move it anywhere, or use the ⋯ menu.`}
                onClick={() => onShow(view)}
                className={`no-drag shrink-0 cursor-grab border-b-2 px-2 py-2 text-[12px] font-medium transition active:cursor-grabbing ${
                  active === view ? "border-app-accent text-app-text" : "border-transparent text-app-muted hover:border-white/15 hover:text-app-text"
                } ${draggedPanel(dragging) === view ? "opacity-40" : ""}`}
              >
                {labels[view]}
              </button>
            ))}
            {marker && (
              <span aria-hidden="true" className="pointer-events-none absolute inset-y-1.5 w-0.5 -translate-x-1/2 rounded-full bg-app-accent" style={{ left: marker.x }} />
            )}
          </nav>
          {active && <MoveMenu view={active} group={tabs.length > 1 ? dock : undefined} actions={actions} />}
        </div>
        {extra}
      </div>
      {children}
    </section>
  );
}

/**
 * The middle with nothing in it, as in VS Code's empty editor area: a place
 * to drop a panel, always there so the screen never has a hole.
 */
export function EmptyDock<V extends string>({ dock, actions, className = "" }: { dock: Dock; actions: DockActions<V>; className?: string }) {
  const drop = useDropTarget(dock, actions, () => Infinity);
  return (
    <div
      {...drop.props}
      className={`grid place-items-center rounded border-2 border-dashed p-6 text-center text-[13px] transition ${
        drop.over ? "border-app-accent/70 bg-app-accent/[.08] text-app-text" : "border-white/[.12] text-app-muted"
      } ${className}`}
    >
      <p className="max-w-[30ch] leading-relaxed">Drag a tab, a panel's ⠿ grip, or a card here, or use a ⋯ menu to move one to the {DOCK_NAMES[dock]}.</p>
    </div>
  );
}

/**
 * Where a dock with no tabs would take some, shown only while dragging: drop
 * on it to put the panel there.
 */
export function DropStrip<V extends string>({ dock, actions, className = "" }: { dock: Dock; actions: DockActions<V>; className?: string }) {
  const drop = useDropTarget(dock, actions, () => Infinity);
  if (!actions.dragging) return null;
  return (
    <div
      aria-hidden="true"
      {...drop.props}
      className={`no-drag absolute z-30 grid place-items-center rounded border-2 border-dashed text-center text-[11.5px] font-medium transition ${
        drop.over ? "border-app-accent/70 bg-app-accent/[.12] text-app-text" : "border-white/20 bg-app-bg/70 text-app-muted"
      } ${className}`}
    >
      <span className="px-2">Drop to put it on the {DOCK_NAMES[dock]}</span>
    </div>
  );
}

/**
 * A card's handle: drag it to move the card, or press it for the same menu a
 * dock's tabs have. Goes in the card's header, before its title.
 */
export function PanelGrip<V extends string>({ view, actions }: { view: V; actions: DockActions<V> }) {
  return <MoveMenu view={view} actions={actions} grip />;
}

/**
 * The keyboard's way to rearrange: move `view` to another dock, move the
 * whole panel of tabs it's in (`group`), or put everything back. Fixed-
 * position, since panels clip what overflows them. As a grip, its button can
 * also be dragged.
 */
function MoveMenu<V extends string>({ view, group, actions, grip = false }: { view: V; group?: Dock; actions: DockActions<V>; grip?: boolean }) {
  const { docking, labels, onMove, onMoveDock, onReset } = actions;
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const open = at !== null;
  const MENU_WIDTH = 256;

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const away = (e: PointerEvent) => {
      if (!menu.current?.contains(e.target as Node) && !button.current?.contains(e.target as Node)) setAt(null);
    };
    const resize = () => setAt(null);
    document.addEventListener("pointerdown", away);
    window.addEventListener("resize", resize);
    return () => {
      document.removeEventListener("pointerdown", away);
      window.removeEventListener("resize", resize);
    };
  }, [open]);

  function close(refocus = true) {
    setAt(null);
    if (refocus) button.current?.focus({ preventScroll: true });
  }

  function onKeyDown(e: React.KeyboardEvent) {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus({ preventScroll: true });
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus({ preventScroll: true });
    }
  }

  const here = docking.dockOf(actions.layout, view);
  const elsewhere = DOCKS.filter((d) => d !== here);
  const item = "block w-full rounded-sm px-2 py-1 text-left text-[12px] text-app-text outline-none hover:bg-white/[.07] focus:bg-white/[.09]";
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-label={`Move ${labels[view]}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        title={grip ? `Drag to move ${labels[view]} anywhere, or click for a menu` : `Move ${labels[view]} or this whole panel somewhere else, or reset the layout`}
        {...(grip ? dragProps<V>({ panel: view }, actions) : {})}
        className={`no-drag ${grip ? GRIP : "grid h-7 w-7 shrink-0 place-items-center rounded-md text-[14px] leading-none text-app-muted transition hover:bg-white/[.07] hover:text-app-text"}`}
        onClick={() => {
          if (open) return close(false);
          const r = button.current!.getBoundingClientRect();
          // Below the button, kept on screen.
          setAt({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - MENU_WIDTH - 8)) });
        }}
      >
        <span aria-hidden="true">{grip ? "⠿" : "⋯"}</span>
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={`Move ${labels[view]}`}
          onKeyDown={onKeyDown}
          className="fixed z-50 rounded border border-white/15 bg-app-raised p-1 shadow-xl shadow-black/40"
          style={{ top: at.top, left: at.left, width: MENU_WIDTH }}
        >
          {elsewhere.map((d) => (
            <button key={d} type="button" role="menuitem" tabIndex={-1} className={item} onClick={() => { close(false); onMove(view, d); }}>
              Move {labels[view]} to the {DOCK_NAMES[d]}
            </button>
          ))}
          {group && (
            <>
              <div role="separator" className="my-1 h-px bg-white/[.08]" />
              {DOCKS.filter((d) => d !== group).map((d) => (
                <button key={d} type="button" role="menuitem" tabIndex={-1} className={item} onClick={() => { close(false); onMoveDock(group, d); }}>
                  Move the whole panel to the {DOCK_NAMES[d]}
                </button>
              ))}
            </>
          )}
          <div role="separator" className="my-1 h-px bg-white/[.08]" />
          <button type="button" role="menuitem" tabIndex={-1} className={item} onClick={() => { close(); onReset(); }}>
            Reset layout
          </button>
        </div>
      )}
    </>
  );
}
