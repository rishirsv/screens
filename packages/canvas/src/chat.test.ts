import assert from "node:assert/strict";
import test from "node:test";
import { emptyScreen, type Author, type ScreenDoc, type Thread } from "@screens/core";
import { commentBlocks, commentsMessage, threadOfBlock } from "./engine/chat.ts";

const SCREEN = "65fbf189-4632-416a-bcdb-e4eb2ce6c848", person: Author = { kind: "person" }, agent: Author = { kind: "agent", name: "Codex" };
const thread = (n: number, comments: [Author, string][], rest: Partial<Thread> = {}): Thread => ({ id: `thread0${n}`, anchor: { kind: "world" }, x: 0, y: 0, resolved: false, createdAt: n, number: n,
  comments: comments.map(([author, text], i) => ({ id: `comment${n}${i}`, author, text, createdAt: n })) as unknown as Thread["comments"], ...rest });
const doc = (...threads: Thread[]): ScreenDoc => ({ ...emptyScreen(SCREEN, "Landing", 1), threads: Object.fromEntries(threads.map((t) => [t.id, t])), lastThreadNumber: threads.length });

test("only open comments go to the chat, each naming its own thread", () => {
  const blocks = commentBlocks(doc(thread(2, [[person, "b"], [agent, "Which?"], [person, "That one"]]), thread(1, [[person, "a"]]), thread(3, [[person, "c"], [agent, "Light or dark?"]]), thread(4, [[person, "d"]], { resolved: true })));
  assert.deepEqual(blocks.map((b) => threadOfBlock(b.text, SCREEN)), ["thread01", "thread02"]);
  assert.match(blocks[1]!.text, /\nMe: b\nCodex: Which\?\nMe: That one$/);
  assert.equal(threadOfBlock(blocks[0]!.text, "another"), null);
  assert.equal(threadOfBlock(`Note\n${blocks[0]!.text}`, SCREEN), null);
});

test("a comment on an element names it, its ID and whether it is still there", () => {
  const on = { anchor: { kind: "item" as const, itemId: "item0001" }, element: { pid: "buy", name: "Start free trial", x: 0, y: 0, measured: "k" } };
  const d = { ...doc(thread(1, [[person, "a"]], on), thread(2, [[person, "b"]], { ...on, element: { ...on.element, gone: true } })), items: { item0001: { id: "item0001", title: "Pricing" } } } as unknown as ScreenDoc;
  const [there, gone] = commentBlocks(d);
  assert.equal(there!.title, "1. Start free trial, Pricing");
  assert.match(there!.text, /itemId item0001, elementId buy\) on “Start free trial” in “Pricing”\n/);
  assert.match(gone!.text, /on “Start free trial”, which is no longer in “Pricing”\n/);
  assert.equal(threadOfBlock(there!.text, SCREEN), "thread01");
});

test("a message keeps within the limit: comments by ID when they are long, and none when even the IDs are", () => {
  const long = (n: number) => doc(...Array.from({ length: n }, (_, i) => thread(i + 1, [[person, "x".repeat(2000)]])));
  const byId = long(5), many = long(900);
  const a = commentsMessage(byId, commentBlocks(byId)), b = commentsMessage(many, commentBlocks(many));
  assert.ok(a.length <= 8000 && a.includes("thread05") && !a.includes("xxx"));
  assert.ok(b.length <= 8000 && b.includes("status open"));
});
