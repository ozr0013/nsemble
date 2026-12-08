/**
 * Where the workspace's panels sit, as in VS Code: four docks (left, the
 * middle, right, and below the middle), each holding some of the panels. Most
 * panels are tabs, one showing per dock. A few are pinned: cards that stack at
 * the top of their dock, above its tabs, whenever they have something to show.
 * The person moves any panel to any dock, by dragging (components/Dock.tsx) or
 * from a menu; this is the bookkeeping, kept apart from React so it can be
 * unit tested.
 */

export const DOCKS = ["left", "center", "right", "bottom"] as const;
export type Dock = (typeof DOCKS)[number];

/** How a dock is named in menus and labels. */
export const DOCK_NAMES: Record<Dock, string> = { left: "left side", center: "middle", right: "right side", bottom: "bottom panel" };

export type Layout<V extends string> = {
  /** Each dock's panels, in order. A panel is in exactly one dock. */
  docks: Record<Dock, V[]>;
  /** The tab each dock is showing; null when it has no tabs. Never a pinned panel. */
  active: Record<Dock, V | null>;
};

export type Docking<V extends string> = ReturnType<typeof docking<V>>;

/**
 * The rules for one set of panels: where each starts (`placement`), and which
 * are pinned cards rather than tabs.
 */
export function docking<V extends string>(placement: Record<Dock, readonly V[]>, pinned: readonly V[] = []) {
  const views = DOCKS.flatMap((dock) => placement[dock]);
  const isTab = (v: V) => !pinned.includes(v);
  const home = (v: V): Dock => DOCKS.find((dock) => placement[dock].includes(v)) ?? "right";
  const firstTab = (list: readonly V[]) => list.find(isTab) ?? null;
  const copy = (l: Layout<V>): Record<Dock, V[]> => ({ left: [...l.docks.left], center: [...l.docks.center], right: [...l.docks.right], bottom: [...l.docks.bottom] });

  function dockOf(layout: Layout<V>, view: V): Dock {
    return DOCKS.find((dock) => layout.docks[dock].includes(view)) ?? home(view);
  }

  /**
   * Moves `view` into `to`, before the panel now at `index` there (the end by
   * default). Indexes count the panels as they are before the move, which is
   * what someone dropping between two tabs is pointing at. A tab moved is shown
   * where it lands, and the dock it left shows the tab that took its place, or
   * the one before it. A pinned panel changes what no dock shows.
   */
  function move(layout: Layout<V>, view: V, to: Dock, index = Infinity): Layout<V> {
    const from = dockOf(layout, view);
    const at = layout.docks[from].indexOf(view);
    let i = Math.max(0, Math.min(index, layout.docks[to].length));
    if (from === to && at < i) i -= 1; // its own old place no longer counts
    const docks = copy(layout);
    docks[from].splice(at, 1);
    docks[to].splice(i, 0, view);
    if (!isTab(view)) return { docks, active: layout.active };
    const active = { ...layout.active, [to]: view };
    if (from !== to && layout.active[from] === view) {
      const after = docks[from].slice(at).find(isTab);
      const before = docks[from].slice(0, at).reverse().find(isTab);
      active[from] = after ?? before ?? null;
    }
    return { docks, active };
  }

  /** Every panel where `placement` puts it, each dock showing its first tab. */
  function defaults(): Layout<V> {
    const docks = { left: [...placement.left], center: [...placement.center], right: [...placement.right], bottom: [...placement.bottom] };
    return { docks, active: { left: firstTab(docks.left), center: firstTab(docks.center), right: firstTab(docks.right), bottom: firstTab(docks.bottom) } };
  }

  /**
   * Moves every tab in `from` to `to` together, after the tabs already there,
   * still showing the one it showed. Its cards stay, since each moves on its
   * own. Like dragging a whole editor group in VS Code.
   */
  function moveDock(layout: Layout<V>, from: Dock, to: Dock): Layout<V> {
    const group = layout.docks[from].filter(isTab);
    if (from === to || !group.length) return layout;
    const docks = copy(layout);
    docks[from] = docks[from].filter((v) => !isTab(v));
    docks[to].push(...group);
    return { docks, active: { ...layout.active, [to]: layout.active[from] ?? group[0], [from]: null } };
  }

  return {
    views,
    isTab,
    dockOf,
    move,
    moveDock,
    defaults,

    /**
     * A remembered layout, made safe to use: panels this version doesn't have
     * are dropped, one listed twice keeps its first place, and any panel
     * missing (one added since it was saved) goes where it starts by default.
     * Anything unreadable gives the default.
     */
    normalize(raw: unknown): Layout<V> {
      if (!raw || typeof raw !== "object") return defaults();
      const saved = raw as { docks?: Record<string, unknown>; active?: Record<string, unknown> };
      const known = (v: unknown): v is V => typeof v === "string" && (views as readonly string[]).includes(v);
      const placed = new Set<V>();
      const docks: Record<Dock, V[]> = { left: [], center: [], right: [], bottom: [] };
      for (const dock of DOCKS) {
        const list = saved.docks?.[dock];
        if (!Array.isArray(list)) continue;
        for (const v of list) {
          if (!known(v) || placed.has(v)) continue;
          placed.add(v);
          docks[dock].push(v);
        }
      }
      for (const v of views) if (!placed.has(v)) docks[home(v)].push(v);
      const active = {} as Record<Dock, V | null>;
      for (const dock of DOCKS) {
        const want = saved.active?.[dock];
        active[dock] = known(want) && isTab(want) && docks[dock].includes(want) ? want : firstTab(docks[dock]);
      }
      return { docks, active };
    },

    /** Whether `view` is on screen (given it has something to show): its dock's tab, or pinned. */
    isShowing(layout: Layout<V>, view: V): boolean {
      return !isTab(view) || layout.active[dockOf(layout, view)] === view;
    },

    /** Shows the tab `view` in whichever dock it is in. */
    activate(layout: Layout<V>, view: V): Layout<V> {
      const dock = dockOf(layout, view);
      if (!isTab(view) || layout.active[dock] === view) return layout;
      return { ...layout, active: { ...layout.active, [dock]: view } };
    },

    /**
     * Stops showing the tab `view`: its dock shows `instead` if that is there,
     * otherwise its first other tab. With no other tab there, it moves in behind
     * the tabs of `instead`'s dock (or else another dock's), without changing
     * what that dock shows. For a tab that is a mode (Replay), which has to be
     * able to go off screen.
     */
    hide(layout: Layout<V>, view: V, instead?: V): Layout<V> {
      const dock = dockOf(layout, view);
      if (layout.active[dock] !== view) return layout;
      const others = layout.docks[dock].filter((v) => v !== view && isTab(v));
      if (others.length) {
        const next = instead && others.includes(instead) ? instead : others[0];
        return { ...layout, active: { ...layout.active, [dock]: next } };
      }
      const besideInstead = instead && isTab(instead) ? dockOf(layout, instead) : null;
      const elsewhere = besideInstead && besideInstead !== dock ? besideInstead : DOCKS.find((d) => d !== dock && layout.docks[d].some(isTab));
      if (!elsewhere) return layout; // the only tab there is
      const moved = move(layout, view, elsewhere);
      return { ...moved, active: { ...moved.active, [elsewhere]: layout.active[elsewhere], [dock]: null } };
    },
  };
}
