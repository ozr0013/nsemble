/**
 * A color per person for shared code changes. Each member can pick their own
 * hue for a workspace; anyone who hasn't gets one by join order, so everyone
 * in a workspace sees the same colors. Their agents use a lighter shade of it.
 * Color is never the only signal: names, the agent dot and the +/− markers
 * always appear beside it.
 *
 * Kept to code changes on purpose: elsewhere the app marks agents with a dot,
 * not by color-coding names (see .agent-dot in index.css).
 */

/** Tuned for the dark app ground, ordered so neighbours in join order differ most. Orange and red are left out: they mean live and danger. */
export const HUES = [205, 150, 280, 330, 175, 50, 235, 95] as const;

/** What a person can pick from: the join-order hues and four more between them, around the wheel. Still no orange or red. */
export const PICKABLE_HUES = [50, 75, 95, 120, 150, 175, 205, 235, 260, 280, 305, 330] as const;

/** What the picker calls each hue, so a swatch has a name and not just a color. */
export const HUE_NAMES: Record<number, string> = {
  50: "Yellow", 75: "Chartreuse", 95: "Lime", 120: "Green", 150: "Jade", 175: "Teal",
  205: "Sky", 235: "Blue", 260: "Indigo", 280: "Violet", 305: "Orchid", 330: "Pink",
};

export type Tint = {
  hue: number;
  /** Text, dots and borders. */
  ink: string;
  /** The background of an added line. */
  wash: string;
};

/** A member as the palette sees them: in join order, with the hue they picked, if any. */
export type Colored = { id: string; codeHue?: number | null };

/**
 * Every member's hue. A picked hue is that person's. Everyone else gets the
 * hue of their place in join order, or, if someone picked that one, the next
 * hue nobody has. The picker only offers hues nobody has, so picking a color
 * never changes anyone else's.
 */
export function huesFor(members: Colored[]): Map<string, number> {
  const hues = new Map<string, number>();
  const taken = new Set<number>();
  for (const m of members) {
    if (m.codeHue == null) continue;
    hues.set(m.id, m.codeHue);
    taken.add(m.codeHue);
  }
  members.forEach((m, i) => {
    if (hues.has(m.id)) return;
    const own = HUES[i % HUES.length];
    // A ninth member wraps around rather than going without.
    const hue = !taken.has(own) ? own : HUES.find((h) => !taken.has(h)) ?? own;
    hues.set(m.id, hue);
    taken.add(hue);
  });
  return hues;
}

/** A member's hue, or for someone who has since left, a hue that's at least stable for them. */
export function hueFor(hues: Map<string, number>, userId: string): number {
  const known = hues.get(userId);
  if (known !== undefined) return known;
  let h = 0;
  for (const ch of userId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return HUES[h % HUES.length];
}

export function tint(hue: number, agent: boolean): Tint {
  const light = agent ? 82 : 66;
  return {
    hue,
    ink: `hsl(${hue} 85% ${light}%)`,
    wash: `hsl(${hue} 85% ${light}% / ${agent ? 0.1 : 0.13})`,
  };
}

/** The tint for whoever shared a session: the person's hue, lighter for their agent. */
export function tintFor(hues: Map<string, number>, who: { person: { id: string }; agent: { id: string } | null }): Tint {
  return tint(hueFor(hues, who.person.id), who.agent !== null);
}
