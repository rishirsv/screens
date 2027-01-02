// Comment pins that would cover each other share one stacked pin. Pure: pin tips in world units plus the zoom.

import type { Point } from "@screens/core";

/** Pins are this wide on screen at every zoom (--control-md). Closer tips overlap. */
const PIN_PX = 28;
/** How far apart a click on a stack brings its closest two pins, and the most it zooms in to do so. */
const SPREAD_PX = 36, SPREAD_ZOOM_MAX = 4;

export interface PinTip { readonly id: string; readonly at: Point }

/** The groups of two or more pins that touch at zoom z, each in the order given. A pin joins through any member it touches. */
export function stackPins(pins: readonly PinTip[], z: number): readonly (readonly string[])[] {
  const reach = PIN_PX / z, cells = new Map<string, number[]>(), parent = pins.map((_, i) => i);
  const root = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  pins.forEach((p, i) => {
    const cx = Math.floor(p.at.x / reach), cy = Math.floor(p.at.y / reach);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const j of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
      const a = root(i), b = root(j);
      if (a !== b && Math.hypot(pins[j]!.at.x - p.at.x, pins[j]!.at.y - p.at.y) < reach) parent[Math.max(a, b)] = Math.min(a, b);
    }
    const key = `${cx},${cy}`, cell = cells.get(key);
    if (cell) cell.push(i); else cells.set(key, [i]);
  });
  const groups = new Map<number, string[]>();
  pins.forEach((p, i) => { const r = root(i), g = groups.get(r); if (g) g.push(p.id); else groups.set(r, [p.id]); });
  return [...groups.values()].filter((g) => g.length > 1);
}

/** The zoom at which every pin stands apart, or null when two share a spot too closely to separate. */
export function spreadZoom(tips: readonly Point[]): number | null {
  let min = Infinity;
  for (let i = 0; i < tips.length; i++) for (let j = 0; j < i; j++) min = Math.min(min, Math.hypot(tips[i]!.x - tips[j]!.x, tips[i]!.y - tips[j]!.y));
  const z = SPREAD_PX / min;
  return z <= SPREAD_ZOOM_MAX ? z : null;
}
