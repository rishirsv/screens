// What a design declares for a person to try: controls, states and one timeline, and the values saved for them. Pure.
// Declarations come from the design's page, which is not trusted: declare() keeps only known shapes, bounded in size.

export type ControlValue = string | number | boolean | readonly ControlValue[] | { readonly [key: string]: ControlValue };
export type ControlValues = Readonly<Record<string, ControlValue>>;
/** Values by control path ("Card.shadow.blur"), and the state the object opens in. A timeline clip ("Intro.rows") holds only
 *  its changed at, duration or transition. */
export interface SavedControls { readonly values: ControlValues; readonly state?: string }

export type ControlType = "slider" | "toggle" | "text" | "color" | "select" | "stepper" | "angle" | "range" | "pad" | "vector" | "anchor" | "seed" | "path"
  | "progress" | "image" | "spring" | "easing" | "monitor" | "action" | "folder";
export interface ControlOption { readonly value: string | number | boolean; readonly label: string }
export interface Axis { readonly min: number; readonly max: number; readonly step: number }
export interface ControlRow {
  /** The full path, panel name included. */
  readonly path: string;
  readonly label: string;
  /** The folder's path, or the panel's name. */
  readonly folder: string;
  readonly type: ControlType;
  /** Absent for an action, a monitor and a folder. */
  readonly def?: ControlValue;
  readonly min?: number; readonly max?: number; readonly step?: number;
  readonly unit?: string; readonly placeholder?: string; readonly decimals?: number;
  readonly options?: readonly ControlOption[];
  readonly x?: Axis; readonly y?: Axis; readonly labels?: readonly string[];
  /** A vector's limits, one per number. */
  readonly mins?: readonly number[]; readonly maxs?: readonly number[];
  readonly linked?: boolean;
  readonly width?: number; readonly height?: number;
  readonly solid?: boolean;
  readonly collapsed?: boolean;
}
export interface Clip { readonly label: string; readonly at: number; readonly duration: number; readonly transition: ControlValue }
export interface Timeline { readonly name: string; readonly clips: Readonly<Record<string, Clip>>; readonly loop: boolean;
  /** Seconds, staggers included, as the source sets it. */
  readonly duration: number }
export interface Declared {
  readonly panels: readonly { readonly name: string; readonly rows: readonly ControlRow[] }[];
  readonly states: readonly string[];
  readonly timeline: Timeline | null;
}
export const NOTHING_DECLARED: Declared = { panels: [], states: [], timeline: null };
export const declaresAnything = (d: Declared): boolean => d.panels.length > 0 || d.states.length > 0 || d.timeline !== null;

export const CONTROLS_MAX = 200, PANELS_MAX = 20, CONTROL_NAME_MAX = 120, STATE_NAME_MAX = 80;
/** Characters of the saved values as JSON. An uploaded image is the only large value. */
export const SAVED_CONTROLS_MAX = 400_000;

const TYPES: ReadonlySet<string> = new Set<ControlType>(["slider", "toggle", "text", "color", "select", "stepper", "angle", "range", "pad", "vector", "anchor", "seed", "path", "progress", "image", "spring", "easing", "monitor", "action", "folder"]);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.length > 0 && v.length <= max ? v : null);
const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/** A JSON value a control can hold: bounded depth and width, finite numbers, no prototype keys. */
export function isControlValue(v: unknown, depth = 0): v is ControlValue {
  if (typeof v === "string" || typeof v === "boolean" || isNum(v)) return true;
  if (depth > 3) return false;
  if (Array.isArray(v)) return v.length <= 32 && v.every((x) => isControlValue(x, depth + 1));
  return isObj(v) && Object.keys(v).length <= 32 && Object.entries(v).every(([k, x]) => k !== "__proto__" && k.length <= CONTROL_NAME_MAX && isControlValue(x, depth + 1));
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => has(b, k) && sameValue(a[k], b[k]));
}

/** Null when what is saved keeps the rules every document follows. Whether a path exists is the design's to say. */
export function savedControlsError(s: unknown): string | null {
  if (!isObj(s) || !isObj(s.values)) return "saved controls need values";
  if (Object.keys(s).some((k) => k !== "values" && k !== "state")) return "saved controls hold only values and state";
  if (s.state !== undefined && !text(s.state, STATE_NAME_MAX)) return `a state name needs 1 to ${STATE_NAME_MAX} characters`;
  const entries = Object.entries(s.values);
  if (entries.length > CONTROLS_MAX) return `at most ${CONTROLS_MAX} control values`;
  for (const [k, v] of entries) {
    if (!k || k === "__proto__" || k.length > CONTROL_NAME_MAX * 2) return `a control path needs 1 to ${CONTROL_NAME_MAX * 2} characters`;
    if (!isControlValue(v)) return `${k} does not hold a control value`;
  }
  return JSON.stringify(s.values).length > SAVED_CONTROLS_MAX ? `control values take at most ${SAVED_CONTROLS_MAX / 1000} KB` : null;
}

/** What a person was looking at when they commented: the values they had changed, and the version of the content. */
export interface TriedView extends SavedControls { readonly contentVersion: string }
export const VIEW_MAX = 20_000;
export function viewError(v: unknown): string | null {
  if (!isObj(v) || typeof v.contentVersion !== "string" || !/^[0-9a-f]{24}$/.test(v.contentVersion)) return "a comment's view names a contentVersion";
  const { contentVersion: _, ...rest } = v;
  return savedControlsError(rest) ?? (JSON.stringify(rest).length > VIEW_MAX ? "a comment's view is too large" : null);
}

/** Changes with the saved values, so an address or a cache that holds a picture of them can tell. "" when nothing is saved. */
export function savedKey(s: SavedControls | undefined): string {
  if (!s) return "";
  const t = JSON.stringify([Object.entries(s.values).sort(([a], [b]) => (a < b ? -1 : 1)), s.state ?? null]);
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}

/** Applies a set of changes to what is saved. null removes one. Undefined when nothing is left to save. */
export function mergeSaved(cur: SavedControls | undefined, values: Readonly<Record<string, ControlValue | null>>, state?: string | null): SavedControls | undefined {
  const next: Record<string, ControlValue> = { ...cur?.values };
  for (const [k, v] of Object.entries(values)) { if (v === null) delete next[k]; else next[k] = v; }
  const s = state === undefined ? cur?.state : state ?? undefined;
  return Object.keys(next).length || s !== undefined ? { values: next, ...(s === undefined ? {} : { state: s }) } : undefined;
}

// ── Reading declarations ──

/** Adds one declaration a page posted. A second one of the same name replaces the first. Anything malformed changes nothing. */
export function declare(d: Declared, raw: unknown): Declared {
  if (!isObj(raw)) return d;
  if (raw.what === "states") {
    const names = Array.isArray(raw.names) ? raw.names.slice(0, 40).map((n) => text(n, STATE_NAME_MAX)).filter((n) => n !== null) : [];
    return names.length ? { ...d, states: [...new Set(names)] } : d;
  }
  const name = text(raw.name, CONTROL_NAME_MAX);
  if (!name) return d;
  if (raw.what === "dial") {
    if (!Array.isArray(raw.rows) || (d.panels.length >= PANELS_MAX && !d.panels.some((p) => p.name === name))) return d;
    const others = d.panels.reduce((n, p) => n + (p.name === name ? 0 : p.rows.length), 0);
    const rows = raw.rows.slice(0, Math.max(0, CONTROLS_MAX - others)).flatMap((r) => rowOf(name, r) ?? []);
    const at = d.panels.findIndex((p) => p.name === name), panel = { name, rows };
    return { ...d, panels: at < 0 ? [...d.panels, panel] : d.panels.map((p, i) => (i === at ? panel : p)) };
  }
  if (raw.what === "timeline" && isObj(raw.clips)) {
    const clips: Record<string, Clip> = {};
    for (const [k, c] of Object.entries(raw.clips).slice(0, 60)) {
      if (k === "__proto__" || !text(k, CONTROL_NAME_MAX) || !isObj(c) || !isNum(c.at) || !isNum(c.duration) || !isTransition(c.transition)) continue;
      clips[k] = { label: text(c.label, CONTROL_NAME_MAX) ?? k, at: c.at, duration: c.duration, transition: c.transition as ControlValue };
    }
    return { ...d, timeline: { name, clips, loop: raw.loop === true, duration: isNum(raw.duration) ? raw.duration : timelineEnd({ clips }) } };
  }
  return d;
}

const axisOf = (v: unknown): Axis | null => (isObj(v) && isNum(v.min) && isNum(v.max) && isNum(v.step) && v.max > v.min && v.step > 0 ? { min: v.min, max: v.max, step: v.step } : null);

function rowOf(panel: string, raw: unknown): ControlRow | null {
  if (!isObj(raw) || typeof raw.type !== "string" || !TYPES.has(raw.type)) return null;
  const path = text(raw.path, CONTROL_NAME_MAX), type = raw.type as ControlType;
  if (!path) return null;
  const folder = text(raw.folder, CONTROL_NAME_MAX), out: { -readonly [K in keyof ControlRow]: ControlRow[K] } = {
    path: `${panel}.${path}`, label: text(raw.label, CONTROL_NAME_MAX) ?? path, folder: folder ? `${panel}.${folder}` : panel, type };
  for (const k of ["min", "max", "step", "decimals", "width", "height"] as const) if (isNum(raw[k])) out[k] = raw[k];
  for (const k of ["unit", "placeholder"] as const) { const t = text(raw[k], 80); if (t) out[k] = t; }
  for (const k of ["linked", "solid", "collapsed"] as const) if (typeof raw[k] === "boolean") out[k] = raw[k];
  if (Array.isArray(raw.labels)) out.labels = raw.labels.slice(0, 4).map((l) => String(l).slice(0, 40));
  for (const k of ["mins", "maxs"] as const) if (Array.isArray(raw[k]) && raw[k].length <= 4 && raw[k].every(isNum)) out[k] = raw[k];
  if (Array.isArray(raw.options)) out.options = raw.options.slice(0, 100).flatMap((o) =>
    isObj(o) && (typeof o.value === "string" || typeof o.value === "boolean" || isNum(o.value)) ? [{ value: o.value, label: String(o.label ?? o.value).slice(0, 80) }] : []);
  if (type === "pad") { const x = axisOf(raw.x), y = axisOf(raw.y); if (!x || !y) return null; out.x = x; out.y = y; }
  if (/^(slider|stepper|angle|range|seed|progress)$/.test(type) && !(out.min! < out.max!)) return null;
  if (!/^(action|monitor|folder)$/.test(type)) {
    if (!isControlValue(raw.def)) return null;
    out.def = raw.def;
    if (valueError(out, raw.def, true)) return null;
  }
  return out;
}

// ── Values ──

/** The rules for a value. The toolkit runs this function's own source inside the page, so a page and the canvas always take the
 *  same values. It must stay self-contained: use nothing from outside it. */
export function controlRules() {
  const ANCHORS: readonly unknown[] = ["top left", "top", "top right", "left", "center", "right", "bottom left", "bottom", "bottom right"];
  const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
  const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  const TRANSITION_KEYS = new Set(["type", "stiffness", "damping", "mass", "visualDuration", "bounce", "duration", "ease"]);
  function isTransition(v: unknown): boolean {
    if (!isObj(v) || Object.entries(v).some(([k, x]) => !TRANSITION_KEYS.has(k) || (k !== "type" && k !== "ease" && !(isNum(x) && x >= 0 && x <= 10_000)))) return false;
    if (v.type === "spring") return v.ease === undefined && v.stiffness !== 0 && v.mass !== 0;
    return v.type === "easing" && Array.isArray(v.ease) && v.ease.length === 4 && v.ease.every(isNum) && inside(v.ease[0], 0, 1) && inside(v.ease[2], 0, 1);
  }
  const inside = (v: unknown, lo: number | undefined, hi: number | undefined): boolean => isNum(v) && v >= (lo ?? -Infinity) && v <= (hi ?? Infinity);
  const span = (r: { readonly min?: number; readonly max?: number }): string => `${r.min ?? "any"} to ${r.max ?? "any"}`;
  const TRANSITION_HINT = 'a transition, such as {"type":"spring","visualDuration":0.4,"bounce":0.2} or {"type":"easing","duration":0.3,"ease":[0.25,0.1,0.25,1]}';

  /** What a control takes, when v is not that; null when it is. loose: a design's own default, which may sit outside its range. */
  function valueError(r: ControlRow, v: ControlValue, loose = false): string | null {
    const num = (w: string) => (loose ? isNum(v) : inside(v, r.min, r.max)) ? null : `${w} from ${span(r)}`;
    switch (r.type) {
      case "slider": case "progress": return num("a number");
      case "angle": return num("degrees");
      case "stepper": case "seed": return isNum(v) && !Number.isInteger(v) && Number.isInteger(r.step ?? 1) ? `a whole number from ${span(r)}` : num("a whole number");
      case "toggle": return typeof v === "boolean" ? null : "true or false";
      case "text": case "path": return typeof v === "string" && v.length <= 20_000 ? null : "text";
      case "color": return typeof v === "string" && v.length > 0 && v.length <= 1000 && !/url\(|image-set\(|[;{}]/i.test(v) ? null : "a CSS color or gradient";
      case "select": return !r.options?.length || r.options.some((o) => o.value === v) ? null : `one of ${r.options.map((o) => JSON.stringify(o.value)).join(", ").slice(0, 200)}`;
      case "anchor": return ANCHORS.includes(v) ? null : `one of ${ANCHORS.join(", ")}`;
      case "range": return Array.isArray(v) && v.length === 2 && v.every((x) => (loose ? isNum(x) : inside(x, r.min, r.max))) && (v[0] as number) <= (v[1] as number) ? null : `[low, high] from ${span(r)}`;
      case "pad": return isObj(v) && Object.keys(v).length === 2 && (loose ? isNum(v.x) && isNum(v.y) : inside(v.x, r.x!.min, r.x!.max) && inside(v.y, r.y!.min, r.y!.max)) ? null : `{x, y} with x from ${span(r.x ?? {})} and y from ${span(r.y ?? {})}`;
      case "vector": {
        const n = Array.isArray(r.def) ? r.def.length : null;
        return Array.isArray(v) && v.length >= 2 && v.length <= 4 && (n === null || v.length === n) && v.every((x, i) => (loose ? isNum(x) : inside(x, r.mins?.[i], r.maxs?.[i]))) ? null : `${n ?? "2 to 4"} numbers`;
      }
      case "image": return typeof v === "string" && (v === "" || r.options?.some((o) => o.value === v) || /^data:image\/(png|jpeg|webp|gif|avif|svg\+xml)[;,]/i.test(v)) ? null : "one of its options or a data:image URL";
      case "spring": case "easing": return isTransition(v) ? null : TRANSITION_HINT;
      case "action": case "monitor": case "folder": return "no value";
    }
  }
  const clipError = (v: ControlValue): string | null =>
    isObj(v) && Object.keys(v).length > 0 && Object.entries(v).every(([k, x]) => (k === "at" && inside(x, 0, 600)) || (k === "duration" && inside(x, 0.01, 600)) || (k === "transition" && isTransition(x)))
      ? null : `its changed at, duration or transition, such as {"at":0.3}`;
  return { valueError, clipError, isTransition };
}
const { valueError, clipError, isTransition } = controlRules();
export { valueError };

export const controlRow = (d: Declared, path: string): ControlRow | undefined => {
  for (const p of d.panels) { const r = p.rows.find((x) => x.path === path && x.type !== "folder"); if (r) return r; }
  return undefined;
};
export function clipOf(d: Declared, path: string): Clip | undefined {
  const t = d.timeline;
  if (!t || !path.startsWith(`${t.name}.`)) return undefined;
  const k = path.slice(t.name.length + 1);
  return has(t.clips, k) ? t.clips[k] : undefined;
}

/** Why this design does not take this value at this path; null when it does. */
export function pathValueError(d: Declared, path: string, v: ControlValue | null): string | null {
  const row = controlRow(d, path);
  if (row) { if (row.def === undefined) return `${path} is ${row.type === "action" ? "an action" : "a monitor"} and holds no value`; const e = v === null ? null : valueError(row, v); return e && `${path} takes ${e}`; }
  if (clipOf(d, path)) { const e = v === null ? null : clipError(v); return e && `${path} takes ${e}`; }
  return `no control at ${JSON.stringify(path)}`;
}

/** Splits saved values into those the design takes now and those it does not. dropped names a path, or "state <name>". */
export function fitSaved(d: Declared, saved: SavedControls | undefined): { readonly saved: SavedControls; readonly dropped: readonly string[] } {
  const values: Record<string, ControlValue> = {}, dropped: string[] = [];
  for (const [k, v] of Object.entries(saved?.values ?? {})) { if (pathValueError(d, k, v) === null) values[k] = v; else dropped.push(k); }
  const state = saved?.state;
  if (state !== undefined && !d.states.includes(state)) dropped.push(`state ${state}`);
  return { saved: { values, ...(state !== undefined && d.states.includes(state) ? { state } : {}) }, dropped };
}

// ── Describing ──

const n = (v: number) => String(+v.toFixed(3));
const KIND: Partial<Record<ControlType, string>> = { toggle: "boolean", select: "", folder: "" };
const reach = (r: ControlRow): string => `${n(r.min!)}${r.min! < 0 ? " to " : "-"}${n(r.max!)}`;
function kindOf(r: ControlRow): string {
  switch (r.type) {
    case "slider": return `number ${reach(r)}`;
    case "stepper": case "seed": return `${r.type} ${reach(r)}`;
    case "range": return `range ${reach(r)}`;
    case "select": return `select ${(r.options ?? []).map((o) => o.label).join("/")}`.slice(0, 120);
    default: return KIND[r.type] ?? r.type;
  }
}
const keyOf = (panel: string, path: string) => path.slice(panel.length + 1);
export const timelineEnd = (t: { readonly clips: Readonly<Record<string, Clip>> }): number => Math.max(0, ...Object.values(t.clips).map((c) => c.at + c.duration));

/** One line per panel, then the states and the timeline: what add_object, update_object and edit_object report. */
export function describeControls(d: Declared): string {
  return [
    ...d.panels.map((p) => `${p.name}: ${p.rows.filter((r) => r.type !== "folder").map((r) => `${keyOf(p.name, r.path)} ${kindOf(r)}`).join(", ")}`),
    ...(d.states.length ? [`states: ${d.states.join(", ")}`] : []),
    ...(d.timeline ? [`timeline ${d.timeline.name} ${n(d.timeline.duration)} s: ${Object.keys(d.timeline.clips).join(", ")}`] : []),
  ].join("\n");
}

const short = (v: unknown): string => { const s = JSON.stringify(v); return s.length > 200 ? `${s.slice(0, 80)}… (${Math.round(s.length / 1000)} KB)` : s; };
/** One line per control with its default and, when one is saved, its saved value: what read_object reports. */
export function listControls(d: Declared, saved: SavedControls | undefined): string {
  const fit = fitSaved(d, saved).saved, kept = (path: string) => (has(fit.values, path) ? `, saved ${short(fit.values[path])}` : "");
  return [
    ...d.panels.flatMap((p) => p.rows.filter((r) => r.type !== "folder").map((r) => `${r.path} ${kindOf(r)}${r.def === undefined ? "" : `, default ${short(r.def)}`}${kept(r.path)}`)),
    ...(d.states.length ? [`states: ${d.states.join(", ")}${fit.state ? `, opens in ${fit.state}` : ""}`] : []),
    ...(d.timeline ? Object.entries(d.timeline.clips).map(([k, c]) => `${d.timeline!.name}.${k} clip, default ${short({ at: c.at, duration: c.duration, transition: c.transition })}${kept(`${d.timeline!.name}.${k}`)}`) : []),
  ].join("\n");
}
