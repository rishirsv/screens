import assert from "node:assert/strict";
import test from "node:test";
import { fileStem } from "./exports.ts";

test("a long multibyte title still fits a 255-byte file name", () => {
  const stem = fileStem("😀".repeat(40) + "漢".repeat(40));
  assert.equal(stem, "😀".repeat(40) + "漢".repeat(13));
  assert.ok(Buffer.byteLength(`0001 ${stem} 1000.html`) <= 255);
});

test("a long plain title keeps 80 characters", () => {
  assert.equal(fileStem("a".repeat(120)), "a".repeat(80));
});

test("a title with half a surrogate pair can still be encoded", () => {
  assert.equal(fileStem("a\ud83db"), "a\ufffdb");
  assert.equal(fileStem("ok 😀"), "ok 😀");
  assert.doesNotThrow(() => encodeURIComponent(fileStem("😀".repeat(79) + "\ud83d")));
});

test("names Windows reserves are escaped with or without an extension", () => {
  for (const [title, stem] of [["CON", "CON_"], ["CON.txt", "CON_.txt"], ["nul.backup", "nul_.backup"], ["lpt1", "lpt1_"], ["Console", "Console"], ["con 2", "con 2"]] as const) assert.equal(fileStem(title), stem);
});
