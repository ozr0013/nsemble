/**
 * A color per person for shared code changes. Each member gets a hue by join
 * order, so everyone in a workspace sees the same colors; their agents use a
 * lighter shade of it. Color is never the only signal: names, the agent dot
 * and the +/− markers always appear beside it.
 *
 * Kept to code changes on purpose: elsewhere the app marks agents with a dot,
 * not by color-coding names (see .agent-dot in index.css).
 */

/** Tuned for the dark app ground, ordered so neighbours in join order differ most. Orange and red are left out: they mean live and danger. */
export const HUES = [205, 150, 280, 330, 175, 50, 235, 95] as const;

export type Tint = {
  hue: number;
  /** Text, dots and borders. */
  ink: string;
  /** The background of an added line. */
  wash: string;
};

export function hueFor(memberIds: string[], userId: string): number {
  const i = memberIds.indexOf(userId);
  if (i >= 0) return HUES[i % HUES.length];
  // Someone who has since left: a hue that's at least stable for them.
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
export function tintFor(memberIds: string[], who: { person: { id: string }; agent: { id: string } | null }): Tint {
  return tint(hueFor(memberIds, who.person.id), who.agent !== null);
}
