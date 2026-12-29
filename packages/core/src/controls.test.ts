import assert from "node:assert/strict";
import test from "node:test";
import { controlRules, valueError, type ControlRow } from "./controls.ts";

test("the value rules run from their own source, as the toolkit runs them in a page", () => {
  const alone = new Function(`return (${controlRules.toString()})()`)() as ReturnType<typeof controlRules>;
  const row = (type: ControlRow["type"], o: Partial<ControlRow>): ControlRow => ({ path: "P.a", label: "a", folder: "P", type, ...o });
  const axis = { min: 0, max: 1, step: 0.1 };
  const cases: [ControlRow, never][] = ([
    [row("slider", { min: 0, max: 5, def: 2 }), [5, 8, -1, "2"]], [row("stepper", { min: 0, max: 5, step: 1, def: 2 }), [3, 2.5]],
    [row("toggle", { def: true }), [false, 1]], [row("color", { def: "#fff" }), ["red", "url(x)"]], [row("anchor", { def: "center" }), ["top", "middle"]],
    [row("select", { options: [{ value: "a", label: "A" }], def: "a" }), ["a", "b"]], [row("image", { options: [], def: "" }), ["", "https://x.test/a.png"]],
    [row("range", { min: 0, max: 9, def: [1, 2] }), [[2, 3], [3, 2], [0, 10]]], [row("vector", { mins: [0, 0], maxs: [1, 1], def: [0, 0] }), [[1, 1], [2, 0], [0]]],
    [row("pad", { x: axis, y: axis, def: { x: 0, y: 0 } }), [{ x: 1, y: 1 }, { x: 2, y: 0 }]], [row("spring", { def: { type: "spring" } }), [{ type: "spring", bounce: 0.2 }, { type: "spring", mass: 0 }]],
  ] as [ControlRow, unknown[]][]).flatMap(([r, vs]) => vs.map((v) => [r, v] as [ControlRow, never]));
  for (const [r, v] of cases) assert.equal(alone.valueError(r, v), valueError(r, v), `${r.type} ${JSON.stringify(v)}`);
  assert.ok(cases.some(([r, v]) => valueError(r, v) === null) && cases.some(([r, v]) => valueError(r, v) !== null));
  assert.equal(alone.clipError({ at: 0.3 }), null);
  assert.notEqual(alone.clipError({ at: -1 }), null);
});
