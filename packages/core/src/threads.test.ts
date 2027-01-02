import assert from "node:assert/strict";
import test from "node:test";
import { threadNumbers, threadStatus } from "./comments.ts";
import { emptyScreen, type Author, type ScreenDoc } from "./model.ts";
import { applyInverse, applyOperation, checkScreen, type Operation } from "./operations.ts";

const person: Author = { kind: "person" }, agent: Author = { kind: "agent", name: "Agent" };
let clock = 1;
const ctx = (author: Author) => ({ author, now: clock++, posters: new Map() });
/** Each step goes through JSON, as storage does, so no undefined field can hide. */
const stored = (d: ScreenDoc) => JSON.parse(JSON.stringify(d)) as ScreenDoc;
function run(doc: ScreenDoc, author: Author, op: Operation) {
  const t = applyOperation(doc, op, ctx(author));
  assert.ok(t.ok, JSON.stringify(t));
  const check = checkScreen(stored(t.doc));
  assert.ok(check.ok, JSON.stringify(check));
  return { doc: stored(t.doc), inverse: t.inverse! };
}
const add = (id: string): Operation => ({ type: "addThread", thread: { id, anchor: { kind: "world" }, x: 0, y: 0, comment: { id: `c${id}`, text: id } } });
const reply = (threadId: string, id: string): Operation => ({ type: "addComment", threadId, comment: { id, text: id } });
const resolve = (threadId: string, resolved = true): Operation => ({ type: "resolveThread", threadId, resolved });
const start = (...ids: string[]) => ids.reduce((d, id) => run(d, person, add(id)).doc, emptyScreen("s", "S", 1));
const numbers = (d: ScreenDoc) => Object.fromEntries(threadNumbers(Object.values(d.threads), d.lastThreadNumber));

test("deleting a comment leaves the others their numbers, and its own is not reused until undo brings it back", () => {
  const gone = run(start("thread0a", "thread0b", "thread0c"), person, { type: "removeComment", threadId: "thread0b", commentId: "cthread0b" });
  const next = run(gone.doc, person, add("thread0d")).doc;
  assert.deepEqual(numbers(next), { thread0a: 1, thread0c: 3, thread0d: 4 });
  const back = applyInverse(next, gone.inverse, ctx(person));
  assert.ok(back.ok);
  assert.deepEqual(numbers(back.doc), { thread0a: 1, thread0b: 2, thread0c: 3, thread0d: 4 });
});

test("a Screen saved before numbers keeps the numbers it showed, in creation order", () => {
  const { lastThreadNumber: _, ...old } = start("thread0a", "thread0b", "thread0c");
  const legacy = { ...old, threads: Object.fromEntries(Object.entries(old.threads).map(([id, { number: __, ...t }]) => [id, t])) } as ScreenDoc;
  assert.ok(checkScreen(legacy).ok);
  assert.deepEqual(numbers(legacy), { thread0a: 1, thread0b: 2, thread0c: 3 });
  const gone = run(legacy, person, { type: "removeComment", threadId: "thread0c", commentId: "cthread0c" }).doc;
  assert.deepEqual(numbers(run(gone, person, add("thread0d")).doc), { thread0a: 1, thread0b: 2, thread0d: 4 });
});

test("an agent's resolve waits for the person, whose resolve checks it and whose reply reopens it", () => {
  let d = start("thread0a");
  const status = () => threadStatus(d.threads.thread0a!);
  assert.equal(status(), "open");
  d = run(d, agent, reply("thread0a", "reply00r1")).doc; assert.equal(status(), "needs-reply");
  const done = run(d, agent, resolve("thread0a")); d = done.doc; assert.equal(status(), "done");
  assert.ok(!applyOperation(d, resolve("thread0a"), ctx(agent)).ok);
  const undone = applyInverse(d, done.inverse, ctx(person));
  assert.ok(undone.ok); assert.equal(threadStatus(undone.doc.threads.thread0a!), "needs-reply"); assert.ok(checkScreen(stored(undone.doc)).ok);
  const checked = run(d, person, resolve("thread0a")); assert.equal(threadStatus(checked.doc.threads.thread0a!), "resolved");
  const again = run(checked.doc, person, reply("thread0a", "reply00r2")); d = again.doc; assert.equal(status(), "open");
  const back = applyInverse(d, again.inverse, ctx(person));
  assert.ok(back.ok); assert.equal(threadStatus(back.doc.threads.thread0a!), "resolved");
});

test("an agent's reply leaves a resolved comment closed", () => {
  const d = run(start("thread0a"), person, resolve("thread0a")).doc;
  assert.equal(threadStatus(run(d, agent, reply("thread0a", "reply00r")).doc.threads.thread0a!), "resolved");
});

test("an import with a repeated or unissued number is refused", () => {
  const d = start("thread0a", "thread0b");
  const bad = (number: number) => checkScreen({ ...d, threads: { ...d.threads, thread0b: { ...d.threads.thread0b, number } } }).ok;
  assert.equal(bad(1), false); assert.equal(bad(9), false); assert.equal(bad(2), true);
});
