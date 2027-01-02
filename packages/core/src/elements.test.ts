import assert from "node:assert/strict";
import test from "node:test";
import { elementAt, layoutKey, measuredLayout, placeThreads, unmeasured, type ObjectLayout } from "./elements.ts";
import { emptyScreen, type Author, type HtmlSnapshotItem, type Rect, type ScreenDoc } from "./model.ts";
import { applyInverse, applyOperation, checkScreen, type Operation } from "./operations.ts";
import { stamp } from "./pieces.ts";

const person: Author = { kind: "person" }, object = "object0a", hex = (c: string) => c.repeat(64);
const source = (banner: string, button = `<button data-pid="buy">Start free trial</button>`) => `<body data-pid="page">${banner}<main data-pid="card"><h1 data-pid="head">Plans</h1>${button}</main></body>`;
const box = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const before = { page: box(0, 0, 1, 1), card: box(0.1, 0.2, 0.8, 0.5), head: box(0.1, 0.2, 0.8, 0.1), buy: box(0.2, 0.5, 0.2, 0.1) };
const after = { ...before, card: box(0.1, 0.4, 0.8, 0.5), head: box(0.1, 0.4, 0.8, 0.1), buy: box(0.2, 0.7, 0.4, 0.2) };
const item = (d: ScreenDoc) => d.items[object] as HtmlSnapshotItem;
const layout = (d: ScreenDoc, src: string, boxes: Record<string, Rect>) => measuredLayout(layoutKey(item(d)), src, new Map(Object.entries(boxes)));
/** The object with other content, as an edit leaves it. */
const edited = (d: ScreenDoc, version: string): ScreenDoc => ({ ...d, revision: d.revision + 1, items: { ...d.items, [object]: { ...item(d), contentVersion: hex(version) } } });
let clock = 1;
const apply = (d: ScreenDoc, op: Operation, l?: ObjectLayout) => {
  const t = applyOperation(d, op, { author: person, now: clock++, posters: new Map(), ...(l ? { layouts: new Map([[l.key, l]]) } : {}) });
  assert.ok(t.ok, JSON.stringify(t));
  const check = checkScreen(JSON.parse(JSON.stringify(t.doc)));
  assert.ok(check.ok, JSON.stringify(check));
  return t;
};
const start = () => apply(emptyScreen("s", "S", 1), { type: "addItem", item: { id: object, kind: "html-snapshot", title: "Pricing", x: 0, y: 0, width: 1000, height: 1000, entry: "index.html", contentVersion: hex("a"),
  assetManifest: { "index.html": { hash: hex("1"), mediaType: "text/html", size: 10 } }, sourceReferenceIds: [] } as never }).doc;
const on = (x: number, y: number, more: object = {}): Operation => ({ type: "addThread", thread: { id: "thread0a", anchor: { kind: "item", itemId: object }, x, y, comment: { id: "comment0", text: "Bigger" }, ...more } });
const thread = (d: ScreenDoc) => d.threads.thread0a!;

test("a comment goes on the smallest element that holds its point or its whole area, and on none over a blank part", () => {
  const l = layout(start(), source(""), before);
  assert.equal(elementAt(l, { x: 0.25, y: 0.55 })?.name, "Start free trial");
  assert.equal(elementAt(l, { x: 0.25, y: 0.55, area: { w: 0.1, h: 0.02 } })?.pid, "buy");
  assert.equal(elementAt(l, { x: 0.15, y: 0.45, area: { w: 0.3, h: 0.2 } })?.pid, "card");
  assert.equal(elementAt(l, { x: 0.05, y: 0.9 }), null);
});

test("an element whose ID a Screen cannot store, or that repeats one, takes no comment until it is stamped", () => {
  const long = "start-free-trial-button-primary", src = source("", `<button data-pid="${long}">Start free trial</button><p data-pid="head">Again</p>`);
  const boxes = { page: before.page, head: before.head, [long]: before.buy }, d = start(), l = layout(d, src, boxes);
  assert.equal(thread(apply(d, on(0.25, 0.55), l).doc).element, undefined);
  assert.deepEqual([l.unstamped, l.elements.filter((e) => e.pid === "head").length], [true, 1]);
  assert.equal(layout(d, stamp(src, (n) => `new-${n}`).source, {}).unstamped, false);
});

test("the pin and its area follow their element, wait while it is gone, and take it up again when it is back", () => {
  const d = start(), made = apply(d, on(0.25, 0.55, { area: { w: 0.1, h: 0.04 } }), layout(d, source(""), before)).doc;
  assert.deepEqual([thread(made).element?.pid, unmeasured(made)], ["buy", []]);
  const next = edited(made, "b");
  assert.deepEqual(unmeasured(next), [object]);
  assert.equal(placeThreads(next, object, layout(made, source(""), before)), null, "a layout of another version moves nothing");
  const moved = placeThreads(next, object, layout(next, source("<p>New</p>"), after))!;
  assert.deepEqual([thread(moved).x, thread(moved).y, thread(moved).area], [0.3, 0.8, { w: 0.2, h: 0.08 }]);
  const without = edited(moved, "c"), { buy: _, ...rest } = after, gone = placeThreads(without, object, layout(without, source("", ""), rest))!;
  assert.deepEqual([thread(gone).element?.gone, thread(gone).resolved, thread(gone).x, thread(gone).y], [true, false, 0.3, 0.8]);
  const again = edited(gone, "d"), back = placeThreads(again, object, layout(again, source(""), before))!;
  assert.deepEqual([thread(back).element?.gone, thread(back).x, thread(back).y], [undefined, 0.25, 0.55]);
});

test("an element that is there but not showing keeps its comment where it was", () => {
  const d = start(), made = apply(d, on(0.25, 0.55), layout(d, source(""), before)).doc, next = edited(made, "b");
  const hidden = placeThreads(next, object, layout(next, source(""), { ...before, buy: box(0, 0, 0, 0) }))!;
  assert.deepEqual([thread(hidden).element?.gone, thread(hidden).x, unmeasured(hidden)], [undefined, 0.25, []]);
});

test("undo of a pin move still works after the object moved the pin, and refuses after someone else moved it", () => {
  const d = start(), l = layout(d, source(""), before), made = apply(d, on(0.25, 0.55), l).doc;
  const move = apply(made, { type: "moveThread", threadId: "thread0a", anchor: { kind: "item", itemId: object }, x: 0.15, y: 0.25 }, l);
  assert.equal(thread(move.doc).element?.pid, "head");
  const next = edited(move.doc, "b"), l2 = layout(next, source(""), after), moved = placeThreads(next, object, l2)!;
  const undo = (x: ScreenDoc) => applyInverse(x, move.inverse, { author: person, now: clock++, posters: new Map() });
  const undone = undo(moved);
  assert.ok(undone.ok, JSON.stringify(undone));
  assert.deepEqual([thread(undone.doc).element?.pid, unmeasured(undone.doc)], ["buy", [object]]);
  assert.equal(thread(placeThreads(undone.doc, object, l2)!).y, 0.8);
  assert.equal(undo(apply(moved, { type: "moveThread", threadId: "thread0a", anchor: { kind: "item", itemId: object }, x: 0.5, y: 0.45 }, l2).doc).ok, false);
});

test("a named element wins over the one under the point, and must be there and showing", () => {
  const d = start(), l = layout(d, source(""), { ...before, head: box(0, 0, 0, 0) });
  assert.equal(thread(apply(d, on(0.25, 0.55, { piece: "card" }), l).doc).element?.pid, "card");
  const fails = (op: Operation, layouts?: ObjectLayout) => { const t = applyOperation(d, op, { author: person, now: 1, posters: new Map(), ...(layouts ? { layouts: new Map([[layouts.key, layouts]]) } : {}) }); return !t.ok && t.error.code; };
  assert.deepEqual([fails(on(0, 0, { piece: "nope" }), l), fails(on(0, 0, { piece: "head" }), l), fails(on(0, 0, { piece: "buy" }))], ["not-found", "invalid", "invalid"]);
  assert.equal(thread(apply(d, on(0.25, 0.55)).doc).element, undefined);
});
