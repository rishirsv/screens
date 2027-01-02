import assert from "node:assert/strict";
import test from "node:test";
import { spreadZoom, stackPins } from "./engine/pins.ts";

const pins = (...at: [number, number][]) => at.map(([x, y], i) => ({ id: String(i + 1), at: { x, y } }));

test("pins stack only while they touch on screen", () => {
  const p = pins([0, 0], [40, 0], [500, 0]);
  assert.deepEqual(stackPins(p, 1), []);
  assert.deepEqual(stackPins(p, 0.41), [["1", "2"]]);
});

test("a chain of touching pins is one stack, across cell edges and negative positions", () => {
  assert.deepEqual(stackPins(pins([-20, -5], [30, 0], [5, 0], [300, 0]), 1), [["1", "2", "3"]]);
});

test("a stack spreads at the zoom that parts its closest pins, unless they share a spot", () => {
  const p = pins([0, 0], [40, 0], [100, 0]), z = spreadZoom(p.map((x) => x.at))!;
  assert.deepEqual(stackPins(p, z), []);
  assert.equal(spreadZoom([{ x: 0, y: 0 }, { x: 0, y: 0 }]), null);
  assert.equal(spreadZoom([{ x: 0, y: 0 }, { x: 2, y: 0 }]), null);
});
