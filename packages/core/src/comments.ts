// Where a comment pin is. The only code that maps between a stored thread position and a world point.
// The canvas passes its display rects (so pins ride along in drag previews); MCP and screens-cli pass docRects(doc).

import type { Author, ItemId, Point, Rect, ScreenDoc, ThreadAnchor, ThreadArea, ThreadId } from "./model.ts";

export interface ThreadPosition { readonly anchor: ThreadAnchor; readonly x: number; readonly y: number; readonly area?: ThreadArea }

/** World point of a pin's tip. null only while its item is missing from `rectOf`. */
export function threadPoint(p: ThreadPosition, rectOf: (id: ItemId) => Rect | undefined): Point | null {
  if (p.anchor.kind === "world") return { x: p.x, y: p.y };
  const r = rectOf(p.anchor.itemId);
  return r ? { x: r.x + p.x * r.w, y: r.y + p.y * r.h } : null;
}

/** The position for a world point: normalized on `on` when given, else the world. */
export function positionAt(world: Point, on: { readonly itemId: ItemId; readonly rect: Rect } | null): ThreadPosition {
  if (!on) return { anchor: { kind: "world" }, x: round(world.x, 2), y: round(world.y, 2) };
  const r = on.rect;
  return { anchor: { kind: "item", itemId: on.itemId }, x: clamp01(round((world.x - r.x) / r.w, 6)), y: clamp01(round((world.y - r.y) / r.h, 6)) };
}

/** World rect of a thread's comment region. null without an area, or while its item is missing from `rectOf`. */
export function threadArea(p: ThreadPosition, rectOf: (id: ItemId) => Rect | undefined): Rect | null {
  if (!p.area) return null;
  const at = threadPoint(p, rectOf);
  if (!at) return null;
  if (p.anchor.kind === "world") return { x: at.x, y: at.y, w: p.area.w, h: p.area.h };
  const r = rectOf(p.anchor.itemId)!;
  return { x: at.x, y: at.y, w: p.area.w * r.w, h: p.area.h * r.h };
}

/** The position for a world rect drawn around a region: the pin at its top-left, the area its size, on `on` when given. */
export function areaAt(world: Rect, on: { readonly itemId: ItemId; readonly rect: Rect } | null): ThreadPosition {
  const at = positionAt({ x: world.x, y: world.y }, on);
  if (!on) return { ...at, area: { w: round(world.w, 2), h: round(world.h, 2) } };
  const r = on.rect;
  return { ...at, area: { w: clamp01(round(Math.min(world.w, r.x + r.w - world.x) / r.w, 6)), h: clamp01(round(Math.min(world.h, r.y + r.h - world.y) / r.h, 6)) } };
}

/** A comment area moved from one anchor to another, keeping its world size. Unchanged while either item's size is unknown. */
export function reanchorArea(area: ThreadArea, from: ThreadAnchor, to: ThreadAnchor, sizeOf: (id: ItemId) => { readonly w: number; readonly h: number } | undefined): ThreadArea {
  const size = (a: ThreadAnchor) => (a.kind === "world" ? { w: 1, h: 1 } : sizeOf(a.itemId));
  const a = size(from), b = size(to);
  if (!a || !b) return area;
  const r = (v: number) => Math.max(1e-6, Math.round(v * 1e6) / 1e6);
  return { w: r(area.w * a.w / b.w), h: r(area.h * a.h / b.h) };
}

/** open: waiting for the agent. needs-reply: the agent wrote last. done: an agent resolved it and the person has not
 *  checked it yet. resolved: closed. */
export type ThreadStatus = "open" | "needs-reply" | "done" | "resolved";
export function threadStatus(t: { readonly resolved: boolean; readonly resolvedBy?: Author; readonly checked?: boolean; readonly comments: readonly { readonly author: Author }[] }): ThreadStatus {
  if (t.resolved) return t.resolvedBy?.kind === "agent" && !t.checked ? "done" : "resolved";
  return t.comments.at(-1)?.author.kind === "agent" ? "needs-reply" : "open";
}

interface Numbered { readonly id: ThreadId; readonly number?: number; readonly createdAt: number }
/** Every thread's number. One without a stored number takes the next free one, in creation order. The only code that
 *  gives numbers: core stores what this returns, and the canvas shows it for a thread that is still saving. */
export function threadNumbers(threads: readonly Numbered[], last = 0): ReadonlyMap<ThreadId, number> {
  const out = new Map<ThreadId, number>();
  let n = last;
  for (const t of threads) if (t.number !== undefined) { out.set(t.id, t.number); n = Math.max(n, t.number); }
  for (const t of threads.filter((x) => x.number === undefined).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))) out.set(t.id, ++n);
  return out;
}

/** Committed item rects, for threadPoint over a ScreenDoc. */
export function docRects(doc: ScreenDoc): (id: ItemId) => Rect | undefined {
  return (id) => { const it = doc.items[id]; return it ? { x: it.x, y: it.y, w: it.width, h: it.height } : undefined; };
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
/** Rounding at an edge may step a hair outside [0, 1]. */
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
