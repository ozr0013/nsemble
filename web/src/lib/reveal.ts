/**
 * Scrolls `el` into view in each container around it that scrolls (a panel's
 * body, a tab, the side column), innermost first and only as far as needed,
 * then focuses `focus` (default: `el`) without scrolling again.
 *
 * Not scrollIntoView or a plain focus(): those also scroll ancestors that are
 * overflow: hidden, like the app's panels. Once one of those is scrolled there
 * is no scrollbar to put it back, and the panel looks wiped.
 */
export function reveal(el: HTMLElement | null, focus: HTMLElement | null = el, margin = 12) {
  if (!el) return;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY !== "auto" && overflowY !== "scroll") || p.scrollHeight <= p.clientHeight) continue;
    // Measured afresh at each level, since scrolling an inner container moves the element.
    const box = p.getBoundingClientRect();
    const at = el.getBoundingClientRect();
    if (at.top < box.top + margin || at.bottom > box.bottom) p.scrollTop += at.top - box.top - margin;
  }
  focus?.focus({ preventScroll: true });
}

/** The first thing in `root` a keyboard can reach. */
export function firstFocusable(root: HTMLElement | null): HTMLElement | null {
  return root?.querySelector<HTMLElement>("button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex='-1'])") ?? null;
}
