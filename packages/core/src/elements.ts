// Which element of an object a comment is on, and where that element is now. Pure: the service measures the boxes.
// A thread's x, y and area stay the one place its pin is drawn (see threadPoint). Measuring only updates them.

import type { ThreadPosition } from "./comments.ts";
import { savedKey } from "./controls.ts";
import type { HtmlSnapshotItem, ItemId, Rect, ScreenDoc, Thread, ThreadElement } from "./model.ts";
import { PID, pieceName, pieceTree, type PieceNode } from "./pieces.ts";

/** One piece of an object and its box, in fractions of the object's size. w or h of 0: it is in the source but not showing. */
export interface ElementBox { readonly pid: string; readonly name: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
/** Every piece of one version of an object at one size. */
export interface ObjectLayout {
  /** layoutKey of the content and size measured. */
  readonly key: string;
  /** Some pieces have no usable id yet, so they are not listed. An editObject without edits gives them one. */
  readonly unstamped: boolean;
  readonly elements: readonly ElementBox[];
}

const ELEMENT_NAME_MAX = 60;
/** A piece this much of the object in both directions is its background. */
const WHOLE = 0.95;
/** Measured edges and a drawn region may differ by a rounding step. */
const SLACK = 0.002;

/** What a layout depends on: the content, the values it opens with, and its size. */
export const layoutKey = (it: Pick<HtmlSnapshotItem, "contentVersion" | "width" | "height"> & { readonly saved?: HtmlSnapshotItem["saved"] | undefined }): string =>
  `${it.contentVersion}:${savedKey(it.saved)}:${it.width}x${it.height}`;

/** Joins an entry's source with the boxes its page reported, in source order. */
export function measuredLayout(key: string, source: string, boxes: ReadonlyMap<string, Rect>): ObjectLayout {
  const elements: ElementBox[] = [], seen = new Set<string>();
  const tree = pieceTree(source);
  let unstamped = false;
  const walk = (n: PieceNode) => {
    // A source without a body tag has nowhere to keep an id for the whole page.
    // An id that is missing, repeated or not one Screens can store gets replaced by stamping.
    if (!PID.test(n.pid) || seen.has(n.pid)) unstamped ||= n !== tree;
    else {
      seen.add(n.pid);
      const b = boxes.get(n.pid), name = pieceName(n);
      elements.push({ pid: n.pid, name: name.length > ELEMENT_NAME_MAX ? `${name.slice(0, ELEMENT_NAME_MAX - 1)}…` : name, x: b?.x ?? 0, y: b?.y ?? 0, w: b?.w ?? 0, h: b?.h ?? 0 });
    }
    n.children.forEach(walk);
  };
  walk(tree);
  return { key, unstamped, elements };
}

/** The smallest element that holds a position's point, or its whole area. null on a blank part. */
export function elementAt(layout: ObjectLayout, p: Pick<ThreadPosition, "x" | "y" | "area">): ElementBox | null {
  const w = p.area?.w ?? 0, h = p.area?.h ?? 0;
  let best: ElementBox | null = null;
  for (const e of layout.elements) {
    if (e.w <= 0 || e.h <= 0 || (e.w >= WHOLE && e.h >= WHOLE)) continue;
    if (p.x < e.x - SLACK || p.y < e.y - SLACK || p.x + w > e.x + e.w + SLACK || p.y + h > e.y + e.h + SLACK) continue;
    // A later element of the same size is inside the earlier one, or on top of it.
    if (!best || e.w * e.h <= best.w * best.h) best = e;
  }
  return best;
}

/** What a thread stores about the element it is on. */
export function elementOf(layout: ObjectLayout, e: ElementBox, p: Pick<ThreadPosition, "x" | "y" | "area">): ThreadElement {
  return { pid: e.pid, name: e.name, x: round((p.x - e.x) / e.w), y: round((p.y - e.y) / e.h), ...(p.area ? { w: round(p.area.w / e.w), h: round(p.area.h / e.h) } : {}), measured: layout.key };
}

const objectOf = (doc: ScreenDoc, t: Thread): HtmlSnapshotItem | null => {
  const it = t.element && t.anchor.kind === "item" ? doc.items[t.anchor.itemId] : undefined;
  return it?.kind === "html-snapshot" ? it : null;
};

/** Objects with comments on their elements that changed since those were measured. */
export function unmeasured(doc: ScreenDoc): readonly ItemId[] {
  const out = new Set<ItemId>();
  for (const t of Object.values(doc.threads)) { const it = objectOf(doc, t); if (it && t.element!.measured !== layoutKey(it)) out.add(it.id); }
  return [...out];
}

/** Puts every comment on an element of `itemId` where that element is now. It follows from the content, so it writes no
 *  inverse entry and leaves the revision to the caller. null when the layout is of another version, or nothing is out of date. */
export function placeThreads(doc: ScreenDoc, itemId: ItemId, layout: ObjectLayout): ScreenDoc | null {
  const moved: Record<string, Thread> = {};
  for (const t of Object.values(doc.threads)) {
    const it = objectOf(doc, t), el = t.element;
    if (!it || !el || it.id !== itemId || layoutKey(it) !== layout.key || el.measured === layout.key) continue;
    const { gone: _, ...kept } = el, e = layout.elements.find((x) => x.pid === el.pid);
    const element: ThreadElement = { ...kept, measured: layout.key, ...(e ? {} : { gone: true }) };
    // Deleted or not showing: the pin waits at its last place.
    if (!e || e.w <= 0 || e.h <= 0) { moved[t.id] = { ...t, element }; continue; }
    moved[t.id] = { ...t, element, x: clamp01(round(e.x + el.x * e.w)), y: clamp01(round(e.y + el.y * e.h)),
      ...(t.area && el.w !== undefined && el.h !== undefined ? { area: { w: Math.max(1e-6, round(el.w * e.w)), h: Math.max(1e-6, round(el.h * e.h)) } } : {}) };
  }
  return Object.keys(moved).length ? { ...doc, threads: { ...doc.threads, ...moved } } : null;
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
