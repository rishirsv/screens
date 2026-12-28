// Runs a saved design in a fresh context with real browser input, one step at a time, and reports what happened. Saves nothing.
// The input goes through Chrome's own pipeline at a point, so a covered or disabled control fails as it would for a person.

import type { CDPSession, Frame, Page } from "playwright-core";
import { pathValueError, type ControlValue, type ControlValues, type Declared, type PieceQuery, type Target } from "@screens/core";

/** One step. Exactly one of the keys, with at beside type. Pinch zoom is in doublings: 1 is twice as large, -1 half. */
export interface TryStep {
  readonly tap?: Target;
  readonly drag?: { readonly at: Target; readonly by: readonly [number, number]; readonly ms?: number };
  readonly pinch?: { readonly at: Target; readonly zoom: number; readonly ms?: number };
  readonly type?: string; readonly at?: Target;
  readonly key?: string;
  readonly state?: string;
  readonly set?: ControlValues;
  readonly seek?: number;
  readonly wait?: number;
  readonly read?: Target;
  readonly look?: true;
}
export interface TryReport {
  readonly steps: readonly { readonly ok: boolean; readonly message?: string }[];
  /** What each read found, in order. */
  readonly texts: readonly string[];
  readonly pictures: readonly Uint8Array[];
  /** Every control's value when the run ended, and the state it was in. */
  readonly values: ControlValues; readonly state?: string;
}
export const TRY_STEPS_MAX = 20, TRY_LOOKS_MAX = 4;
const STEP_MS_MAX = 5000, RUN_MS = 45_000, SETTLE_MS = 60;
const KEYS = ["tap", "drag", "pinch", "type", "key", "state", "set", "seek", "wait", "read", "look"] as const;

class StepError extends Error {}
const no = (message: string): never => { throw new StepError(message); };
const ms = (v: number | undefined, d: number) => Math.max(16, Math.min(STEP_MS_MAX, Number.isFinite(v) ? v! : d));

export interface TryPage {
  readonly page: Page; readonly cdp: CDPSession; readonly frame: Frame; readonly declared: Declared; readonly width: number; readonly height: number;
  /** Sends one toolkit message to the design. */
  readonly tell: (m: Record<string, unknown>) => Promise<unknown>;
  /** The design's control values as it reports them, or null when it does not. */
  readonly report: () => Promise<{ readonly values: ControlValues; readonly state: string | null } | null>;
}

export async function runSteps(t: TryPage, steps: readonly TryStep[]): Promise<TryReport> {
  const out: { ok: boolean; message?: string }[] = [], texts: string[] = [], pictures: Uint8Array[] = [], until = Date.now() + RUN_MS;
  for (const s of steps) {
    try {
      if (Date.now() > until) no(`the run passed ${RUN_MS / 1000} s, so this step did not start`);
      await step(t, s, texts, pictures);
      out.push({ ok: true });
    } catch (e) {
      out.push({ ok: false, message: e instanceof StepError ? e.message : (e as Error).message.split("\n")[0]!.slice(0, 200) });
      break;
    }
  }
  const end = await t.report().catch(() => null);
  return { steps: out, texts, pictures, values: end?.values ?? {}, ...(end?.state ? { state: end.state } : {}) };
}

async function step(t: TryPage, s: TryStep, texts: string[], pictures: Uint8Array[]): Promise<void> {
  const { page } = t, named = KEYS.filter((k) => s?.[k] !== undefined);
  if (named.length !== 1) no(`a step is one of ${KEYS.join(", ")}`);
  const settle = () => page.waitForTimeout(SETTLE_MS);
  switch (named[0]) {
    case "tap": { const p = await reach(t, s.tap!); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.waitForTimeout(40); await page.mouse.up(); return settle(); }
    case "drag": {
      const { at, by } = s.drag!, p = await reach(t, at), n = Math.max(2, Math.round(ms(s.drag!.ms, 300) / 16));
      if (!Array.isArray(by) || by.length !== 2 || !by.every(Number.isFinite)) no("drag needs by: [dx, dy]");
      const mouse = await mouseIn(t);
      await mouse.move(p.x, p.y); await mouse.down();
      const t0 = Date.now(), total = n * 16;
      for (let i = 1; i <= n; i++) { await mouse.move(p.x + by[0] * i / n, p.y + by[1] * i / n); await page.waitForTimeout(Math.max(0, t0 + total * i / n - Date.now())); }
      await mouse.up(); return settle();
    }
    case "pinch": {
      const { at, zoom } = s.pinch!, p = await reach(t, at);
      if (!Number.isFinite(zoom) || zoom === 0 || Math.abs(zoom) > 4) no("pinch needs a zoom from -4 to 4, in doublings");
      // Two fingers on a line through the point, as far apart as fits inside the frame.
      const room = Math.max(8, Math.min(p.x, t.width - p.x) - 2), far = Math.min(room, 160), near = far / 2 ** Math.abs(zoom), [a, b] = zoom > 0 ? [near, far] : [far, near];
      const touch = (type: "touchStart" | "touchMove" | "touchEnd", d?: number) => t.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: d === undefined ? [] : [{ x: p.x - d, y: p.y, id: 1 }, { x: p.x + d, y: p.y, id: 2 }] });
      await touch("touchStart", a);
      const n = Math.max(4, Math.round(ms(s.pinch!.ms, 300) / 16)), t0 = Date.now(), total = n * 16;
      for (let i = 1; i <= n; i++) { await touch("touchMove", a * (b / a) ** (i / n)); await page.waitForTimeout(Math.max(0, t0 + total * i / n - Date.now())); }
      await touch("touchEnd"); return settle();
    }
    case "type": {
      if (s.at === undefined) no("type needs at: the field to type in");
      const p = await reach(t, s.at!); await page.mouse.click(p.x, p.y);
      const focused = await t.frame.evaluate(() => { const e = document.activeElement as HTMLElement | null; return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA)$/.test(e.tagName)); });
      if (!focused) no("a click there does not put the cursor in a text field");
      await page.keyboard.type(String(s.type).slice(0, 1000)); return settle();
    }
    case "key": await page.keyboard.press(String(s.key)); return settle();
    case "state": if (!t.declared.states.includes(s.state!)) no(`no state ${JSON.stringify(s.state)}${t.declared.states.length ? `; it has ${t.declared.states.join(", ")}` : ""}`); await t.tell({ k: "state", name: s.state }); return settle();
    case "set": {
      for (const [path, v] of Object.entries(s.set!)) { const bad = pathValueError(t.declared, path, v as ControlValue); if (bad) no(bad); }
      await t.tell({ k: "set", values: s.set }); return settle();
    }
    case "seek": if (!t.declared.timeline) no("this design has no timeline"); await t.tell({ k: "time", op: "seek", v: s.seek }); return settle();
    case "wait": return page.waitForTimeout(ms(s.wait, 0));
    case "read": texts.push(await t.frame.evaluate(readText, await find(t, s.read!))); return;
    case "look": {
      if (pictures.length >= TRY_LOOKS_MAX) no(`a run takes at most ${TRY_LOOKS_MAX} pictures`);
      pictures.push(await page.screenshot({ type: "jpeg", quality: 80, timeout: STEP_MS_MAX })); return;
    }
  }
}

/** The mouse for a drag. A person's drag stays with the design past its edge. Chrome's test input loses it there when the design
 *  has a process of its own, so the drag then goes to the design's frame, which fills the window. */
async function mouseIn(t: TryPage): Promise<{ move(x: number, y: number): Promise<unknown>; down(): Promise<unknown>; up(): Promise<unknown> }> {
  const own = await t.page.context().newCDPSession(t.frame).catch(() => null);
  if (!own) return t.page.mouse;
  let x = 0, y = 0, held = false;
  const send = (type: "mouseMoved" | "mousePressed" | "mouseReleased") => own.send("Input.dispatchMouseEvent", { type, x, y, button: held || type !== "mouseMoved" ? "left" : "none", buttons: held ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
  return { move(nx, ny) { x = nx; y = ny; return send("mouseMoved"); }, down() { held = true; return send("mousePressed"); }, async up() { held = false; await send("mouseReleased"); await own.detach().catch(() => {}); } };
}

const said = (x: Target) => (typeof x === "string" ? x : JSON.stringify(x));
/** Marks the one element a target names in the live page, so what a script made can be reached too. */
async function find(t: TryPage, target: Target): Promise<string> {
  const r = await t.frame.evaluate(mark, target as string | PieceQuery);
  return r === "ok" ? "ok" : no(r === "none" ? `nothing matches ${said(target)}` : r);
}
async function reach(t: TryPage, target: Target): Promise<{ readonly x: number; readonly y: number }> {
  await find(t, target);
  const p = await t.frame.evaluate(pointIn);
  if (typeof p === "string") return no(`${said(target)} ${p}`);
  // The overlay in the way may be animating out, as it would for a person, so give it a moment before calling it covered.
  if (!p.covered) return p;
  await t.page.waitForTimeout(400);
  const again = await t.frame.evaluate(pointIn);
  return typeof again === "string" ? no(`${said(target)} ${again}`) : again.covered ? no(`${said(target)} is covered by ${again.covered}`) : again;
}

// ── These run in the design's page ──

function mark(q: string | PieceQuery): string {
  const all = (root: ParentNode, sel: string) => { try { return [...root.querySelectorAll<HTMLElement>(sel)]; } catch { return []; } };
  const byPid = (pid: string) => (pid === "body" ? document.body : all(document, `[data-pid="${CSS.escape(pid)}"]`)[0]);
  let hits: HTMLElement[];
  if (typeof q === "string") hits = [byPid(q)].filter((x) => x !== undefined);
  else {
    if (!q || (!q.tag && !q.class && !q.text && !q.name)) return "a query needs tag, class, text or name";
    const scope = q.in ? byPid(q.in) : document.body;
    if (!scope) return `nothing matches ${q.in}`;
    const label = (e: HTMLElement) => (e.getAttribute("aria-label") ?? "") + " " + ((e as HTMLInputElement).placeholder ?? "") + " " + (e.innerText ?? e.textContent ?? "");
    hits = all(scope, q.tag || "*").filter((e) => (!q.class || e.classList.contains(q.class)) && (!q.name || e.dataset.name === q.name) && !e.closest("script,style")
      && (!q.text || label(e).toLowerCase().includes(q.text.toLowerCase())));
    // Text matches every box around it too: the innermost one is meant.
    if (q.text) hits = hits.filter((e) => !hits.some((o) => o !== e && e.contains(o)));
    const seen = hits.filter((e) => e.checkVisibility({ visibilityProperty: true })); if (seen.length) hits = seen;
  }
  if (!hits.length) return "none";
  if (hits.length > 1) return `the query matches ${hits.length} elements; name one by pid or narrow it`;
  (window as unknown as Record<string, unknown>)["__screensTarget"] = hits[0];
  return "ok";
}
function readText(_: string): string { const e = (window as unknown as Record<string, HTMLElement>)["__screensTarget"]!; return ("value" in e && /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) ? String(e.value) : e.innerText ?? e.textContent ?? "").trim().slice(0, 2000); }
function pointIn(): string | { x: number; y: number; covered: string | null } {
  const e = (window as unknown as Record<string, HTMLElement>)["__screensTarget"]!;
  if (e.matches(":disabled")) return "is disabled";
  const r = e.getBoundingClientRect();
  if (!r.width || !r.height || !e.checkVisibility({ visibilityProperty: true })) return "is not visible";
  const x0 = Math.max(0, r.left), y0 = Math.max(0, r.top), x1 = Math.min(innerWidth, r.right), y1 = Math.min(innerHeight, r.bottom);
  if (x1 - x0 < 1 || y1 - y0 < 1) return "is outside the frame";
  const x = (x0 + x1) / 2, y = (y0 + y1) / 2, hit = document.elementFromPoint(x, y);
  const ok = !!hit && (hit === e || e.contains(hit) || (hit instanceof HTMLLabelElement && hit.control === e));
  return { x, y, covered: ok ? null : hit ? `<${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : hit.classList[0] ? `.${hit.classList[0]}` : ""}>` : "something else" };
}
