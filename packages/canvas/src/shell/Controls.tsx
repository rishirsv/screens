// One control for each type a design can declare. A control knows its row and its value, never a particular design.
import { flushSync } from "react-dom";
import { memo, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { Axis, ControlRow, ControlValue } from "@screens/core";
import { Icon } from "./icons.tsx";

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const places = (step: number) => (String(step).split(".")[1] ?? "").length;
export const show = (v: number, step = 0.01, unit = "") => v.toFixed(Math.min(3, places(step))) + unit;
export const snap = (v: number, r: { min?: number; max?: number; step?: number }) => { const s = r.step || 0.01, lo = r.min ?? 0; return +clamp(Math.round((v - lo) / s) * s + lo, r.min ?? -1e6, r.max ?? 1e6).toFixed(4); };

/** Follows one pointer from press to release. x and y are its share of the element's box, dx and dy the distance in px. */
export interface Drag { readonly x: number; readonly y: number; readonly dx: number; readonly dy: number; readonly shift: boolean; readonly clientX: number; readonly clientY: number }
export function follow(e: PointerEvent<Element>, el: Element, move: (d: Drag) => void, end?: () => void) {
  if (e.button) return;
  const x0 = e.clientX, y0 = e.clientY;
  el.setPointerCapture(e.pointerId);
  const go = (ev: { clientX: number; clientY: number; shiftKey: boolean }) => {
    const b = el.getBoundingClientRect();
    move({ x: clamp((ev.clientX - b.left) / b.width, 0, 1), y: clamp((ev.clientY - b.top) / b.height, 0, 1), dx: ev.clientX - x0, dy: ev.clientY - y0, shift: ev.shiftKey, clientX: ev.clientX, clientY: ev.clientY });
  };
  const on = (ev: Event) => go(ev as globalThis.PointerEvent);
  const up = () => { el.removeEventListener("pointermove", on); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up); end?.(); };
  el.addEventListener("pointermove", on); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  go(e);
}
/** The arrow a key moves by, handled here so it does not also move the design on the canvas. */
const arrow = (e: KeyboardEvent): readonly [number, number] | null => {
  const d = ({ ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] } as Record<string, readonly [number, number]>)[e.key];
  if (!d) return null;
  e.preventDefault(); e.stopPropagation(); return d;
};

type Num = { readonly label: string; readonly min?: number; readonly max?: number; readonly step?: number; readonly unit?: string };
export function NumberInput({ r, value, onChange, inputRef, passive }: { r: Num; value: number; onChange: (v: number) => void; inputRef?: React.RefObject<HTMLInputElement | null>; passive?: boolean }) {
  const [text, setText] = useState<string | null>(null), cancelled = useRef(false), own = useRef<HTMLInputElement>(null), box = inputRef ?? own, typing = text !== null;
  // The whole number is selected before the first key lands.
  useLayoutEffect(() => { if (typing) box.current?.select(); }, [typing]);
  const done = () => { const v = cancelled.current ? NaN : parseFloat(text ?? ""); cancelled.current = false; setText(null); if (Number.isFinite(v) && snap(v, r) !== value) onChange(snap(v, r)); };
  return <input ref={box} className="screens-num" inputMode="decimal" aria-label={r.label} tabIndex={passive ? -1 : undefined} style={passive ? { pointerEvents: "none" } : undefined}
    value={text ?? show(value, r.step, r.unit)} onFocus={() => flushSync(() => setText(String(+value.toFixed(4))))}
    onChange={(e) => setText(e.target.value)} onBlur={done}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") { cancelled.current = e.key === "Escape"; e.currentTarget.blur(); } }} />;
}

/** The whole row slides. A click on the number types one instead. */
export function SliderRow({ r, value, onChange, label, children }: { r: Num & { readonly min: number; readonly max: number }; value: number; onChange: (v: number) => void; label?: ReactNode; children?: ReactNode }) {
  const num = useRef<HTMLInputElement>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest("button, input")) return;
    const typing = e.clientX > num.current!.getBoundingClientRect().left;
    let moved = false;
    follow(e, e.currentTarget, (d) => { if (Math.abs(d.dx) > 3) moved = true; if (moved || !typing) onChange(snap(r.min + d.x * (r.max - r.min), r)); }, () => { if (typing && !moved) num.current?.focus(); });
  };
  return <div className="screens-control screens-slide" role="slider" tabIndex={0} aria-label={r.label} aria-valuemin={r.min} aria-valuemax={r.max} aria-valuenow={value} onPointerDown={down}
    onKeyDown={(e) => { if (e.target !== e.currentTarget) return; const d = arrow(e); if (d) onChange(snap(value + (d[0] + d[1]) * (r.step ?? 0.01) * (e.shiftKey ? 10 : 1), r)); else if (e.key === "Enter") { e.stopPropagation(); num.current?.focus(); } }}>
    <span className="screens-slide-fill" style={{ width: `${clamp((value - r.min) / (r.max - r.min), 0, 1) * 100}%` }} />
    {label ?? <Label r={r} />}{children}<NumberInput r={r} value={value} onChange={onChange} inputRef={num} passive />
  </div>;
}

export function Segments({ label, options, value, onChange }: { label: string; options: readonly { readonly value: string | number | boolean; readonly label: string }[]; value: unknown; onChange: (v: string | number | boolean) => void }) {
  return <div className="segmented screens-segments" role="group" aria-label={label}>
    {options.map((o) => <button key={String(o.value)} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.label}</button>)}
  </div>;
}

const Label = ({ r, changed, onReset }: { r: { readonly label: string }; changed?: boolean; onReset?: () => void }) =>
  <span className="screens-control-label" data-changed={changed ? "" : undefined} title={onReset ? "Double-click to reset" : undefined} onDoubleClick={onReset}>{r.label}</span>;

// ── Curves ──

type Curve = { readonly type: string; readonly duration?: number; readonly ease?: readonly number[]; readonly stiffness?: number; readonly damping?: number; readonly mass?: number; readonly visualDuration?: number; readonly bounce?: number };
const bezierY = (e: readonly number[], x: number) => {
  const [a, b, c, d] = e as [number, number, number, number], f = (p: number, q: number, t: number) => 3 * p * t * (1 - t) ** 2 + 3 * q * t * t * (1 - t) + t ** 3;
  if (x <= 0) return 0; if (x >= 1) return 1;
  let lo = 0, hi = 1, t = x;
  for (let i = 0; i < 20; i++) { if (f(a, c, t) < x) lo = t; else hi = t; t = (lo + hi) / 2; }
  return f(b, d, t);
};
/** Stiffness, damping and mass, also for a spring given by its duration and bounce. The toolkit in the page uses the same rule. */
const spring = (s: Curve): readonly [number, number, number] => {
  if (s.stiffness) return [s.stiffness, s.damping ?? 25, s.mass ?? 1];
  const w = (2 * Math.PI) / (Math.max(0.05, s.visualDuration ?? 0.4) * 1.2);
  return [w * w, 2 * clamp(1 - (s.bounce ?? 0), 0.05, 1) * w, 1];
};
/** How far a transition has gone after t seconds. lasts: the clip it runs in, which sets an easing's length. */
export function curveAt(c: Curve, t: number, lasts?: number): number {
  if (c.type === "easing") return bezierY(c.ease ?? [0.25, 0.1, 0.25, 1], t / (lasts ?? c.duration ?? 0.3));
  if (t <= 0) return 0;
  const [k, d, m] = spring(lasts !== undefined && !c.stiffness && !c.visualDuration ? { ...c, visualDuration: lasts * 0.6 } : c), w = Math.sqrt(k / m), z = d / (2 * Math.sqrt(k * m));
  if (z < 0.999) { const f = w * Math.sqrt(1 - z * z); return 1 - Math.exp(-z * w * t) * (Math.cos(f * t) + ((z * w) / f) * Math.sin(f * t)); }
  return 1 - Math.exp(-w * t) * (1 + w * t);
}
const X = (u: number) => 14 + u * 216, Y = (v: number) => 78 - v * 52;
const mode = (c: Curve) => (c.type === "easing" ? "easing" : c.stiffness ? "physics" : "time");
export function TransitionRow({ label, value, onChange, fixed }: { label: ReactNode; value: Curve; onChange: (v: ControlValue) => void; /** The clip sets how long an easing takes. */ fixed?: boolean }) {
  const kept = useRef<Record<string, Curve>>({}), svg = useRef<SVGSVGElement>(null), m = mode(value);
  const to = (next: string) => {
    if (next === m) return;
    kept.current[m] = value; const [k, d] = value.type === "spring" ? spring(value) : [200, 22];
    onChange((kept.current[next] ?? (next === "easing" ? { type: "easing", duration: value.visualDuration ?? 0.5, ease: [0.25, 0.1, 0.25, 1] }
      : next === "time" ? { type: "spring", visualDuration: Math.max(0.05, value.duration ?? 0.45), bounce: 0.2 } : { type: "spring", stiffness: Math.round(k), damping: +d.toFixed(1), mass: 1 })) as ControlValue);
  };
  const lasts = value.type === "easing" ? value.duration || 0.5 : clamp((value.visualDuration ?? 0.5) * 2, 0.6, 3);
  const path = Array.from({ length: 81 }, (_, i) => `${i ? "L" : "M"}${X(i / 80).toFixed(1)} ${Y(curveAt(value, (i / 80) * lasts)).toFixed(1)}`).join("");
  const fields: readonly (Num & { readonly key: keyof Curve; readonly min: number; readonly max: number; readonly or: number })[] = m === "easing" ? (fixed ? [] : [{ key: "duration", label: "Duration", min: 0.05, max: 2, step: 0.01, unit: " s", or: 0.3 }])
    : m === "time" ? [{ key: "visualDuration", label: "Duration", min: 0.05, max: 1.5, step: 0.01, unit: " s", or: 0.4 }, { key: "bounce", label: "Bounce", min: 0, max: 0.9, step: 0.01, or: 0.2 }]
    : [{ key: "stiffness", label: "Stiffness", min: 10, max: 1000, step: 5, or: 200 }, { key: "damping", label: "Damping", min: 1, max: 100, step: 0.5, or: 25 }, { key: "mass", label: "Mass", min: 0.1, max: 5, step: 0.1, or: 1 }];
  const ease = value.ease ?? [0.25, 0.1, 0.25, 1];
  const point = (i: number, x: number, y: number) => { const q = [...ease]; q[i] = +clamp(x, 0, 1).toFixed(2); q[i + 1] = +clamp(y, -0.6, 1.5).toFixed(2); onChange({ ...value, ease: q } as ControlValue); };
  return <div className="screens-control screens-control-tall">
    <div className="screens-control-head">{label}<Segments label="Curve type" options={[{ value: "easing", label: "Ease" }, { value: "time", label: "Spring" }, { value: "physics", label: "Physics" }]} value={m} onChange={(v) => to(String(v))} /></div>
    <svg ref={svg} className="screens-curve" viewBox="0 0 244 96" role="img" aria-label="Curve"><path className="faint" d="M0 78H244M0 26H244" strokeDasharray="3 4" /><path className="line" d={path} />
      {m === "easing" && [0, 2].map((i) => <g key={i}><path className="faint" d={`M${X(i / 2)} ${Y(i / 2)}L${X(ease[i]!)} ${Y(ease[i + 1]!)}`} />
        <circle r={6} cx={X(ease[i]!)} cy={Y(ease[i + 1]!)} tabIndex={0} role="slider" aria-label={i ? "End handle" : "Start handle"} aria-valuetext={`${ease[i]}, ${ease[i + 1]}`}
          onPointerDown={(e) => follow(e, e.currentTarget, (d) => { const b = svg.current!.getBoundingClientRect(); point(i, (((d.clientX - b.left) / b.width) * 244 - 14) / 216, (78 - ((d.clientY - b.top) / b.height) * 96) / 52); })}
          onKeyDown={(e) => { const d = arrow(e); if (d) point(i, ease[i]! + d[0] * 0.02, ease[i + 1]! + d[1] * 0.02); }} /></g>)}
    </svg>
    {fields.length > 0 && <div className="screens-control-group nested">{fields.map((f) => <SliderRow key={f.key} r={f} value={(value[f.key] as number | undefined) ?? f.or} onChange={(v) => onChange({ ...value, [f.key]: v } as ControlValue)} />)}</div>}
  </div>;
}

// ── Color ──

let probe: CanvasRenderingContext2D | null = null;
export const toHex = (c: string): string => {
  probe ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  probe.fillStyle = "#888888"; probe.fillStyle = c; probe.clearRect(0, 0, 1, 1); probe.fillRect(0, 0, 1, 1);
  return `#${[...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map((n) => n.toString(16).padStart(2, "0")).join("")}`;
};
interface Gradient { readonly kind: string; readonly head: string; readonly stops: readonly { readonly color: string; readonly at: number }[] }
/** Splits "linear-gradient(160deg, #a, #b 60%)" into its parts. Anything unusual stays in the text field. */
export function parseGradient(s: string): Gradient | null {
  const m = /^(linear|radial|conic)-gradient\((.*)\)$/i.exec(s.trim()); if (!m) return null;
  const parts = m[2]!.split(/,(?![^(]*\))/).map((x) => x.trim()), head = /^(-?[\d.]+deg|to |from |circle|ellipse|at )/.test(parts[0]!) ? parts.shift()! : "";
  return { kind: m[1]!.toLowerCase(), head, stops: parts.map((p, i) => { const q = /^(.*?)(?:\s+([\d.]+)%)?$/.exec(p)!; return { color: q[1]!, at: q[2] === undefined ? Math.round((i / Math.max(1, parts.length - 1)) * 100) : +q[2] }; }) };
}
const joinGradient = (g: Gradient) => `${g.kind}-gradient(${g.head ? `${g.head}, ` : ""}${g.stops.map((s) => `${s.color} ${Math.round(s.at)}%`).join(", ")})`;
const Swatch = ({ label, color, onPick }: { label: string; color: string; onPick: (c: string) => void }) =>
  <span className="screens-color" style={{ background: color }}><input type="color" value={toHex(color)} aria-label={label} onChange={(e) => onPick(e.target.value)} /></span>;
function ColorRow({ r, label, value, onChange }: { r: ControlRow; label: ReactNode; value: string; onChange: (v: string) => void }) {
  const g = parseGradient(value), last = g?.stops.at(-1), before = g?.stops.at(-2);
  return <div className="screens-control screens-control-tall">
    <div className="screens-control-head">{label}<TextInput label={`${r.label} value`} value={value} valid={(v) => CSS.supports("background", v)} onChange={onChange} />
      {g ? <span className="screens-color" style={{ background: value }} /> : <Swatch label={r.label} color={value} onPick={onChange} />}</div>
    {!g ? r.solid ? null : <button className="button small" onClick={() => onChange(`linear-gradient(135deg, ${value} 0%, #ffffff 100%)`)}>Make gradient</button> : <div className="screens-stops">
      {g.stops.map((s, i) => <Swatch key={i} label={`Color ${i + 1}`} color={s.color} onPick={(c) => onChange(joinGradient({ ...g, stops: g.stops.map((x, j) => (j === i ? { ...x, color: c } : x)) }))} />)}
      <button className="icon-button small" aria-label="Add color" title="Add color" onClick={() => onChange(joinGradient({ ...g, stops: [...g.stops.slice(0, -1), { color: toHex(last!.color), at: Math.round(((before?.at ?? 0) + last!.at) / 2) }, last!] }))}><Icon name="plus" /></button>
      {g.stops.length > 2 && <button className="icon-button small" aria-label="Remove a color" title="Remove a color" onClick={() => onChange(joinGradient({ ...g, stops: [...g.stops.slice(0, -2), last!] }))}><Icon name="minus" /></button>}
      {g.kind === "linear" && <Knob label="Direction" value={parseFloat(g.head) || 0} onChange={(v) => onChange(joinGradient({ ...g, head: `${v}deg` }))} />}
      <button className="button small" onClick={() => onChange(toHex(g.stops[0]!.color))}>Solid</button>
    </div>}
  </div>;
}

function Knob({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return <div className="screens-knob" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={359} aria-valuenow={value}
    onPointerDown={(e) => { const el = e.currentTarget; follow(e, el, (d) => {
      if (Math.hypot(d.dx, d.dy) <= 2) return;
      const b = el.getBoundingClientRect(), by = d.shift ? 15 : 1, a = (Math.atan2(d.clientX - b.left - b.width / 2, b.top + b.height / 2 - d.clientY) * 180) / Math.PI;
      onChange((Math.round(a / by) * by + 360) % 360);
    }); }}
    onKeyDown={(e) => { const d = arrow(e); if (d) onChange((value + (d[0] + d[1]) * (e.shiftKey ? 15 : 1) + 360) % 360); }}><i style={{ transform: `rotate(${value}deg)` }} /></div>;
}

/** live: changes as the person types. Otherwise on Enter or when focus leaves, if valid. */
function TextInput({ label, value, placeholder, live, valid, onChange }: { label: string; value: string; placeholder?: string; live?: boolean; valid?: (v: string) => boolean; onChange: (v: string) => void }) {
  const [text, setText] = useState<string | null>(null), cancelled = useRef(false);
  return <input className="screens-input screens-control-text" aria-label={label} placeholder={placeholder} value={text ?? value} maxLength={2000}
    onChange={(e) => { setText(e.target.value); if (live) onChange(e.target.value); }}
    onBlur={() => { if (text !== null && !live && !cancelled.current && text !== value && (!valid || valid(text))) onChange(text); cancelled.current = false; setText(null); }}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" || e.key === "Escape") { cancelled.current = e.key === "Escape"; e.currentTarget.blur(); } }} />;
}

/** A path of cubic curves: "M x y C …". Anchors are squares and carry their handles. */
function PathRow({ r, label, value, onChange }: { r: ControlRow; label: ReactNode; value: string; onChange: (v: string) => void }) {
  const svg = useRef<SVGSVGElement>(null), w = r.width ?? 270, h = r.height ?? 134, a = (value.match(/-?[\d.]+/g) ?? []).map(Number);
  const write = (p: readonly number[]) => onChange(`M ${p[0]} ${p[1]} C ${p.slice(2).join(" ")}`);
  const at = (x: number, y: number) => { const b = svg.current!.getBoundingClientRect(); return [Math.round(((x - b.left) / b.width) * w), Math.round(((y - b.top) / b.height) * h)] as const; };
  const insert = (x: number, y: number) => {
    let k = 0, best = Infinity;
    for (let i = 0; i + 7 < a.length; i += 6) for (let t = 0; t <= 1; t += 0.05) { const u = 1 - t, q = (j: number) => u ** 3 * a[i + j]! + 3 * u * u * t * a[i + 2 + j]! + 3 * u * t * t * a[i + 4 + j]! + t ** 3 * a[i + 6 + j]!, d = Math.hypot(q(0) - x, q(1) - y); if (d < best) { best = d; k = i; } }
    write([...a.slice(0, k + 4), x - 18, y, x, y, x + 18, y, ...a.slice(k + 4)]);
  };
  const latest = useRef(a); latest.current = a;
  const moveTo = (i: number, x: number, y: number) => {
    const p = [...latest.current], nx = clamp(x, 0, w), ny = clamp(y, 0, h), dx = nx - p[i]!, dy = ny - p[i + 1]!; p[i] = nx; p[i + 1] = ny;
    if (i % 6 === 0) for (const j of [i - 2, i + 2]) if (j > 0 && j < p.length) { p[j]! += dx; p[j + 1]! += dy; }
    write(p);
  };
  const remove = (i: number) => { if (a.length > 8) write(a.filter((_, j) => { const from = i === 0 ? 0 : i === a.length - 2 ? i - 4 : i - 2; return j < from || j >= from + 6; })); };
  return <div className="screens-control screens-control-tall"><div className="screens-control-head">{label}</div>
    <svg ref={svg} className="screens-curve" viewBox={`0 0 ${w} ${h}`} role="group" aria-label={r.label}>
      {a.map((_, i) => { if (i % 2 || i % 6 === 0) return null; const m = i % 6 === 2 ? i - 2 : i + 2; return <path key={i} className="faint" d={`M${a[m]} ${a[m + 1]}L${a[i]} ${a[i + 1]}`} />; })}
      <path className="line" d={value} style={{ cursor: "copy" }} onDoubleClick={(e) => insert(...at(e.clientX, e.clientY))} />
      {a.map((x, i) => { if (i % 2) return null; const y = a[i + 1]!, props = { tabIndex: 0, role: "button", "aria-label": i % 6 === 0 ? `Point ${i / 6 + 1}` : "Handle",
        onPointerDown: (e: PointerEvent<SVGElement>) => { e.preventDefault(); let on = false; follow(e, e.currentTarget, (d) => { if (!on && Math.hypot(d.dx, d.dy) < 2) return; on = true; moveTo(i, ...at(d.clientX, d.clientY)); }); },
        onKeyDown: (e: KeyboardEvent) => { const d = arrow(e); if (d) moveTo(i, x + d[0] * (e.shiftKey ? 10 : 1), y - d[1] * (e.shiftKey ? 10 : 1)); } };
        return i % 6 === 0 ? <rect key={i} {...props} x={x - 5.5} y={y - 5.5} width={11} height={11} onDoubleClick={() => remove(i)} /> : <circle key={i} {...props} cx={x} cy={y} r={4.5} />; })}
    </svg>
    <span className="screens-muted">Double-click the line to add a point, or a point to remove it.</span>
  </div>;
}

/** An uploaded picture is stored with the design's values, so it is made small enough to keep. */
async function shrink(file: File): Promise<string | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image(); img.src = url; await img.decode();
    for (const [side, quality] of [[1600, 0.85], [1200, 0.8], [800, 0.75], [480, 0.7]] as const) {
      const k = Math.min(1, side / Math.max(img.naturalWidth || side, img.naturalHeight || side)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round((img.naturalWidth || side) * k)); c.height = Math.max(1, Math.round((img.naturalHeight || side) * k));
      c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL("image/webp", quality); if (out.length <= UPLOAD_MAX) return out;
    }
    return null;
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}
const UPLOAD_MAX = 300_000;

function RangeRow({ r, label, value, onChange }: { r: ControlRow; label: ReactNode; value: readonly [number, number]; onChange: (v: ControlValue) => void }) {
  const min = r.min!, max = r.max!, span = max - min, pct = (v: number) => ((v - min) / span) * 100, [a, b] = value;
  const set = (i: 0 | 1, v: number) => onChange(i ? [a, Math.max(a, snap(v, r))] : [Math.min(b, snap(v, r)), b]);
  return <div className="screens-control screens-slide" onPointerDown={(e) => {
    const el = e.currentTarget, box = el.getBoundingClientRect(), v = min + ((e.clientX - box.left) / box.width) * span, near = span * 0.07;
    // Near or beyond an end moves that end. Between them, the whole range moves.
    const which = v < a || Math.abs(v - a) < near ? 0 : v > b || Math.abs(v - b) < near ? 1 : 2;
    follow(e, el, (d) => { if (which !== 2) { const to = snap(min + d.x * span, r); onChange(which ? [a, Math.max(to, a)] : [Math.min(to, b), b]); return; } const k = clamp((d.dx / box.width) * span, min - a, max - b); onChange([snap(a + k, r), snap(b + k, r)]); });
  }}>
    <span className="screens-slide-fill" style={{ left: `${pct(a)}%`, width: `${pct(b) - pct(a)}%` }} />{label}
    {([0, 1] as const).map((i) => <span key={i} className="screens-range-end" role="slider" tabIndex={0} aria-label={`${r.label} ${i ? "high" : "low"}`} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value[i]}
      onKeyDown={(e) => { const d = arrow(e); if (d) set(i, value[i] + (d[0] + d[1]) * (r.step ?? 1) * (e.shiftKey ? 10 : 1)); }}>{i ? "to " : ""}{show(value[i], r.step, i ? r.unit : "")}</span>)}
  </div>;
}
function PadRow({ r, label, value, onChange, onReset }: { r: ControlRow; label: ReactNode; value: { readonly x: number; readonly y: number }; onChange: (v: ControlValue) => void; onReset: () => void }) {
  const x = r.x!, y = r.y!, at = (v: number, a: Axis) => ((v - a.min) / (a.max - a.min)) * 100;
  return <div className="screens-control screens-control-tall"><div className="screens-control-head">{label}<span className="screens-muted">{r.labels?.[0] ?? "X"} {value.x}, {r.labels?.[1] ?? "Y"} {value.y}</span></div>
    <div className="screens-pad" tabIndex={0} role="group" aria-label={r.label} onDoubleClick={onReset}
      onPointerDown={(e) => follow(e, e.currentTarget, (d) => onChange({ x: snap(x.min + d.x * (x.max - x.min), x), y: snap(y.max - d.y * (y.max - y.min), y) }))}
      onKeyDown={(e) => { const d = arrow(e), k = e.shiftKey ? 10 : 1; if (d) onChange({ x: snap(value.x + d[0] * x.step * k, x), y: snap(value.y + d[1] * y.step * k, y) }); }}>
      <i style={{ left: `${at(value.x, x)}%`, top: `${100 - at(value.y, y)}%` }} /></div></div>;
}
function VectorRow({ r, label, value, onChange }: { r: ControlRow; label: ReactNode; value: readonly number[]; onChange: (v: ControlValue) => void }) {
  const [linked, setLinked] = useState(r.linked ?? false), of = (i: number) => ({ min: r.mins?.[i], max: r.maxs?.[i], step: r.step ?? 0.01 });
  const set = (i: number, v: number) => { const o = value[i]!; onChange(value.map((x, j) => (j === i ? v : linked ? snap(o ? (x * v) / o : x + v - o, of(j)) : x))); };
  return <div className="screens-control">{label}
    {r.linked !== undefined && <button className="icon-button small" aria-label="Link values" title="Link values" aria-pressed={linked} onClick={() => setLinked(!linked)}><Icon name="link" /></button>}
    {value.map((v, i) => <NumberInput key={i} r={{ label: `${r.label} ${(r.labels ?? ["X", "Y", "Z", "W"])[i] ?? i + 1}`, ...of(i), unit: r.unit }} value={v} onChange={(n) => set(i, n)} />)}
  </div>;
}

const ANCHORS = ["top left", "top", "top right", "left", "center", "right", "bottom left", "bottom", "bottom right"];
const Choice = ({ r, value, onChange }: { r: ControlRow; value: ControlValue; onChange: (v: ControlValue) => void }) =>
  <select className="screens-input screens-control-select" aria-label={r.label} value={r.options!.findIndex((o) => o.value === value)} onKeyDown={(e) => e.stopPropagation()} onChange={(e) => onChange(r.options![+e.target.value]!.value)}>
    {!r.options!.some((o) => o.value === value) && <option value={-1}>Uploaded</option>}{r.options!.map((o, i) => <option key={i} value={i}>{o.label}</option>)}</select>;

export interface ControlProps {
  readonly r: ControlRow; readonly value: ControlValue | undefined; readonly changed: boolean; readonly playing: boolean;
  readonly onChange: (path: string, v: ControlValue) => void; readonly onAction: (path: string) => void; readonly onPlay: (path: string) => void;
  readonly onMeter: (path: string, cb: (v: number) => void) => () => void;
}
export const Control = memo(function Control({ r, value, changed, playing, onChange, onAction, onPlay, onMeter }: ControlProps) {
  const set = (v: ControlValue) => onChange(r.path, v), reset = () => { if (r.def !== undefined) set(r.def); };
  const label = <Label r={r} changed={changed} onReset={r.def === undefined ? undefined : reset} />;
  const num = r as ControlRow & { min: number; max: number };
  switch (r.type) {
    case "slider": return <SliderRow r={num} value={value as number} onChange={set} label={label} />;
    case "progress": return <SliderRow r={num} value={value as number} onChange={set} label={label}><button className="icon-button small" aria-label={`${playing ? "Pause" : "Play"} ${r.label}`} onClick={() => onPlay(r.path)}><Icon name={playing ? "pause" : "play"} /></button></SliderRow>;
    case "toggle": return <div className="screens-control">{label}<button className="screens-switch" role="switch" aria-label={r.label} aria-checked={value === true} onClick={() => set(value !== true)} /></div>;
    case "text": return <div className="screens-control">{label}<TextInput live label={r.label} placeholder={r.placeholder} value={String(value)} onChange={set} /></div>;
    case "select": return <div className="screens-control">{label}{r.options!.length < 5 && r.options!.map((o) => o.label).join("").length < (r.label.length > 12 ? 13 : 19)
      ? <Segments label={r.label} options={r.options!} value={value} onChange={set} /> : <Choice r={r} value={value!} onChange={set} />}</div>;
    case "color": return <ColorRow r={r} label={label} value={String(value)} onChange={set} />;
    case "spring": case "easing": return <TransitionRow label={label} value={value as unknown as Curve} onChange={set} />;
    case "path": return <PathRow r={r} label={label} value={String(value)} onChange={set} />;
    case "angle": return <div className="screens-control">{label}<NumberInput r={{ ...r, unit: "°" }} value={value as number} onChange={set} /><Knob label={`${r.label} dial`} value={value as number} onChange={set} /></div>;
    case "stepper": { const v = value as number, by = r.step ?? 1; return <div className="screens-control">{label}
      <button className="icon-button small" aria-label={`Fewer ${r.label}`} disabled={v <= num.min} onClick={() => set(snap(v - by, num))}><Icon name="minus" /></button><b className="screens-count">{v}</b>
      <button className="icon-button small" aria-label={`More ${r.label}`} disabled={v >= num.max} onClick={() => set(snap(v + by, num))}><Icon name="plus" /></button></div>; }
    case "seed": return <div className="screens-control">{label}<NumberInput r={{ ...r, step: 1 }} value={value as number} onChange={set} />
      <button className="icon-button small" aria-label={`Roll ${r.label}`} title="Roll" onClick={() => set(Math.floor(num.min + Math.random() * (num.max - num.min + 1)))}><Icon name="dice" /></button></div>;
    case "anchor": return <div className="screens-control">{label}<div className="screens-anchor" role="group" aria-label={r.label}>{ANCHORS.map((a) => <button key={a} aria-label={a} title={a} aria-pressed={a === value} onClick={() => set(a)} />)}</div></div>;
    case "range": return <RangeRow r={r} label={label} value={value as unknown as readonly [number, number]} onChange={set} />;
    case "pad": return <PadRow r={r} label={label} value={value as unknown as { x: number; y: number }} onChange={set} onReset={reset} />;
    case "vector": return <VectorRow r={r} label={label} value={value as readonly number[]} onChange={set} />;
    case "image": return <ImageRow r={r} label={label} value={String(value)} onChange={set} />;
    case "monitor": return <Meter r={r} label={label} onMeter={onMeter} />;
    case "action": return <div className="screens-control screens-control-action"><button onClick={() => onAction(r.path)}>{r.label}</button></div>;
    case "folder": return null;
  }
});

function ImageRow({ r, label, value, onChange }: { r: ControlRow; label: ReactNode; value: string; onChange: (v: string) => void }) {
  const file = useRef<HTMLInputElement>(null), [failed, setFailed] = useState(false);
  const image: CSSProperties = /^data:image\//i.test(value) ? { backgroundImage: `url("${value.replace(/"/g, "%22")}")` } : {};
  return <div className="screens-control">{label}{image.backgroundImage && <span className="screens-color wide" style={image} />}{!!r.options?.length && <Choice r={r} value={value} onChange={(v) => onChange(String(v))} />}
    <button className="button small" onClick={() => file.current?.click()}>{failed ? "Couldn’t read it" : "Upload"}</button>
    <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void shrink(f).then((v) => { setFailed(v === null); if (v) onChange(v); }); }} /></div>;
}
function Meter({ r, label, onMeter }: { r: ControlRow; label: ReactNode; onMeter: ControlProps["onMeter"] }) {
  const line = useRef<SVGPathElement>(null), text = useRef<HTMLSpanElement>(null);
  useEffect(() => { const seen: number[] = []; return onMeter(r.path, (v) => {
    seen.push(v); if (seen.length > 60) seen.shift();
    const lo = r.min ?? Math.min(...seen), hi = r.max ?? Math.max(...seen);
    line.current?.setAttribute("d", seen.map((q, i) => `${i ? "L" : "M"}${i * 2} ${(30 - ((q - lo) / (hi - lo || 1)) * 28).toFixed(1)}`).join(""));
    if (text.current) text.current.textContent = v.toFixed(r.decimals ?? 2) + (r.unit ?? "");
  }); }, [r, onMeter]);
  return <div className="screens-control screens-control-tall"><div className="screens-control-head">{label}<span ref={text} className="screens-muted" /></div>
    <svg className="screens-curve meter" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><path ref={line} className="line" vectorEffect="non-scaling-stroke" /></svg></div>;
}

/** A value Shuffle may pick, or undefined for a control it leaves alone. */
export function randomFor(r: ControlRow): ControlValue | undefined {
  const among = (a: Axis | { min?: number; max?: number; step?: number }) => snap(a.min! + Math.random() * (a.max! - a.min!), a);
  switch (r.type) {
    case "slider": case "stepper": case "angle": return among(r);
    case "toggle": return Math.random() < 0.5;
    case "select": return r.options![Math.floor(Math.random() * r.options!.length)]?.value;
    case "seed": return Math.floor(r.min! + Math.random() * (r.max! - r.min!));
    case "range": return [among(r), among(r)].sort((a, b) => a - b);
    case "pad": return { x: among(r.x!), y: among(r.y!) };
    case "color": {
      const h = Math.random() * 360, c = (o: number, l: number) => toHex(`hsl(${(h + o) % 360} 75% ${l}%)`);
      return parseGradient(String(r.def)) ? `linear-gradient(${Math.round(Math.random() * 360)}deg, ${c(0, 55)} 0%, ${c(40, 70)} 60%, ${c(80, 88)} 100%)` : c(0, r.solid ? 18 : 62);
    }
    case "anchor": return ANCHORS[Math.floor(Math.random() * ANCHORS.length)];
    default: return undefined;
  }
}
