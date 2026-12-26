/** Which labels of the 3D city are shown when they would cover each other: the more important one wins. */
export interface Label {
  el: HTMLElement;
  /** A chip names a vehicle that was picked, a badge stands in for a small one, a name is a place. */
  kind: 'pin' | 'chip' | 'badge' | 'name';
  /** A lower one is more important. */
  rank: number;
  /** Pixels. The middle of the label, or the bottom of a chip. */
  x: number;
  y: number;
}
/** A pin that has no room becomes a dot: the incident stays on the map and can still be clicked. */
export type Look = 'full' | 'dot' | 'hidden';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Half sizes, a little smaller than drawn: labels may touch. */
const PIN = 15;
const DOT = 6;
const BADGE = 11;

function boxOf(label: Label): Box {
  const { x, y, kind, el } = label;
  if (kind === 'pin') return { x, y, w: PIN, h: PIN };
  if (kind === 'badge') return { x, y, w: BADGE, h: BADGE };
  if (kind === 'chip') return { x, y: y - 24, w: 80, h: 22 };
  return { x, y, w: (el.textContent?.length ?? 0) * 3.4 + 8, h: 11 };
}
const meet = (a: Box, b: Box) => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;

export function arrange(labels: readonly Label[]): { label: Label; look: Look }[] {
  const taken: Box[] = [];
  return [...labels]
    .sort((a, b) => a.rank - b.rank)
    .map((label) => {
      const box = boxOf(label);
      const free = label.rank === 0 || label.kind === 'chip' || !taken.some((other) => meet(box, other));
      const look: Look = free ? 'full' : label.kind === 'pin' ? 'dot' : 'hidden';
      if (look === 'full') taken.push(box);
      else if (look === 'dot') taken.push({ ...box, w: DOT, h: DOT });
      return { label, look };
    });
}
