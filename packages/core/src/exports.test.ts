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
