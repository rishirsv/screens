// The prototype toolkit, window.screens. inlineBundle adds it to every design that can run code, after the canvas bridge and
// before the design's own scripts. It knows no particular design: a design declares controls, states and a timeline, and the
// canvas draws the tools for them. Messages to the canvas are data only: {kind:"kit", m:{k, ...}}.

import type { SavedControls } from "@screens/core";

/** What a page starts with. live: a person can use it at once, with no canvas around it (an exported file). */
export interface KitStart { readonly saved?: SavedControls; readonly live?: boolean }

const START = "window.__screens={/*saved-controls*/};";
const startScript = (s: KitStart): string => `window.__screens=${JSON.stringify({ values: s.saved?.values ?? {}, ...(s.saved?.state === undefined ? {} : { state: s.saved.state }), ...(s.live ? { live: true } : {}) })
  .replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")};`;

/** A built page is cached without saved values, so keeping new ones builds nothing again. encode: how the cached text is
 *  escaped, when it already sits in an attribute. */
export function withSaved(html: string, saved: SavedControls | undefined, encode: (s: string) => string = (s) => s): string {
  return saved ? html.replace(START, () => encode(startScript({ saved }))) : html;
}

export const kitScript = (start?: KitStart): string => `<script>${start ? startScript(start) : START}${KIT}</script>`;

// No backticks inside: the whole program is one raw template string.
export const KIT = String.raw`(() => {
"use strict";
const boot = window.__screens || {}, host = parent, realNow = performance.now.bind(performance), realRaf = requestAnimationFrame.bind(window);
delete window.__screens;
const send = (k, o) => { try { host.postMessage({ kind: "kit", m: { k, ...o } }, "*"); } catch (_) {} };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), copy = (v) => JSON.parse(JSON.stringify(v)), has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/* One clock for the page: requestAnimationFrame, timers, performance.now() and CSS animation slow down and pause together. */
let vt = realNow(), last = vt, seen = vt, speed = 1, run = true, seq = 1, slowed = false;
const frames = new Map(), timers = new Map(), ticks = new Set();
performance.now = () => (seen = Math.max(seen, run ? vt + Math.max(0, realNow() - last) * speed : vt));
window.requestAnimationFrame = (f) => { if (typeof f !== "function") return realRaf(f); frames.set(++seq, f); return seq; };
window.cancelAnimationFrame = (i) => { frames.delete(i); };
const later = (f, d, every, a) => { timers.set(++seq, { f, at: performance.now() + Math.max(0, +d || 0), every, a }); return seq; };
window.setTimeout = (f, d, ...a) => later(f, d, 0, a);
window.setInterval = (f, d, ...a) => later(f, d, Math.max(1, +d || 0), a);
window.clearTimeout = window.clearInterval = (i) => { timers.delete(i); };
// An exception reaches the page's error handlers, as it would from the browser's own callbacks.
const guard = (f, ...a) => { try { f(...a); } catch (e) { reportError(e); } };
realRaf(function loop(n) {
  realRaf(loop);
  const dt = clamp(n - last, 0, 64); last = n;
  if (run) {
    vt = Math.max(vt + dt * speed, seen);
    for (const [i, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (vt >= t.at && timers.has(i)) { if (t.every) t.at = vt + t.every; else timers.delete(i); if (typeof t.f === "function") guard(t.f, ...t.a); }
    for (const [i, f] of [...frames]) if (frames.delete(i)) guard(f, vt);
    for (const f of [...ticks]) guard(f, vt);
  }
  const rate = run ? speed : 0;
  if (rate !== 1 || slowed) { for (const a of document.getAnimations()) if (a.playbackRate !== rate) a.playbackRate = rate; slowed = rate !== 1; }
});

/* What a design got wrong, by control name. The object is saved all the same. */
const misuse = (name, message) => send("misuse", { name: String(name).slice(0, 120), message: String(message).slice(0, 200) });

/* ---- Controls ---- */
const words = (k) => k.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase()).replace(/ ([A-Z])(?=[a-z])/g, (_, c) => " " + c.toLowerCase());
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl|oklch|color)a?\(.*\)|transparent)$/i, GRAD = /^(linear|radial|conic)-gradient\(/i;
const stepFor = (a, b) => { const r = b - a; return r <= 1 ? 0.01 : r <= 10 ? 0.1 : r <= 1000 ? 1 : 10; };
const slider = (d, a, b, s) => {
  if (![d, a, b].every(Number.isFinite) || !(b > a)) throw new Error("a slider needs [value, min, max] with min below max");
  return { type: "slider", def: d, min: a, max: b, step: s > 0 ? s : stepFor(a, b) };
};
function control(v) {
  if (Array.isArray(v)) return slider(...v);
  if (typeof v === "number") return v < 0 ? slider(v, v * 3, -v * 3, 1) : v <= 1 ? slider(v, 0, 1, 0.01) : v <= 10 ? slider(v, 0, v * 3, 0.1) : slider(v, 0, v * 3, v > 100 ? 10 : 1);
  if (typeof v === "boolean") return { type: "toggle", def: v };
  if (typeof v === "string") return COLOR.test(v) || GRAD.test(v) ? { type: "color", def: v } : { type: "text", def: v };
  if (!v || typeof v.type !== "string") return null;
  const { default: d, read, options, x, y, labels, min, max, step, ease, allowGradient, ...rest } = v, c = rest;
  if (min !== undefined) c.min = min; if (max !== undefined) c.max = max; if (step !== undefined) c.step = step;
  if (labels) c.labels = Array.isArray(labels) ? labels : [labels.x || "X", labels.y || "Y"];
  const opt = (options || []).map((o) => (o && typeof o === "object" ? o : { value: o, label: String(o) }));
  switch (v.type) {
    case "slider": return { ...c, ...slider(d ?? c.min ?? 0, c.min ?? 0, c.max ?? 100, c.step) };
    case "toggle": case "boolean": c.type = "toggle"; c.def = !!d; break;
    case "select": if (!opt.length) throw new Error("a select needs options"); c.options = opt; c.def = d ?? opt[0].value; break;
    case "image": c.options = opt; c.def = d ?? opt[0]?.value ?? ""; break;
    case "pad": { const ax = slider(...(x || [0, -1, 1, 0.01])), ay = slider(...(y || [0, -1, 1, 0.01])); c.x = ax; c.y = ay; c.def = d || { x: ax.def, y: ay.def }; break; }
    case "range": c.min ??= 0; c.max ??= 100; c.step ??= c.max - c.min <= 1 ? 0.01 : 1; c.def = d || [c.min, c.max]; break;
    case "angle": c.min = 0; c.max = 359; c.step ??= 1; c.def = d ?? 0; break;
    case "vector": { c.def = d || [0, 0]; if (Array.isArray(min)) { c.mins = min; delete c.min; } else if (min !== undefined) c.mins = c.def.map(() => min); if (Array.isArray(max)) { c.maxs = max; delete c.max; } else if (max !== undefined) c.maxs = c.def.map(() => max); c.step = Array.isArray(step) ? step[0] : step ?? 0.01; break; }
    case "anchor": c.def = d || "center"; break;
    case "stepper": c.min ??= 0; c.max ??= 10; c.step ??= 1; c.def = d ?? c.min; break;
    case "seed": c.min ??= 0; c.max ??= 999999; c.def = d ?? 42; break;
    case "progress": c.min = 0; c.max = 1; c.step = 0.001; c.duration ??= 1; c.def = d ?? 0; break;
    case "path": c.width ??= 270; c.height ??= 134; c.def = d || "M 16 " + (c.height - 32) + " C " + c.width * 0.4 + " " + (c.height - 32) + " " + c.width * 0.6 + " 30 " + (c.width - 16) + " 30"; break;
    case "spring": return { type: "spring", label: v.label, def: v.stiffness ? { type: "spring", stiffness: v.stiffness, damping: v.damping ?? 25, mass: v.mass ?? 1 } : { type: "spring", visualDuration: v.visualDuration ?? 0.4, bounce: v.bounce ?? 0.2 } };
    case "easing": return { type: "easing", label: v.label, def: { type: "easing", duration: v.duration ?? 0.3, ease: ease || [0.25, 0.1, 0.25, 1] } };
    case "color": case "gradient": c.type = "color"; c.solid = allowGradient === false; c.def = d || "#888888"; break;
    case "text": c.def = d ?? ""; break;
    case "monitor": if (typeof read !== "function") throw new Error("a monitor needs read, a function that returns a number"); break;
    case "action": break;
    default: throw new Error('there is no control type "' + v.type + '"');
  }
  return c;
}
const flat = (name, cfg, pre, out) => {
  for (const [k, v] of Object.entries(cfg)) {
    if (k === "_collapsed") continue;
    const path = pre + k; let c = null;
    try { c = control(v); } catch (e) { misuse(name + "." + path, e.message); if (has(Object(v), "default")) put(out.extra, path, v.default); continue; }
    if (c) out.rows.push({ path, folder: pre.slice(0, -1), ...c, label: c.label || words(k), read: v && v.read });
    else if (v && typeof v === "object") { out.rows.push({ path, label: words(k), type: "folder", folder: pre.slice(0, -1), collapsed: !!v._collapsed }); flat(name, v, path + ".", out); }
    else misuse(name + "." + path, "this is not a control");
  }
  return out;
};
const put = (o, path, v) => { const p = path.split("."); let n = o; while (p.length > 1) n = n[p.shift()] ??= {}; n[p[0]] = v; };
// A saved value that no longer suits its control falls back to the default. The canvas reports it.
const suits = (r, v) => { const d = r.def; if (d === undefined || typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d)) return false; if (r.type === "select") return r.options.some((o) => o.value === v); if (typeof v === "number") return Number.isFinite(v); if (Array.isArray(d)) return v.length === d.length; return r.type !== "pad" || Number.isFinite(v.x) && Number.isFinite(v.y); };
const fit = (r, v) => (typeof v === "number" && typeof r.min === "number" ? clamp(v, r.min, r.max) : v);
const panels = new Map(); let watched = false;
function dial(name, config, opts) {
  name = String(name); const { rows, extra } = flat(name, config || {}, "", { rows: [], extra: {} }), vals = {}, live = extra, subs = new Set(), row = (p) => rows.find((r) => r.path === p && "def" in r);
  for (const r of rows) if ("def" in r) { const s = (boot.values || {})[name + "." + r.path]; vals[r.path] = suits(r, s) ? fit(r, s) : r.def; put(live, r.path, copy(vals[r.path])); }
  const tell = () => { for (const f of [...subs]) guard(f, live); };
  const write = (path, v, quiet) => { const r = row(path); if (!r || !suits(r, v)) return false; v = fit(r, v); vals[path] = v; put(live, path, copy(v)); tell(); if (!quiet) send("values", { values: { [name + "." + path]: v } }); return true; };
  const playing = new Map();
  const p = {
    write, act: (path) => { if (rows.some((r) => r.path === path && r.type === "action")) opts?.onAction?.(path); },
    vals: () => Object.fromEntries(Object.entries(vals).map(([k, v]) => [name + "." + k, v])),
    play: (path) => { const r = row(path); if (!r || r.type !== "progress") return; if (playing.delete(path)) return send("playing", { path: name + "." + path, on: false }); playing.set(path, { v: vals[path] >= 0.999 ? 0 : vals[path], t: vt, r }); send("playing", { path: name + "." + path, on: true }); },
  };
  ticks.add((now) => { for (const [path, q] of [...playing]) { q.v += (now - q.t) / 1000 / q.r.duration; q.t = now; if (q.v >= 1) { if (q.r.loop) q.v %= 1; else { q.v = 1; playing.delete(path); send("playing", { path: name + "." + path, on: false }); } } write(path, q.v); } });
  let mt = 0; const mons = rows.filter((r) => r.type === "monitor");
  if (mons.length) ticks.add((now) => { if (!watched || now - mt < 50) return; mt = now; for (const m of mons) send("monitor", { path: name + "." + m.path, v: +m.read() || 0 }); });
  panels.set(name, p);
  send("declare", { what: "dial", name, rows: rows.map(({ read, ...r }) => r) });
  send("values", { values: p.vals(), start: true });
  return {
    name, values: live, subscribe(f) { subs.add(f); f(live); return () => subs.delete(f); },
    set(path, v) { if (!row(path)) { misuse(name + "." + path, "set() names no control here"); return; } if (!write(path, v)) misuse(name + "." + path, "set() was given a value this control does not take"); },
  };
}

/* ---- States: named starting points, such as empty, partial or full data ---- */
let states = null, stateCb = null, state;
function scenarios(map, onChange) {
  const names = Object.keys(map); if (!names.length || typeof onChange !== "function") throw new Error("scenarios needs at least one state and a function");
  states = map; stateCb = onChange; state = names.includes(boot.state) ? boot.state : names[0];
  send("declare", { what: "states", names }); send("state", { name: state }); onChange(map[state], state); return state;
}
const setState = (name) => { if (!states || !has(states, name)) return; state = name; send("state", { name }); guard(stateCb, states[name], name); };

/* ---- Motion ---- */
const ease = (e, x) => { if (x <= 0) return 0; if (x >= 1) return 1; const [a, b, c, d] = e, f = (p, q, t) => 3 * p * t * (1 - t) ** 2 + 3 * q * t * t * (1 - t) + t ** 3; let lo = 0, hi = 1, t = x; for (let i = 0; i < 24; i++) { if (f(a, c, t) < x) lo = t; else hi = t; t = (lo + hi) / 2; } return f(b, d, t); };
const phys = (s) => { if (s.stiffness) return { k: s.stiffness, c: s.damping ?? 25, m: s.mass ?? 1 }; const w = 2 * Math.PI / (Math.max(0.05, s.visualDuration ?? 0.4) * 1.2); return { k: w * w, c: 2 * clamp(1 - (s.bounce ?? 0), 0.05, 1) * w, m: 1 }; };
// How far a transition is, t seconds in. dur is the clip it has to settle within.
const curve = (tr, t, dur) => {
  if (t <= 0) return 0; tr = tr || { type: "spring", bounce: 0.2 };
  if (tr.type === "easing") return ease(tr.ease || [0.25, 0.1, 0.25, 1], t / (dur ?? tr.duration ?? 0.3));
  const { k, c, m } = phys(tr.stiffness ? tr : { ...tr, visualDuration: tr.visualDuration ?? (dur ?? 0.5) * 0.6 }), w = Math.sqrt(k / m), z = c / (2 * Math.sqrt(k * m));
  if (z < 0.999) { const d = w * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w * t) * (Math.cos(d * t) + z * w / d * Math.sin(d * t)); }
  return 1 - Math.exp(-w * t) * (1 + w * t);
};
const still = matchMedia("(prefers-reduced-motion: reduce)"), motions = [];
function motion(value = 0, base = { type: "spring", visualDuration: 0.4, bounce: 0 }) {
  const subs = new Set(); let v = 0, a = null;
  const m = {
    value, target: value, get velocity() { return v; }, get moving() { return !!a; },
    subscribe(f) { subs.add(f); f(m.value); return () => subs.delete(f); },
    set(x) { a = null; v = 0; m.value = m.target = x; for (const f of [...subs]) guard(f, x); },
    to(x, o = {}) { if (still.matches) { m.set(x); if (o.onDone) guard(o.onDone); return m; } m.target = x; v = o.velocity ?? v; a = { x, tr: o.transition || o.spring || base, from: m.value, t0: vt, p: vt, done: o.onDone }; return m; },
    stop() { a = null; v = 0; m.target = m.value; return m; },
  };
  ticks.add((now) => {
    if (!a) return; const A = a;
    if (A.tr.type === "easing") { const t = (now - A.t0) / 1000, p = ease(A.tr.ease || [0.25, 0.1, 0.25, 1], t / (A.tr.duration ?? 0.3)); m.value = A.from + (A.x - A.from) * p; if (p >= 1) a = null; }
    else {
      const { k, c, m: ms } = phys(A.tr), size = Math.max(1, Math.abs(A.x - A.from)); let dt = Math.min(0.064, (now - A.p) / 1000); A.p = now;
      while (dt > 0) { const h = Math.min(dt, 0.002); v += (-k * (m.value - A.x) - c * v) / ms * h; m.value += v * h; dt -= h; }
      if (Math.abs(m.value - A.x) < 0.0005 * size && Math.abs(v) < 0.005 * size) { m.value = A.x; v = 0; a = null; }
    }
    for (const f of [...subs]) guard(f, m.value);
    // A subscriber may have stopped or redirected it: only an arrival is done.
    if (!a && m.value === A.x && A.done) guard(A.done);
  });
  motions.push(m); return m;
}
// Where a release should land. threshold is the share of the way to the next stop; flick is a speed in units per second;
// coast lets the momentum run on for that many seconds, for wheels and long lists.
function settle(value, velocity, { stops, from, threshold = 0.5, flick = Infinity, coast = 0 } = {}) {
  if (!Array.isArray(stops) || !stops.length) throw new Error("settle needs stops, a list of numbers");
  const s = [...stops].sort((a, b) => a - b), near = (x) => s.reduce((a, b) => (Math.abs(b - x) < Math.abs(a - x) ? b : a));
  if (coast) return near(value + velocity * coast);
  from ??= near(value);
  if (Math.abs(velocity) >= flick) return velocity > 0 ? s.find((x) => x > value + 1e-6) ?? s.at(-1) : s.findLast((x) => x < value - 1e-6) ?? s[0];
  if (value === from) return from;
  const dir = Math.sign(value - from), path = s.filter((x) => (dir > 0 ? x > from : x < from)); if (dir < 0) path.reverse();
  let at = from; for (const n of path) { if (Math.abs(value - at) / Math.abs(n - at) >= threshold && Math.sign(value - at) === dir) at = n; else break; } return at;
}

/* ---- Gestures: mouse, touch, trackpad pinch and replayed input all arrive the same way ---- */
const need = (t, w) => { const e = typeof t === "string" ? document.querySelector(t) : t; if (!e) { const m = "nothing matches " + JSON.stringify(t); misuse(w, m); throw new Error("screens." + w + ": " + m); } return e; };
function gesture(target, o = {}) {
  const el = need(target, "gesture"), pts = new Map(), axis = o.axis || "both"; let g = null, wt = 0, ate = false;
  const place = (e) => {
    const r = el.getBoundingClientRect(), [a, b] = [...pts.values()], x = g.kind === "pinch" && b ? (a.x + b.x) / 2 : e.clientX, y = g.kind === "pinch" && b ? (a.y + b.y) / 2 : e.clientY;
    g.px = x - r.left; g.py = y - r.top; const n = Math.atan2(g.py - r.height / 2, g.px - r.width / 2) * 180 / Math.PI; if (g.a !== undefined) g.turn += ((n - g.a + 540) % 360) - 180; g.a = n;
  };
  el.style.touchAction = o.pinch || axis === "both" ? "none" : axis === "x" ? "pan-y" : "pan-x"; el.style.userSelect = el.style.webkitUserSelect = "none";
  // On the design's clock, so a slowed drag throws as far as it looks.
  const now = () => performance.now(), dist = () => { const [a, b] = [...pts.values()]; return Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)); };
  const begin = (e, kind) => { g = { x: 0, y: 0, vx: 0, vy: 0, zoom: 0, vzoom: 0, turn: 0, vturn: 0, kind, startX: e.clientX, startY: e.clientY, target: e.target, on: false, far: false, h: [] }; place(e); g.startPx = g.px; g.startPy = g.py; o.onPress?.(g, e); };
  const move = (e) => {
    const t = now(); place(e); g.h.push([t, g.x, g.y, g.zoom, g.turn]); while (g.h.length > 2 && t - g.h[0][0] > 80) g.h.shift();
    const a = g.h[0], b = g.h.at(-1), d = (b[0] - a[0]) / 1000; if (d > 0) { g.vx = (b[1] - a[1]) / d; g.vy = (b[2] - a[2]) / d; g.vzoom = (b[3] - a[3]) / d; g.vturn = (b[4] - a[4]) / d; } o.onMove?.(g, e);
  };
  const end = (e) => {
    const q = g; g = null; if (!q) return;
    if (q.on) { if (now() - (q.h.at(-1)?.[0] ?? 0) > 80) q.vx = q.vy = q.vzoom = q.vturn = 0; o.onEnd?.(q, e); }
    else if (e.type === "pointerup" && !q.far && !q.target.closest?.("button,a,input,select,textarea,label")) o.onTap?.(q, e);
    o.onRelease?.(q, e);
  };
  el.addEventListener("pointerdown", (e) => {
    // A drag under Move edits the design. Only Interact, a copied input, or a page on its own reaches a gesture.
    if (e.button || (e.isTrusted && !using && !boot.live)) return; ate = false; clearTimeout(wt); if (g && g.wheel) end(e); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && o.pinch) { if (!g) begin(e, "pinch"); g.kind = "pinch"; g.d0 = dist(); g.z0 = g.zoom; g.a = undefined; if (!g.on) { g.on = ate = true; g.ox = g.oy = 0; o.onStart?.(g, e); } }
    else if (pts.size === 1) begin(e, "drag");
  });
  el.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId) || !g) return; const q = { x: e.clientX, y: e.clientY };
    if (g.kind === "pinch") { pts.set(e.pointerId, q); if (pts.size < 2) return; g.zoom = g.z0 + Math.log2(dist() / g.d0); move(e); return; }
    const dx = q.x - g.startX, dy = q.y - g.startY;
    if (!g.on) {
      if (Math.hypot(dx, dy) < 6) return;
      const first = !g.far; g.far = true;
      // The way a drag begins decides it: one that starts across a locked axis is not this gesture's.
      if (first) g.across = axis === "x" && Math.abs(dy) > Math.abs(dx) || axis === "y" && Math.abs(dx) > Math.abs(dy);
      if (g.across) return;
      g.on = ate = true; g.ox = dx; g.oy = dy; try { el.setPointerCapture(e.pointerId); } catch (_) {} o.onStart?.(g, e);
    }
    g.x = axis === "y" ? 0 : dx - g.ox; g.y = axis === "x" ? 0 : dy - g.oy; move(e);
  });
  const up = (e) => { if (!pts.delete(e.pointerId) || pts.size) return; end(e); };
  addEventListener("pointerup", up); addEventListener("pointercancel", up);
  el.addEventListener("click", (e) => { if (ate) { ate = false; e.stopPropagation(); e.preventDefault(); } }, true);
  if (o.pinch) el.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return; e.preventDefault();
    if (!g) { begin(e, "pinch"); g.on = g.wheel = true; o.onStart?.(g, e); } if (!g.wheel) return;
    g.zoom -= clamp(e.deltaY, -40, 40) * 0.012; move(e); clearTimeout(wt); wt = setTimeout(() => { if (g && g.wheel) end(e); }, 140);
  }, { passive: false });
  return { get active() { return !!g?.on; } };
}

// A short tick for detents and snaps: a quiet click, and a tap from the motor on phones that have one.
let audio = null, ticked = 0;
function tick(strength = 0.5) {
  if (!used || !run || realNow() - ticked < 25) return; ticked = realNow(); try { navigator.vibrate?.(Math.round(4 + strength * 10)); } catch (_) {}
  try { audio ??= new AudioContext(); if (audio.state !== "running") audio.resume(); const o = audio.createOscillator(), g = audio.createGain(), n = audio.currentTime; o.frequency.setValueAtTime(1900, n); o.frequency.exponentialRampToValueAtTime(500, n + 0.018); g.gain.setValueAtTime(0.06 * clamp(strength, 0.01, 1), n); g.gain.exponentialRampToValueAtTime(0.0001, n + 0.03); o.connect(g).connect(audio.destination); o.start(n); o.stop(n + 0.035); } catch (_) {}
}

/* ---- Zoom: one view grows out of a piece of the next ---- */
function zoom(stage, levels, { radius = 0 } = {}) {
  const box = need(stage, "zoom"); if (!Array.isArray(levels) || levels.length < 2) throw new Error("screens.zoom needs at least two views");
  if (getComputedStyle(box).position === "static") box.style.position = "relative"; box.style.overflow = "hidden";
  const L = levels.map((l) => { const el = need(l.el, "zoom"); Object.assign(el.style, { position: "absolute", inset: "0", transformOrigin: "0 0", overflow: "hidden" }); const veil = document.createElement("div"); veil.style.cssText = "position:absolute;inset:0;pointer-events:none;opacity:0;z-index:99"; el.append(veil); return { ...l, el, veil }; });
  const rect = (o) => { const h = typeof o.hole === "function" ? o.hole() : o.el.querySelector(o.hole); if (!h) { misuse("zoom", "nothing matches the hole " + JSON.stringify(String(o.hole)).slice(0, 80)); throw new Error("screens.zoom: the hole for a view was not found"); } const s = getComputedStyle(h), r = { w: h.offsetWidth, h: h.offsetHeight, x: 0, y: 0, r: parseFloat(s.borderRadius) || 0, bg: s.backgroundColor }; for (let n = h; n && n !== o.el; n = n.offsetParent) { r.x += n.offsetLeft; r.y += n.offsetTop; } return r; };
  return { count: L.length, at(p, off = {}) {
    p = clamp(p, 0, L.length - 1); const i = Math.min(L.length - 2, Math.floor(p)), t = p - i, W = box.clientWidth, H = box.clientHeight, k = rect(L[i + 1]); if (!W || !H || !k.w || !k.h) return;
    const end = Math.max(k.w / W, k.h / H), s = end ** t, f = (1 - s) / (1 - end || 1), so = s / end;
    // The nearer view covers the piece it came from, cropped evenly when their shapes differ.
    const cx = (W - k.w / end) / 2, cy = (H - k.h / end) / 2, x = (k.x - cx * end) * f, y = (k.y - cy * end) * f, ox = x + cx * s - k.x * so, oy = y + cy * s - k.y * so;
    L.forEach((l, j) => {
      const on = j === i && t < 0.9995 || j === i + 1 && t > 0.0005; l.el.style.visibility = on ? "visible" : "hidden"; l.el.style.zIndex = j === i ? 2 : 1; l.el.style.pointerEvents = j === Math.round(p) ? "auto" : "none"; if (!on) return;
      if (j === i) { l.el.style.transform = "translate(" + (x + (off.x || 0)) + "px," + (y + (off.y || 0)) + "px) scale(" + s + ")"; l.el.style.clipPath = t ? "inset(" + cy * t + "px " + cx * t + "px round " + (radius + (k.r - radius) * t) / s + "px)" : "none"; l.veil.style.background = k.bg; l.veil.style.opacity = clamp((t - 0.3) / 0.45, 0, 1); l.el.style.opacity = 1 - clamp((t - 0.88) / 0.12, 0, 1); }
      else { l.el.style.transform = "translate(" + ox + "px," + oy + "px) scale(" + so + ")"; l.el.style.clipPath = "none"; l.el.style.opacity = 1; l.veil.style.opacity = 0; }
    });
  } };
}

/* ---- Timeline ---- */
let tl = null, used = false;
const TF = { x: (v) => "translateX(" + v + "px)", y: (v) => "translateY(" + v + "px)", scale: (v) => "scale(" + v + ")", scaleX: (v) => "scaleX(" + v + ")", scaleY: (v) => "scaleY(" + v + ")", rotate: (v) => "rotate(" + v + "deg)" };
function timeline(name, clips, opts = {}) {
  name = String(name); const src = {}, C = {}, els = {}, subs = new Set(), auto = opts.autoplay !== false; let t = 0, on = false, p = 0, loop = !!opts.loop;
  const T = { get duration() { return Math.max(0.1, ...Object.entries(C).map(([k, c]) => c.at + c.duration + c.stagger * Math.max(0, els[k].length - 1))); }, get time() { return t; }, get playing() { return on; } };
  for (const [k, c] of Object.entries(clips)) {
    if (["time", "playing", "duration", "play", "pause", "replay", "seek", "subscribe"].includes(k)) { const m = JSON.stringify(k) + " is a reserved name"; misuse(name + "." + k, m); throw new Error("screens.timeline: " + m); }
    const tr = c.transition || { type: "spring", bounce: 0.2 }, easing = tr.type === "easing";
    src[k] = { label: c.label || words(k), at: c.at || 0, duration: c.duration ?? (easing ? tr.duration : undefined) ?? 0.6, stagger: c.stagger || 0, from: c.from || {}, to: c.to || {}, transition: easing ? { type: "easing", duration: tr.duration ?? c.duration ?? 0.6, ease: tr.ease || [0.25, 0.1, 0.25, 1] } : copy(tr) };
    C[k] = { ...src[k], ...((boot.values || {})[name + "." + k] || {}) };
    els[k] = c.target ? (typeof c.target === "string" ? [...document.querySelectorAll(c.target)] : [c.target]) : [];
    if (c.target && !els[k].length) misuse(name + "." + k, "nothing matches " + JSON.stringify(String(c.target)));
  }
  const paint = (quiet) => {
    for (const [k, c] of Object.entries(C)) {
      const at = (i) => { const cur = {}, q = curve(c.transition, t - c.at - i * c.stagger, c.duration); for (const n of Object.keys(c.from)) cur[n] = c.from[n] + ((c.to[n] ?? c.from[n]) - c.from[n]) * q; return cur; }, first = at(0);
      T[k] = { current: first, progress: clamp((t - c.at) / c.duration, 0, 1) };
      els[k].forEach((el, i) => { const cur = i ? at(i) : first, tf = Object.keys(TF).filter((n) => n in cur).map((n) => TF[n](cur[n])).join(" "); if (tf) el.style.transform = tf; if ("opacity" in cur) el.style.opacity = clamp(cur.opacity, 0, 1); if ("blur" in cur) el.style.filter = cur.blur > 0.01 ? "blur(" + cur.blur + "px)" : "none"; });
    }
    for (const f of [...subs]) guard(f, T); if (!quiet && watched) send("time", { t: Math.min(t, T.duration), on });
  };
  // Springs settle a little after their clip, so the end is held for a moment.
  const END = 0.35;
  T.play = () => { if (still.matches) { t = 1e6; on = false; paint(); return; } if (t >= T.duration) t = 0; on = true; p = vt; paint(); };
  T.pause = () => { on = false; paint(); }; T.replay = () => { t = 0; T.play(); }; T.seek = (s) => { on = false; t = Math.max(0, +s || 0); paint(); };
  T.subscribe = (f) => { subs.add(f); paint(true); return () => subs.delete(f); };
  ticks.add((now) => { if (!on) return; t += (now - p) / 1000; p = now; if (t >= T.duration + END) { if (loop) t = 0; else { on = false; t = 1e6; } } paint(); });
  tl = { name, T, auto, paint, loop: (v) => { loop = v; }, has: (k) => has(C, k), clip: (k, c) => { C[k] = { ...src[k], ...(c || {}) }; paint(); } };
  t = 1e6; // at rest it shows its end, which is its picture on the board
  send("declare", { what: "timeline", name, loop, duration: T.duration, clips: Object.fromEntries(Object.entries(src).map(([k, c]) => [k, { label: c.label, at: c.at, duration: c.duration, transition: c.transition }])) });
  paint(); if (used && auto) T.replay(); return T;
}

/* ---- Input: recorded while a person uses the design, so it can be played again or shared with a copy beside it ---- */
let using = false, mirror = false, take = null, prev = -9e9, dot = null, rep = null, held = null;
const typing = (t) => t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const enter = () => { if (used) return; used = true; if (tl && tl.auto) tl.T.replay(); };
for (const ty of ["pointerdown", "pointermove", "pointerup", "pointercancel", "wheel", "click", "keydown"]) addEventListener(ty, (e) => {
  if (!e.isTrusted) return; if (boot.live) enter(); if (!using || (ty === "pointermove" && !e.buttons)) return; if (rep) stop();
  if (ty === "keydown" && (typing(e.target) || e.metaKey || e.ctrlKey || e.key === "Escape")) return;
  const n = realNow(); if (ty !== "pointermove" && (!take || n - prev > (ty === "wheel" ? 400 : 700) && ty !== "pointerup" && ty !== "click")) take = { t0: n, ev: [], at: motions.map((m) => m.target) }; if (!take) return; prev = n;
  const ev = { ty, t: n - take.t0, x: e.clientX, y: e.clientY, id: e.pointerId, b: e.button, bs: e.buttons, dx: e.deltaX, dy: e.deltaY, c: !!(e.ctrlKey || e.metaKey), key: e.key, pt: e.pointerType }; if (take.ev.length < 4000) take.ev.push(ev);
  if (mirror) send("input", { ev });
  if (ty !== "pointermove") send("take", { what: take.ev.some((q) => q.ty === "wheel") ? "scroll" : take.ev.filter((q) => q.ty === "pointermove").length > 3 ? "drag" : take.ev.some((q) => q.ty === "keydown") ? "key" : "tap", ms: Math.round(n - take.t0) });
}, { capture: true, passive: true });
const point = (x, y, down) => { if (!dot) { dot = document.createElement("div"); dot.setAttribute("aria-hidden", "true"); dot.style.cssText = "position:fixed;z-index:2147483647;left:0;top:0;width:44px;height:44px;margin:-22px;border-radius:50%;background:rgba(34,34,47,.32);border:2.5px solid #fff;box-shadow:0 0 0 1px rgba(34,34,47,.35);pointer-events:none;box-sizing:border-box"; document.documentElement.append(dot); } dot.style.display = down ? "block" : "none"; dot.style.transform = "translate(" + x + "px," + y + "px)"; };
function fire(q) {
  const at = document.elementFromPoint(q.x, q.y) || document.body, o = { bubbles: true, cancelable: true, composed: true, clientX: q.x, clientY: q.y, ctrlKey: q.c };
  if (q.ty === "wheel") at.dispatchEvent(new WheelEvent("wheel", { ...o, deltaX: q.dx, deltaY: q.dy }));
  else if (q.ty === "click") at.dispatchEvent(new MouseEvent("click", o));
  else if (q.ty === "keydown") (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { ...o, key: q.key }));
  else { if (q.ty === "pointerdown") held = at; const down = !/up|cancel/.test(q.ty); (held || at).dispatchEvent(new PointerEvent(q.ty, { ...o, pointerId: q.id, isPrimary: true, button: q.b, buttons: q.bs, pointerType: q.pt })); if (!down) held = null; point(q.x, q.y, down); }
}
const stop = () => { if (rep && held) { const q = rep.ev[Math.max(0, rep.i - 1)]; held.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerId: q.id, clientX: q.x, clientY: q.y })); held = null; } rep = null; if (dot) dot.style.display = "none"; };
const replay = () => { stop(); if (!take || !take.ev.length) return; take.at.forEach((v, i) => motions[i]?.set(v)); rep = { ev: take.ev, i: 0, t0: vt + 180 }; };
ticks.add((now) => { if (!rep) return; while (rep && rep.i < rep.ev.length && now - rep.t0 >= rep.ev[rep.i].t) fire(rep.ev[rep.i++]); if (rep && rep.i >= rep.ev.length) stop(); });

/* A small picture of the page for a version's button. Drawn from the page's own markup, so nothing leaves the frame but pixels. */
async function picture(w) {
  const W = innerWidth, H = innerHeight, d = document.documentElement.cloneNode(true); d.querySelectorAll("script,noscript").forEach((n) => n.remove());
  const live = document.querySelectorAll("canvas"); d.querySelectorAll("canvas").forEach((c, i) => { const m = document.createElement("img"); try { m.src = live[i].toDataURL(); } catch (_) {} m.style.cssText = c.style.cssText + ";width:" + live[i].clientWidth + "px;height:" + live[i].clientHeight + "px"; m.className = c.className; m.id = c.id; c.replaceWith(m); });
  d.querySelectorAll("style").forEach((s) => { s.textContent = s.textContent.replace(/:root/g, "html"); });
  d.style.cssText += ";display:block;width:" + W + "px;height:" + H + "px;overflow:hidden;background:" + getComputedStyle(document.documentElement).background;
  const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='" + W + "' height='" + H + "'><foreignObject width='100%' height='100%'>" + new XMLSerializer().serializeToString(d) + "</foreignObject></svg>";
  const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); await img.decode();
  const c = document.createElement("canvas"); c.width = w; c.height = Math.round(w * H / W); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); return c.toDataURL("image/webp", 0.8);
}

const assign = (values) => { for (const [path, v] of Object.entries(values || {})) { let done = false; for (const [name, p] of panels) if (path.startsWith(name + ".") && p.write(path.slice(name.length + 1), v, true)) { done = true; break; } if (!done && tl && path.startsWith(tl.name + ".") && tl.has(path.slice(tl.name.length + 1))) tl.clip(path.slice(tl.name.length + 1), v); } };
const onPanel = (path, f) => { for (const [name, p] of panels) if (path.startsWith(name + ".")) return guard(f, p, path.slice(name.length + 1)); };
addEventListener("message", (e) => {
  const d = e.data; if (e.source !== host || !d) return;
  if (d.kind === "interact") { using = d.on === true; return; }
  if (d.kind !== "kit" || !d.m) return; const m = d.m;
  switch (m.k) {
    case "enter": enter(); break;
    case "run": run = m.on === true; break;
    case "speed": if (m.v > 0 && m.v <= 1) speed = m.v; break;
    case "watch": watched = m.on === true; if (watched && tl) tl.paint(); break;
    case "set": assign(m.values); break;
    case "action": onPanel(String(m.path), (p, k) => p.act(k)); break;
    case "progress": onPanel(String(m.path), (p, k) => p.play(k)); break;
    case "state": setState(m.name); break;
    case "time": if (tl) { if (m.op === "seek") tl.T.seek(m.v); else if (m.op === "loop") tl.loop(m.v === true); else if (["play", "pause", "replay"].includes(m.op)) tl.T[m.op](); } break;
    case "replay": replay(); break;
    case "mirror": mirror = m.on === true; break;
    case "input": if (m.ev) fire(m.ev); break;
    case "picture": picture(clamp(+m.w || 112, 16, 400)).then((src) => send("picture", { id: m.id, src }), () => send("picture", { id: m.id, src: null })); break;
    case "report": send("report", { values: Object.assign({}, ...[...panels.values()].map((p) => p.vals())), state: state ?? null }); break;
  }
});
window.screens = Object.freeze({ dial, scenarios, motion, settle, gesture, tick, zoom, timeline, ease });
send("hello");
if (boot.live) addEventListener("load", () => realRaf(enter));
})();`;
