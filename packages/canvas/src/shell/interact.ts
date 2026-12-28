// What a person is trying in a design: the controls it declared, the values they changed, versions and playback.
// Nothing here is saved. Keep submits the values as setControls, and the document stays the only record of them.
// A page is not trusted: its messages can declare controls and report their values, and change nothing else.

import {
  clipOf, controlRow, declare, fitSaved, NOTHING_DECLARED, pathValueError, sameValue, VIEW_MAX,
  type ControlRow, type ControlValue, type ControlValues, type Declared, type ItemId, type Operation, type SavedControls, type TriedView,
} from "@screens/core";
import type { ViewState } from "../engine/index.ts";

export interface Version { readonly values: ControlValues; readonly state: string | null; readonly picture: string | null }
export interface Take { readonly what: string; readonly ms: number }
/** One design as a person is trying it. */
export interface Trial {
  /** The page loaded the screens toolkit. A static design never does. */
  readonly ready: boolean;
  readonly declared: Declared;
  /** Changed values by control path, whether or not the design still declares them. A clip holds only its changed fields. */
  readonly values: ControlValues;
  readonly state: string | null;
  /** Where each progress control stands. It moves on its own, so it is never a change to keep. */
  readonly progress: Readonly<Record<string, number>>;
  readonly playing: ReadonlySet<string>;
  readonly take: Take | null;
  readonly versions: readonly Version[];
  readonly version: number;
  readonly rolling: boolean; readonly loop: boolean;
  readonly speed: number; readonly paused: boolean;
  readonly saving: boolean;
}
const EMPTY: Trial = { ready: false, declared: NOTHING_DECLARED, values: {}, state: null, progress: {}, playing: new Set(), take: null, versions: [{ values: {}, state: null, picture: null }], version: 0,
  rolling: false, loop: false, speed: 1, paused: false, saving: false };

/** What a mounted page holds now, so a change sends only what differs. */
interface Page { values: Record<string, ControlValue>; state: string | null; post: (m: object) => void }
/** The runtime, as this store uses it. */
export interface Port {
  view(): ViewState;
  saved(itemId: ItemId): SavedControls | undefined;
  contentVersion(itemId: ItemId): string | null;
  /** Sends to the object's live page. False when it has none that is ready. */
  post(itemId: ItemId, msg: object): boolean;
  submit(op: Operation): Promise<boolean>;
  remount(itemId: ItemId): void;
  changed(): void;
}
export interface Tile { readonly key: number; readonly version: number; readonly load: "loading" | "ready" }

export const COMPARE_MAX = 4, VERSIONS_MAX = 24, SPEEDS = [1, 0.5, 0.25, 0.1] as const;
const AGAIN_MS = 260, PICTURE_MS = 700, PICTURE_WIDTH = 112, LARGE = 4000;
const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const clipFields = ["at", "duration", "transition"] as const;

export class Interact {
  /** Bumps on every change except time and monitors, which go straight to their listeners. */
  version = 0;
  /** Replay the last input, or the timeline, after each change. */
  auto = false;
  /** The clip whose details the panel shows. */
  clip: string | null = null;
  comparing: { readonly itemId: ItemId; readonly tiles: readonly Tile[] } | null = null;
  private readonly port: Port;
  private items = new Map<ItemId, Trial>();
  private pages = new Map<ItemId, Page>();
  /** Declarations of a page that is still loading. They replace the old ones together, so the panel does not empty in between. */
  private loading = new Map<ItemId, Declared>();
  private tilePages = new Map<number, Page>();
  private subs = new Set<() => void>();
  private meters = new Map<string, Set<(v: number) => void>>();
  private pictures = new Map<number, (src: string | null) => void>();
  private seq = 0;
  private again: ReturnType<typeof setTimeout> | null = null;
  private shoot: ReturnType<typeof setTimeout> | null = null;
  private watching: ItemId | null = null;
  private lastTool = "move";
  private lastFocus: ItemId | null = null;

  constructor(port: Port) { this.port = port; }

  subscribe(cb: () => void) { this.subs.add(cb); return () => { this.subs.delete(cb); }; }
  get(id: ItemId): Trial { return this.items.get(id) ?? EMPTY; }
  private put(id: ItemId, next: Partial<Trial>) { this.items.set(id, { ...this.get(id), ...next }); this.bump(); }
  private bump() { this.version++; for (const s of this.subs) s(); this.port.changed(); }
  dispose() { if (this.again) clearTimeout(this.again); if (this.shoot) clearTimeout(this.shoot); this.subs.clear(); }

  // ── Values: the design's default, then what is saved, then what the person changed ──

  private base(id: ItemId, path: string): ControlValue | undefined {
    const d = this.get(id).declared, saved = fitSaved(d, this.port.saved(id)).saved.values, row = controlRow(d, path), clip = clipOf(d, path);
    if (clip) return { at: clip.at, duration: clip.duration, transition: clip.transition, ...(has(saved, path) ? saved[path] as object : {}) };
    return has(saved, path) ? saved[path] : row?.def;
  }
  /** The value shown for a path. A clip's is whole. */
  value(id: ItemId, path: string): ControlValue | undefined {
    const t = this.get(id), row = controlRow(t.declared, path), base = this.base(id, path);
    if (row?.type === "progress") return t.progress[path] ?? base;
    const mine = has(t.values, path) && pathValueError(t.declared, path, t.values[path]!) === null ? t.values[path] : undefined;
    return mine === undefined ? base : row ? mine : { ...(base as object), ...(mine as object) };
  }
  stateOf(id: ItemId): string | null {
    const t = this.get(id), saved = this.port.saved(id)?.state;
    if (t.state !== null && t.declared.states.includes(t.state)) return t.state;
    return saved !== undefined && t.declared.states.includes(saved) ? saved : t.declared.states[0] ?? null;
  }
  private paths(d: Declared): string[] {
    return [...d.panels.flatMap((p) => p.rows.filter((r) => r.def !== undefined && r.type !== "progress").map((r) => r.path)), ...(d.timeline ? Object.keys(d.timeline.clips).map((k) => `${d.timeline!.name}.${k}`) : [])];
  }
  changedAt(id: ItemId, path: string): boolean { return has(this.get(id).values, path) && !sameValue(this.value(id, path), this.base(id, path)); }
  /** What Keep would save: changed values, and the state when it is not the one the design opens in. Null when nothing changed. */
  tried(id: ItemId): SavedControls | null {
    const t = this.get(id), values: Record<string, ControlValue> = {};
    for (const path of this.paths(t.declared)) if (this.changedAt(id, path)) values[path] = this.partial(t.declared, path, this.value(id, path)!) ?? this.value(id, path)!;
    const saved = this.port.saved(id)?.state, opens = saved !== undefined && t.declared.states.includes(saved) ? saved : t.declared.states[0], state = this.stateOf(id);
    const other = state !== null && state !== opens;
    return Object.keys(values).length || other ? { values, ...(other ? { state } : {}) } : null;
  }
  /** A clip's fields that differ from its source. Null when none do, and for a control. */
  private partial(d: Declared, path: string, v: ControlValue): ControlValue | null {
    const c = clipOf(d, path); if (!c || !isObj(v)) return null;
    const out: Record<string, ControlValue> = {};
    for (const k of clipFields) if (v[k] !== undefined && !sameValue(v[k], c[k])) out[k] = v[k] as ControlValue;
    return Object.keys(out).length ? out : null;
  }
  /** Every value and the state as the person sees them, for a comment. Large images are left out. */
  viewOf(id: ItemId): TriedView | null {
    const t = this.get(id), contentVersion = this.port.contentVersion(id), state = this.stateOf(id), values: Record<string, ControlValue> = {};
    if (!contentVersion || (!t.declared.panels.length && !t.declared.states.length && !t.declared.timeline)) return null;
    for (const path of this.paths(t.declared)) {
      const v = this.value(id, path)!, clip = clipOf(t.declared, path), keep = clip ? this.partial(t.declared, path, v) : v;
      if (keep !== null && JSON.stringify(keep).length <= LARGE) values[path] = keep;
    }
    const view: TriedView = { values, ...(state === null ? {} : { state }), contentVersion };
    return JSON.stringify(view).length <= VIEW_MAX ? view : null;
  }
  /** What the agent sees of it: the changed values of the design in use, with an uploaded image named by its size. */
  trying(): { itemId: ItemId; state?: string; values: ControlValues } | null {
    const v = this.port.view(), id = v.focus.mode === "focused" ? v.focus.itemId : v.interacting, tried = id && this.tried(id);
    if (!id || !tried) return null;
    const values = Object.fromEntries(Object.entries(tried.values).map(([k, x]) => [k, typeof x === "string" && x.length > LARGE ? `(image, ${Math.ceil(x.length / 1000)} KB)` : x]));
    return { itemId: id, ...(tried.state === undefined ? {} : { state: tried.state }), values };
  }

  set(id: ItemId, values: ControlValues) {
    const t = this.get(id), next: Record<string, ControlValue> = { ...t.values }, progress = { ...t.progress };
    for (const [path, v] of Object.entries(values)) {
      const row = controlRow(t.declared, path);
      if (row?.type === "progress") progress[path] = v as number;
      else if (clipOf(t.declared, path)) next[path] = { ...(this.value(id, path) as object), ...(v as object) };
      else next[path] = v;
    }
    this.put(id, { values: next, progress });
    this.sync(id); this.after(id);
  }
  setState(id: ItemId, state: string) { this.put(id, { state }); this.sync(id); this.photograph(id); }
  /** Shows a view a comment was written with. Values the design no longer takes are skipped. */
  show(id: ItemId, view: SavedControls) {
    const d = this.get(id).declared, values: Record<string, ControlValue> = {};
    // A clip lists only what differs from its source, so one it leaves out goes back to the source.
    for (const path of this.paths(d)) { const v = has(view.values, path) ? view.values[path] : undefined, c = clipOf(d, path); if (c) values[path] = { at: c.at, duration: c.duration, transition: c.transition, ...(isObj(v) ? v : {}) } as ControlValue; else if (v !== undefined) values[path] = v; }
    this.put(id, { values, state: view.state ?? null }); this.sync(id); this.photograph(id);
  }
  action(id: ItemId, path: string) { this.everyPage(id, { k: "action", path }); }
  progress(id: ItemId, path: string) { this.everyPage(id, { k: "progress", path }); }
  private after(id: ItemId) {
    this.photograph(id);
    if (!this.auto) return;
    if (this.again) clearTimeout(this.again);
    this.again = setTimeout(() => { this.again = null; const t = this.get(id); if (t.take) this.replay(id); else if (t.declared.timeline) this.time(id, { op: "replay" }); }, AGAIN_MS);
  }

  keep(id: ItemId): void {
    const t = this.get(id), tried = this.tried(id);
    if (!tried || t.saving) return;
    const values: Record<string, ControlValue | null> = {};
    for (const [path, v] of Object.entries(tried.values)) values[path] = clipOf(t.declared, path) ? this.partial(t.declared, path, v) : sameValue(v, controlRow(t.declared, path)?.def) ? null : v;
    this.put(id, { saving: true });
    void this.port.submit({ type: "setControls", itemId: id, values, ...(tried.state === undefined ? {} : { state: tried.state === t.declared.states[0] ? null : tried.state }) })
      .finally(() => this.put(id, { saving: false }));
  }

  // ── Playback ──

  replay(id: ItemId) { this.kit(id, { k: "replay" }); }
  restart(id: ItemId) { this.put(id, { take: null, paused: false, rolling: false }); this.port.remount(id); }
  setSpeed(id: ItemId, speed: number) { this.put(id, { speed }); this.everyPage(id, { k: "speed", v: speed }); }
  setPaused(id: ItemId, paused: boolean) { this.put(id, { paused }); this.everyPage(id, { k: "run", on: !paused }); }
  setAuto(on: boolean) { this.auto = on; this.bump(); }
  setClip(clip: string | null) { this.clip = clip; this.bump(); }
  setLoop(id: ItemId, loop: boolean) { this.put(id, { loop }); this.time(id, { op: "loop", v: loop }); if (loop) this.time(id, { op: "play" }); }
  time(id: ItemId, m: { readonly op: "seek" | "loop" | "play" | "pause" | "replay"; readonly v?: number | boolean }) { this.everyPage(id, { k: "time", ...m }); }
  /** Listens to a monitor's readings, or to the timeline's position with "time". */
  onMeter(id: ItemId, path: string, cb: (v: number) => void) {
    const key = `${id} ${path}`, set = this.meters.get(key) ?? new Set(); set.add(cb); this.meters.set(key, set);
    return () => { set.delete(cb); };
  }
  /** Monitors and the timeline report only while a panel shows them. */
  watch(id: ItemId | null) {
    if (this.watching === id) return;
    if (this.watching) this.kit(this.watching, { k: "watch", on: false });
    this.watching = id; if (id) { this.kit(id, { k: "watch", on: true }); if (!this.get(id).versions[this.get(id).version]?.picture) this.photograph(id); }
  }

  // ── Versions ──

  private snapshot(id: ItemId): Pick<Version, "values" | "state"> {
    const d = this.get(id).declared;
    return { values: Object.fromEntries(this.paths(d).map((p) => [p, this.value(id, p)!])), state: this.stateOf(id) };
  }
  /** The values a version shows. The one in use follows the panel. The first stands for the saved design until it is changed. */
  private versionValues(id: ItemId, n: number): Pick<Version, "values" | "state"> {
    const t = this.get(id), v = t.versions[n]!; if (n === t.version) return this.snapshot(id);
    return { values: Object.fromEntries(this.paths(t.declared).map((p) => [p, has(v.values, p) ? v.values[p]! : this.base(id, p)!])), state: v.state };
  }
  /** Changes move into the new version, and the one they started from goes back to how it was. If that would only copy another
   *  version, it keeps them: it was added first and changed after. */
  addVersion(id: ItemId) {
    const t = this.get(id); if (t.versions.length >= VERSIONS_MAX) return;
    const mine = this.snapshot(id), old = t.versions[t.version]!, held = (n: number) => { const v = t.versions[n]!; return JSON.stringify(this.paths(t.declared).map((p) => (has(v.values, p) ? v.values[p] : this.base(id, p))).concat(v.state ?? this.port.saved(id)?.state ?? t.declared.states[0] ?? "")); };
    const twin = t.versions.some((_, i) => i !== t.version && held(i) === held(t.version));
    this.put(id, { versions: [...(twin ? t.versions.map((v, i) => (i === t.version ? { ...v, ...mine } : v)) : t.versions), { ...mine, picture: old.picture }], version: t.versions.length });
    this.photograph(id);
  }
  useVersion(id: ItemId, n: number) {
    const t = this.get(id), to = t.versions[n]; if (!to || n === t.version) return;
    const mine = this.snapshot(id), versions = t.versions.map((v, i) => (i === t.version ? { ...v, ...mine } : v));
    this.put(id, { versions, version: n, values: to.values, state: to.state });
    this.sync(id); this.after(id);
  }
  private photograph(id: ItemId) {
    if (this.shoot) clearTimeout(this.shoot);
    if (this.watching !== id) return;
    this.shoot = setTimeout(() => {
      this.shoot = null; const n = this.get(id).version;
      this.picture(id, (src) => { const t = this.get(id); if (src && t.versions[n]) this.put(id, { versions: t.versions.map((v, i) => (i === n ? { ...v, picture: src } : v)) }); });
    }, PICTURE_MS);
  }
  private picture(id: ItemId, done: (src: string | null) => void) { const n = ++this.seq; this.pictures.set(n, done); if (!this.kit(id, { k: "picture", id: n, w: PICTURE_WIDTH })) this.pictures.delete(n); }

  // ── Comparison: up to four versions side by side, one person's input driving them all ──

  compare(id: ItemId) {
    const t = this.get(id), all = t.versions.map((_, i) => i), others = all.filter((i) => i !== t.version).slice(1 - COMPARE_MAX);
    this.comparing = { itemId: id, tiles: all.filter((i) => i === t.version || others.includes(i)).map((version) => ({ key: ++this.seq, version, load: "loading" })) };
    this.put(id, { versions: t.versions.map((v, i) => (i === t.version ? { ...v, ...this.snapshot(id) } : v)) });
  }
  stopComparing() { if (!this.comparing) return; this.comparing = null; this.tilePages.clear(); this.bump(); }
  tileMessage(key: number, d: Record<string, unknown>, post: (msg: object) => void) {
    const c = this.comparing, tile = c?.tiles.find((t) => t.key === key); if (!c || !tile) return;
    if (d.kind === "ready") {
      const page: Page = { values: {}, state: null, post: (m) => post({ kind: "kit", m }) }; this.tilePages.set(key, page);
      post({ kind: "interact", on: true });
      this.comparing = { ...c, tiles: c.tiles.map((t) => (t === tile ? { ...t, load: "ready" } : t)) };
      page.post({ k: "mirror", on: true }); page.post({ k: "speed", v: this.get(c.itemId).speed }); page.post({ k: "run", on: !this.get(c.itemId).paused });
      this.push(c.itemId, page, this.versionValues(c.itemId, tile.version)); page.post({ k: "enter" }); this.bump();
    } else if (d.kind === "escape") this.stopComparing();
    else if (d.kind === "kit" && isObj(d.m) && d.m.k === "input") for (const [k, p] of this.tilePages) if (k !== key) p.post({ k: "input", ev: d.m.ev });
  }

  // ── Pages ──

  /** True when the object's own page took it. */
  private kit(id: ItemId, m: object): boolean { return this.port.post(id, { kind: "kit", m }); }

  /** To the object's page and to the versions being compared. */
  private everyPage(id: ItemId, m: object) { this.kit(id, m); if (this.comparing?.itemId === id) for (const p of this.tilePages.values()) p.post(m); }

  /** Sends a page the values it does not hold yet. */
  private push(id: ItemId, page: Page, want: Pick<Version, "values" | "state">) {
    const d = this.get(id).declared, values: Record<string, ControlValue> = {};
    for (const path of this.paths(d)) {
      const v = want.values[path]; if (v === undefined || (has(page.values, path) && sameValue(page.values[path], v))) continue;
      page.values[path] = v; values[path] = v;
    }
    if (Object.keys(values).length) page.post({ k: "set", values });
    if (want.state !== null && want.state !== page.state) { page.state = want.state; page.post({ k: "state", name: want.state }); }
  }
  private sync(id: ItemId) {
    const page = this.pages.get(id), now = this.snapshot(id);
    if (page && !this.loading.has(id)) {
      this.push(id, page, now);
      for (const [path, v] of Object.entries(this.get(id).progress)) if (page.values[path] !== v) { page.values[path] = v; page.post({ k: "set", values: { [path]: v } }); }
    }
    const c = this.comparing;
    if (c?.itemId === id) for (const t of c.tiles) { const p = this.tilePages.get(t.key); if (p) this.push(id, p, this.versionValues(id, t.version)); }
  }
  /** Values were saved, undone or changed by someone else: live pages show them now. */
  documentChanged() { for (const id of this.pages.keys()) this.sync(id); this.bump(); }

  mounting(id: ItemId) { this.loading.set(id, NOTHING_DECLARED); this.pages.delete(id); }
  /** The page loaded: its declarations replace the old ones, and it takes the person's values. */
  mounted(id: ItemId) {
    const next = this.loading.get(id) ?? NOTHING_DECLARED, page = this.pages.get(id), t = this.get(id), v = this.port.view();
    this.loading.delete(id);
    if (!page && !this.items.has(id)) { this.useTool(id); return; }
    this.items.set(id, { ...t, ready: !!page, declared: next, playing: new Set(), rolling: false, take: null, progress: {}, loop: next.timeline?.loop ?? false });
    if (this.clip && !next.timeline?.clips[this.clip]) this.clip = null;
    this.useTool(id);
    if (t.speed !== 1) this.kit(id, { k: "speed", v: t.speed });
    if (t.paused) this.kit(id, { k: "run", on: false });
    if (this.watching === id) { this.kit(id, { k: "watch", on: true }); this.photograph(id); }
    this.sync(id);
    if (using(v) === id) this.kit(id, { k: "enter" });
    if (this.comparing?.itemId === id) this.compare(id);
    this.bump();
  }
  private useTool(id: ItemId) { if (this.port.view().tool === "interact") this.port.post(id, { kind: "interact", on: true }); }

  /** The view changed. live: objects with a page. */
  viewChanged(live: Iterable<ItemId>) {
    const v = this.port.view(), focus = v.focus.mode === "focused" ? v.focus.itemId : null;
    if ((v.tool === "interact") !== (this.lastTool === "interact")) for (const id of live) this.port.post(id, { kind: "interact", on: v.tool === "interact" });
    if (focus !== this.lastFocus && this.lastFocus) {
      // Leaving focus takes the slow motion and pause controls away, so the design runs normally again.
      const id = this.lastFocus, t = this.get(id);
      if (t.speed !== 1) this.setSpeed(id, 1); if (t.paused) this.setPaused(id, false);
      this.clip = null;
    }
    if (this.comparing && (v.tool !== "interact" || focus !== this.comparing.itemId)) this.stopComparing();
    this.lastTool = v.tool; this.lastFocus = focus;
    const id = using(v); if (id) this.kit(id, { k: "enter" });
  }

  message(id: ItemId, m: unknown) {
    if (!isObj(m)) return;
    const t = this.get(id), page = this.pages.get(id), num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
    if (m.k === "hello") { if (this.loading.has(id)) this.pages.set(id, { values: {}, state: null, post: (x) => { this.kit(id, x); } }); return; }
    if (!page) return;
    switch (m.k) {
      case "declare": {
        const early = this.loading.get(id);
        if (early) this.loading.set(id, declare(early, m));
        else { this.put(id, { declared: declare(t.declared, m) }); queueMicrotask(() => this.sync(id)); }
        return;
      }
      case "values": {
        if (!isObj(m.values)) return;
        const got = Object.entries(m.values).slice(0, 200) as [string, ControlValue][];
        if (m.start === true) { for (const [path, v] of got) page.values[path] = v; return; }
        const values: Record<string, ControlValue> = { ...t.values }, progress: Record<string, number> = { ...t.progress };
        for (const [path, v] of got) {
          const row = controlRow(t.declared, path); if (!row || pathValueError(t.declared, path, v) !== null) continue;
          page.values[path] = v; if (row.type === "progress") progress[path] = v as number; else values[path] = v;
        }
        this.put(id, { values, progress }); return;
      }
      case "state": if (typeof m.name === "string") page.state = m.name; return;
      case "playing": { const playing = new Set(t.playing); if (m.on === true) playing.add(String(m.path)); else playing.delete(String(m.path)); this.put(id, { playing }); return; }
      case "take": if (typeof m.what === "string") this.put(id, { take: { what: m.what.slice(0, 20), ms: num(m.ms) } }); return;
      case "monitor": case "time": {
        for (const cb of this.meters.get(`${id} ${m.k === "time" ? "time" : String(m.path)}`) ?? []) cb(num(m.k === "time" ? m.t : m.v));
        if (m.k === "time" && t.rolling !== (m.on === true)) this.put(id, { rolling: m.on === true });
        return;
      }
      case "picture": { const done = this.pictures.get(num(m.id)); this.pictures.delete(num(m.id)); done?.(typeof m.src === "string" && /^data:image\/(webp|png|jpeg);base64,[\w+/=]+$/.test(m.src) && m.src.length < 200_000 ? m.src : null); }
    }
  }
}

/** The design that takes the person's input under Interact. */
const using = (v: ViewState): ItemId | null => (v.tool !== "interact" ? null : v.focus.mode === "focused" ? v.focus.itemId : v.interacting);

/** A prompt with the changed values, for any agent the person pastes it to. */
export function promptFor(title: string, itemId: ItemId, screen: { readonly id: string; readonly title: string }, tried: SavedControls): string {
  return [`Set these values on “${title}” (object ${itemId}) on my Screen “${screen.title}” (${screen.id}) in Screens. Keep everything else as it is:`,
    ...Object.entries(tried.values).map(([k, v]) => `- ${k}: ${typeof v === "string" && v.length > LARGE ? "the image I uploaded, which only Keep can save" : JSON.stringify(v)}`),
    ...(tried.state === undefined ? [] : [`- opening state: ${tried.state}`])].join("\n");
}
export type { ControlRow };
