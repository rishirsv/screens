// Lead-frame snapping and guides (POINTER_HAND_PEN_SPEC §4.2). Pure.

import type { Rect } from "@screens/core";

export const SNAP_SCREEN_PX = 8;
export const GUIDE_EPSILON = 0.5;
export interface Guide { readonly axis: "x" | "y"; readonly pos: number; readonly start: number; readonly end: number }

const aligns = (v: number, a: number, b: number, c: number) =>
  Math.abs(a - v) < GUIDE_EPSILON || Math.abs(b - v) < GUIDE_EPSILON || Math.abs(c - v) < GUIDE_EPSILON;

function bestAxisOffset(l0: number, l1: number, l2: number, targets: readonly Rect[], xAxis: boolean, threshold: number): number {
  let off = 0, dist = Infinity;
  const check = (d: number) => {
    const ad = Math.abs(d);
    if (ad <= threshold && ad < dist) { dist = ad; off = d; }
  };
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    const a = xAxis ? t.x : t.y, s = xAxis ? t.w : t.h;
    const t0 = a, t1 = a + s / 2, t2 = a + s;
    check(t0 - l0); check(t1 - l0); check(t2 - l0);
    check(t0 - l1); check(t1 - l1); check(t2 - l1);
    check(t0 - l2); check(t1 - l2); check(t2 - l2);
  }
  return off;
}

/**
 * Snaps only the lead rect; the caller applies (dx, dy) to the whole group and rounds afterwards.
 * Each axis takes the nearest offset with |offset| ≤ threshold; strict < keeps the first found on ties.
 */
export function snapLead(lead: Rect, targets: readonly Rect[], threshold: number): { dx: number; dy: number; guides: Guide[] } {
  const lx0 = lead.x, lx1 = lead.x + lead.w / 2, lx2 = lead.x + lead.w;
  const ly0 = lead.y, ly1 = lead.y + lead.h / 2, ly2 = lead.y + lead.h;
  const dx = bestAxisOffset(lx0, lx1, lx2, targets, true, threshold);
  const dy = bestAxisOffset(ly0, ly1, ly2, targets, false, threshold);
  const sx0 = lx0 + dx, sx1 = lx1 + dx, sx2 = lx2 + dx;
  const sy0 = ly0 + dy, sy1 = ly1 + dy, sy2 = ly2 + dy;
  const guides: Guide[] = [];
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    const tx0 = t.x, tx1 = t.x + t.w / 2, tx2 = t.x + t.w;
    const ty0 = t.y, ty1 = t.y + t.h / 2, ty2 = t.y + t.h;
    if (aligns(sx0, tx0, tx1, tx2)) guides.push({ axis: "x", pos: sx0, start: Math.min(sy0, ty0), end: Math.max(sy2, ty2) });
    if (aligns(sx1, tx0, tx1, tx2)) guides.push({ axis: "x", pos: sx1, start: Math.min(sy0, ty0), end: Math.max(sy2, ty2) });
    if (aligns(sx2, tx0, tx1, tx2)) guides.push({ axis: "x", pos: sx2, start: Math.min(sy0, ty0), end: Math.max(sy2, ty2) });
    if (aligns(sy0, ty0, ty1, ty2)) guides.push({ axis: "y", pos: sy0, start: Math.min(sx0, tx0), end: Math.max(sx2, tx2) });
    if (aligns(sy1, ty0, ty1, ty2)) guides.push({ axis: "y", pos: sy1, start: Math.min(sx0, tx0), end: Math.max(sx2, tx2) });
    if (aligns(sy2, ty0, ty1, ty2)) guides.push({ axis: "y", pos: sy2, start: Math.min(sx0, tx0), end: Math.max(sx2, tx2) });
  }
  return { dx, dy, guides };
}
