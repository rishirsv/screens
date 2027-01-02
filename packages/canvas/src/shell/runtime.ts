// Runs the engine against the DOM and the service. Decides no policy: it turns DOM events into
// CanvasInput, runs effects, and owns timers, frame mounts and the bridge.

import type { ScreenClient, ScreenState } from "@screens/client";
import { contentHashes, imageInfo, savedKey, TITLE_MAX, type ItemId, type Operation, type Point, type Rect } from "@screens/core";
import {
  type DisplayItem,
  HANDLES, baseDocOf, initialViewState, intersects, presentIndex, rankLiveFrames, shownDocOf, scrollRect, storedScrollViewport, step, viewportWorldRect, CAMERA_SETTLE_MS, READY_RETRY_MS,
  type BaseDoc, type CanvasInput, type DroppedImage, type Env, type ViewState, type ViewCommand, type HitTarget, type Handle,
  TOOLS,
} from "../engine/index.ts";
import { anchorOf } from "./presence.ts";
import { imageDataUrl } from "./content.tsx";
import { opening } from "./opening.ts";
import { Interact } from "./interact.ts";
import { CommentChat } from "./chat.ts";
import { ElementMaps } from "./elements.ts";

export type LoadState = "loading" | "ready" | "failed";

/** A highlighted piece as its page lays it out: its box in page pixels and the computed styles the format bar shows. */
export interface PieceBox {
  readonly pid: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number;
  readonly size: number; readonly weight: number; readonly italic: boolean; readonly align: string; readonly color: string; readonly fill: string;
  readonly font: string; readonly fit: string;
  /** Absolutely positioned, so it can be dragged and resized in place. */
  readonly free: boolean;
  /** The font families the page bundles. */
  readonly fonts: readonly string[];
}
/** Where a moved or resized piece ended up. rel: it sits in the page's flow, so left and top are an offset from there. */
export interface PieceMove { readonly pid: string; readonly rel: boolean; readonly x: number | null; readonly y: number | null; readonly w: number | null; readonly h: number | null }
export type PieceEvent = { readonly itemId: ItemId } & (
  /** A press on a piece, or on no piece (null). */
  | { readonly kind: "click"; readonly pid: string | null; readonly shift: boolean }
  | { readonly kind: "dbl"; readonly pid: string }
  /** The pieces a marquee enclosed. */
  | { readonly kind: "select"; readonly pids: readonly string[] }
  | { readonly kind: "rect"; readonly box: PieceBox | null }
  /** The end of an on-page text edit: the new text, or null when nothing changed. */
  | { readonly kind: "text"; readonly pid: string; readonly text: string | null }
  | { readonly kind: "move"; readonly items: readonly PieceMove[] });
export interface FrameRuntimeState { readonly live: ReadonlySet<ItemId>; readonly load: ReadonlyMap<ItemId, LoadState>; readonly gen: ReadonlyMap<ItemId, number> }

export const safeStore = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
};

export class CanvasRuntime {
  view: ViewState;
  frames: FrameRuntimeState = { live: new Set(), load: new Map(), gen: new Map() };
  /** Bumps when anything except the camera changes, so React skips camera-only updates. */
  uiVersion = 0;
  /** Unsent annotation text belongs to this view, independent of the mounted comment surface. */
  readonly commentDrafts = new Map<string, { text: string; expectedText?: string }>();
  stage: HTMLElement | null = null;
  world: HTMLElement | null = null;
  zoomLabel: HTMLElement | null = null;
  private subs = new Set<() => void>();
  private frameRequested = false;
  private settleTimer: ReturnType<typeof setTimeout> | null = null;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private liveRetryAt: number | null = null;
  private disposed = false;
  private contextTimer: ReturnType<typeof setTimeout> | null = null;
  private hostWindows = new WeakMap<Window, { itemId: ItemId; gen: number }>();
  private hostElements = new Map<ItemId, HTMLIFrameElement>();
  private pausedFrames = new Set<ItemId>();
  /** The object whose page held keyboard focus when an edit reloaded it: its new page takes focus back, so arrow keys go on working. */
  private refocus: ItemId | null = null;
  private lastRevision = -1;
  private lastConnection: ScreenState["connection"] = "connecting";
  /** The gesture whose preview this canvas is broadcasting, if any. */
  private previewGesture: string | null = null;
  private lastPending: ScreenState["pending"] | null = null;
  /** Participants whose cursor this person hid. Local to this view. */
  hiddenParticipants: ReadonlySet<string> = new Set();
  /** Called after every camera paint, for chrome placed in screen space (off-screen presence markers). */
  private paintSubs = new Set<() => void>();
  private followKey: string | null = null;
  private versions = new Map<ItemId, string>();
  private savedKeys = new Map<ItemId, string>();
  /** What the person is trying in each design. */
  readonly interact: Interact;
  /** The open comments in the chat that shows this view. */
  readonly chat: CommentChat;
  readonly elements: ElementMaps;
  /** Pages of the versions being compared. They belong to no object frame. */
  private tileWindows = new WeakMap<Window, { key: number; gen: number }>();
  /** Dropped or pasted image bytes and a local preview URL, by hash, until the op naming them settles. */
  private dropped = new Map<string, { bytes: Uint8Array; url: string }>();
  /** Drops still being read and measured, before the engine sees them. */
  private reading = 0;
  private unsubClient: () => void;
  private unsubView: () => void;
  readonly env: Env;
  /** Timestamps of input → next paint, collected only when the bench asks for them. */
  latencyProbe: ((ms: number) => void) | null = null;
  /** What a live object reports about its pieces. The page is not trusted: a click, box or double-click is view data, and a
   *  text or move is only a proposal the editor accepts for the one piece it is editing or has selected. */
  private pieceSubs = new Set<(e: PieceEvent) => void>();
  /** Set by the dev test hook while a trace is recording. Sees every input with the clock and IDs step used. */
  tracer: ((input: CanvasInput, base: ScreenState, nows: readonly number[], ids: readonly string[]) => void) | null = null;

  /** Opens the canvas menu at a window point. The shell sets it; the target is already selected. */
  onMenu: ((target: HitTarget, at: Point) => void) | null = null;

  /** Shows a short message. The shell sets it. */
  onNotice: ((text: string, error?: boolean) => void) | null = null;

  readonly client: ScreenClient;
  readonly viewId: string;

  constructor(client: ScreenClient, viewId: string) {
    this.client = client; this.viewId = viewId;
    const theme = (safeStore.get("screens.theme") as "light" | "dark" | null) ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    document.documentElement.dataset.theme = theme;
    this.view = initialViewState({ viewport: { width: innerWidth, height: innerHeight }, pointer: matchMedia("(pointer: coarse)").matches ? "coarse" : "fine",
      dpr: devicePixelRatio, theme });
    this.env = { now: () => performance.now(), reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
      newId: () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => (b % 36).toString(36)).join("") };
    const snapshot = (id: ItemId) => { const it = client.get().committed?.items[id]; return it?.kind === "html-snapshot" ? it : null; };
    this.interact = new Interact({ view: () => this.view, saved: (id) => snapshot(id)?.saved, contentVersion: (id) => snapshot(id)?.contentVersion ?? null,
      post: (id, msg) => this.toPage(id, msg as Record<string, unknown>), submit: async (op) => (await client.submit(op).settled()).status === "committed",
      remount: (id) => this.remount(id), changed: () => this.publishSoon() });
    this.chat = new CommentChat(client);
    this.elements = new ElementMaps(client);
    this.unsubClient = client.subscribe(() => this.onClient());
    this.unsubView = client.onViewCommand((cmd) => this.dispatch({ type: "view-command", cmd: cmd as ViewCommand, now: Date.now() }));
    addEventListener("message", this.onMessage);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.onClient();
  }

  /** Reads image files, hashes and measures them, and hands them to the engine, which places them. Non-images and files
   *  that do not decode are skipped. Placement, batching and pending state are the engine's and the client's. */
  async dropImages(files: readonly File[], at: Point | null): Promise<void> {
    this.reading++;
    try { await this.readImages(files, at); } finally { this.reading--; }
  }

  private async readImages(files: readonly File[], at: Point | null): Promise<void> {
    // A clipboard image has a generic name ("image.png"); a pasted one is titled for what it is.
    const images: DroppedImage[] = [];
    for (const f of files) {
      if (!f.type.startsWith("image/")) continue;
      const bytes = new Uint8Array(await f.arrayBuffer());
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
      const url = this.dropped.get(hash)?.url ?? (this.client.transportKind === "app" ? imageDataUrl(bytes, f.type) : URL.createObjectURL(new Blob([bytes], { type: f.type })));
      const size = await new Promise<{ width: number; height: number } | null>((resolve) => {
        const img = new Image(); img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight }); img.onerror = () => resolve(null); img.src = url;
      });
      if (!size || !size.width || !size.height) { if (!this.dropped.has(hash)) URL.revokeObjectURL(url); continue; }
      this.dropped.set(hash, { bytes, url });
      const name = at === null ? "" : f.name.replace(/\.[^.]+$/, "").trim();
      images.push({ hash, mediaType: f.type, width: size.width, height: size.height, title: (name || "Pasted image").slice(0, TITLE_MAX) });
    }
    if (images.length) this.dispatch({ type: "drop-images", at, images });
  }

  /** Copy as image: where the last copy stands, for the toolbar button and its toast. */
  copy: { readonly id: number; readonly state: "copying" | "copied" | "saved" | "failed" } | null = null;
  private copySeq = 0;
  private copyTimer: ReturnType<typeof setTimeout> | null = null;

  /** Writes the item's picture to the clipboard as a PNG: a design as a fresh 2x render, an image as its own pixels.
   *  Runs inside the click or key press, because the clipboard only accepts a write the person started; the PNG
   *  arrives later as a promise. A host that refuses the write from its embedded view is handed the PNG as a file. */
  private copyImage(itemId: ItemId): void {
    const id = ++this.copySeq, it = this.doc().byId.get(itemId);
    const source = it && this.pictureOf(it);
    if (!it || !source) return this.setCopy(id, "failed");
    this.setCopy(id, "copying");
    const png = source.then(async (b) => {
      if (b.type === "image/png") return b;
      const bmp = await createImageBitmap(b), c = new OffscreenCanvas(bmp.width, bmp.height);
      c.getContext("2d")!.drawImage(bmp, 0, 0); bmp.close();
      return c.convertToBlob({ type: "image/png" });
    });
    const write = async () => {
      if (!navigator.clipboard?.write) throw new DOMException("No clipboard", "NotAllowedError");
      await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    };
    write().then(() => this.setCopy(id, "copied"), async (e: unknown) => {
      if (this.client.transportKind !== "app" || !(e instanceof DOMException) || e.name !== "NotAllowedError") throw e;
      const name = `${it.title.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Design"}.png`;
      const saved = await this.client.saveFile(name, new Uint8Array(await (await png).arrayBuffer()));
      this.setCopy(id, saved ? "saved" : "failed");
    }).catch(() => this.setCopy(id, "failed"));
    if (!this.env.reducedMotion) flyToButton(this.stage?.querySelector<HTMLElement>(`[data-item="${CSS.escape(itemId)}"] .frame-surface`) ?? null);
  }

  /** The item's picture, or null when it has none. An MCP App cannot reach the service's addresses, so it asks through the relay. */
  private pictureOf(it: DisplayItem): Promise<Blob> | null {
    const get = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`${r.status}`); return r.blob(); };
    const app = this.client.transportKind === "app";
    if (it.kind === "reference-image") {
      if (!it.assetHash) return null;
      const dropped = this.dropped.get(it.assetHash);
      const bytes = dropped ? Promise.resolve(dropped.bytes) : app ? this.client.readContent(it.assetHash) : null;
      return bytes ? bytes.then((b) => new Blob([b as Uint8Array<ArrayBuffer>], { type: imageInfo(b)?.mediaType })) : get(`/content/${it.assetHash}`);
    }
    if (!it.contentVersion) return null;
    return app ? this.client.still(it.id, it.contentVersion).then((b) => new Blob([b as Uint8Array<ArrayBuffer>], { type: "image/png" }))
      : get(`/still/${this.client.screenId}/${it.id}/${it.contentVersion}`);
  }

  private setCopy(id: number, state: "copying" | "copied" | "saved" | "failed"): void {
    if (id !== this.copySeq) return;
    if (this.copyTimer) { clearTimeout(this.copyTimer); this.copyTimer = null; }
    this.copy = { id, state };
    if (state !== "copying") this.copyTimer = setTimeout(() => { if (this.copy?.id === id) { this.copy = null; this.uiVersion++; this.emit(); } }, state === "copied" ? COPIED_MS : COPY_NOTICE_MS);
    this.uiVersion++; this.emit();
  }

  /** The local preview of a dropped image while its add is pending: /content/<hash> has nothing until the upload lands. */
  localImage(hash: string): string | null { return this.dropped.get(hash)?.url ?? null; }

  private filesFor(op: Operation): ReadonlyMap<string, Uint8Array> | undefined {
    const files = new Map<string, Uint8Array>();
    for (const h of contentHashes(op)) { const d = this.dropped.get(h); if (d) files.set(h, d.bytes); }
    return files.size ? files : undefined;
  }

  /** Releases dropped bytes once no pending op names them: after the commit, or after a failed drop is dismissed. Never while
   *  a drop is still being read, because its op has not been submitted yet. */
  private releaseDropped() {
    if (!this.dropped.size || this.reading) return;
    const named = new Set([...this.client.get().pending.values()].flatMap((e) => [...(e.files?.keys() ?? [])]));
    for (const [h, d] of this.dropped) if (!named.has(h)) { URL.revokeObjectURL(d.url); this.dropped.delete(h); }
  }

  onPaint(cb: () => void): () => void { this.paintSubs.add(cb); return () => { this.paintSubs.delete(cb); }; }
  toggleHidden(id: string) {
    const n = new Set(this.hiddenParticipants); if (!n.delete(id)) n.add(id);
    this.hiddenParticipants = n; this.uiVersion++; this.emit();
  }

  dispose() {
    this.disposed = true; this.interact.dispose(); this.chat.dispose();
    if (this.contextTimer) clearTimeout(this.contextTimer);
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null; this.liveRetryAt = null;
    for (const d of this.dropped.values()) URL.revokeObjectURL(d.url);
    this.dropped.clear(); this.pausedFrames.clear(); this.unsubClient(); this.unsubView(); removeEventListener("message", this.onMessage); document.removeEventListener("visibilitychange", this.onVisibility);
  }
  subscribe(cb: () => void) { this.subs.add(cb); return () => this.subs.delete(cb); }
  onPiece(cb: (e: PieceEvent) => void) { this.pieceSubs.add(cb); return () => { this.pieceSubs.delete(cb); }; }

  /** Outlines the selected pieces inside a live object (none clears it). For one piece the page answers with its box. */
  highlight(itemId: ItemId, pids: readonly string[]) { this.toPage(itemId, { kind: "highlight", pid: null, pids, zoom: this.view.camera.z }); }
  /** Starts an on-page text edit of a piece, or ends the one in progress and keeps its text. */
  editText(itemId: ItemId, pid: string) { this.toPage(itemId, { kind: "edit", pid, pids: [], zoom: this.view.camera.z }); }
  commitText(itemId: ItemId) { this.toPage(itemId, { kind: "commit", pid: null, pids: [], zoom: this.view.camera.z }); }
  private onVisibility = () => { this.syncPausedFrames(); };

  /** Pauses rAF loops inside shielded live iframes while the camera is moving or the document is hidden. */
  private syncPausedFrames() {
    const active = this.view.moving || document.hidden;
    const focused = this.view.focus.mode === "focused" ? this.view.focus.itemId : null;
    for (const id of this.frames.live) {
      if (this.frames.load.get(id) !== "ready") continue;
      const want = active && id !== focused && id !== this.view.interacting;
      if (want === this.pausedFrames.has(id)) continue;
      if (want) this.pausedFrames.add(id); else this.pausedFrames.delete(id);
      this.toPage(id, { kind: "pause", paused: want });
    }
  }

  private toPage(itemId: ItemId, msg: Record<string, unknown>): boolean {
    const el = this.hostElements.get(itemId), fa = this.client.get().frameAccess, gen = this.frames.gen.get(itemId);
    if (!el?.contentWindow || !fa || gen === undefined || this.frames.load.get(itemId) !== "ready") return false;
    this.toWindow(el.contentWindow, gen, msg);
    return true;
  }
  private toWindow(w: Window, gen: number, msg: object) { w.postMessage({ ...msg, gen: String(gen) }, this.client.transportKind === "app" ? "*" : this.client.get().frameAccess!.origin); }
  attachTile(key: number, el: HTMLIFrameElement | null) { if (el?.contentWindow) this.tileWindows.set(el.contentWindow, { key, gen: key }); }
  /** The arrangement the engine and the shell read: on a Presentation or Document, the grid when it is shown. */
  doc(): BaseDoc { return shownDocOf(baseDocOf(this.client.get()), this.view.pages.view, this.view.viewport.width); }

  /** Buffered world rect of mounted non-live frames; updated only when the viewport leaves its safe margin or zooms far. */
  private mountRect: Rect | null = null;

  private syncMountRect(): boolean {
    const v = viewportWorldRect(this.view.camera, this.view.viewport);
    const m = this.mountRect;
    if (m) {
      const mx = v.w * 0.25, my = v.h * 0.25;
      const inside = v.x - mx >= m.x && v.y - my >= m.y && v.x + v.w + mx <= m.x + m.w && v.y + v.h + my <= m.y + m.h;
      // Also shrink if a zoom-in made the cached buffer cover far more world area than needed.
      const tight = m.w <= v.w * 5 && m.h <= v.h * 5;
      if (inside && tight) return false;
    }
    this.mountRect = { x: v.x - v.w, y: v.y - v.h, w: v.w * 3, h: v.h * 3 };
    return true;
  }

  isMounted(r: Rect): boolean { return !this.mountRect || intersects(r, this.mountRect); }

  dispatch(input: CanvasInput) {
    const before = this.view;
    let env: Env = this.env;
    const nows: number[] = [], ids: string[] = [];
    if (this.tracer) { const e = env; env = { ...e, now: () => { const t = e.now(); nows.push(t); return t; }, newId: () => { const id = e.newId(); ids.push(id); return id; } }; }
    const base = this.client.get();
    const r = step(before, input, this.doc(), env);
    this.tracer?.(input, base, nows, ids);
    this.view = r.state;
    for (const e of r.effects) this.run(e);
    if (this.view.moving && before.camera.z !== this.view.camera.z) this.world?.setAttribute("data-moving", "zoom");
    this.paintCamera();
    const mountChanged = (before.camera !== this.view.camera || before.viewport !== this.view.viewport || !this.mountRect) && this.syncMountRect();
    const cameraOnly = !mountChanged && Object.keys(this.view).every((k) => ["camera", "moving", "wheel", "animation"].includes(k) || (this.view as unknown as Record<string, unknown>)[k] === (before as unknown as Record<string, unknown>)[k]);
    if (!cameraOnly) {
      this.uiVersion++; this.emit();
      this.publishSoon();
    }
    if (before.tool !== this.view.tool || before.focus !== this.view.focus || before.interacting !== this.view.interacting) this.interact.viewChanged(this.frames.live);
    if (before.moving !== this.view.moving || before.focus !== this.view.focus || before.interacting !== this.view.interacting) this.syncPausedFrames();
    if (before.camera !== this.view.camera || before.focus !== this.view.focus || before.interacting !== this.view.interacting || before.pages !== this.view.pages) this.scheduleLive(before.camera !== this.view.camera ? CAMERA_SETTLE_MS : 0);
  }

  /** Keeps the agent's view of this canvas current (selection, focus, busy, values being tried), without flooding the socket. */
  private publishSoon() {
    if (this.disposed) return;
    if (this.contextTimer) clearTimeout(this.contextTimer);
    this.contextTimer = setTimeout(() => { this.contextTimer = null; this.run({ type: "publish-context" }); }, 100);
  }

  /** Elements are measured at a design's saved settings. While it shows unsaved ones they may be elsewhere, so a comment
   *  put on it then stays at its point and names none. */
  private seenAt(op: Operation): Operation {
    const at = op.type === "addThread" ? op.thread : op.type === "moveThread" ? op : null;
    if (at?.anchor.kind !== "item" || !this.interact.tried(at.anchor.itemId)) return op;
    return op.type === "addThread" ? { ...op, thread: { ...op.thread, piece: null } } : { ...op, piece: null } as Operation;
  }

  private run(e: ReturnType<typeof step>["effects"][number]) {
    const c = this.client;
    switch (e.type) {
      case "capture": try { this.stage?.setPointerCapture(e.pointerId); } catch { /* pointer gone */ } return;
      case "release": try { this.stage?.releasePointerCapture(e.pointerId); } catch { /* pointer gone */ } return;
      case "submit": {
        const op = this.seenAt(e.op), h = c.submit(op, this.filesFor(op)), g = e.endsPreview;
        // Clear the preview after the revision lands (or the op fails), unless a newer gesture has taken over the broadcast.
        if (g) void h.settled().finally(() => { if (this.previewGesture === g) { this.previewGesture = null; c.transient(g, null); } });
        return;
      }
      case "transient":
        this.previewGesture = e.rects ? e.gestureId : null;
        c.transient(e.gestureId, e.rects ? Object.fromEntries(e.rects) : null); return;
      // With nothing to undo, the key does nothing rather than reporting a failure.
      case "undo": if (c.get().history.canUndo) c.undo(); return;
      case "redo": if (c.get().history.canRedo) c.redo(); return;
      case "request-frame":
        if (!this.frameRequested) { this.frameRequested = true; requestAnimationFrame((t) => { this.frameRequested = false; this.dispatch({ type: "tick", now: t }); }); }
        return;
      case "settle-timer":
        if (this.settleTimer) clearTimeout(this.settleTimer);
        this.world?.toggleAttribute("data-moving", true);
        this.settleTimer = setTimeout(() => { this.settleTimer = null; this.world?.removeAttribute("data-moving"); this.dispatch({ type: "camera-settled" }); }, CAMERA_SETTLE_MS);
        return;
      case "blur-active": (document.activeElement as HTMLElement | null)?.blur?.(); this.stage?.focus(); return;
      case "publish-context": {
        const v = this.view, doc = this.doc(), paged = doc.layout !== "canvas";
        // The viewport is always in stored world units: in the grid it is the scroll view the grid returns to.
        const camera = paged && v.pages.view === "grid" && v.pages.restore ? v.pages.restore.camera : v.camera;
        const displayedViewport = viewportWorldRect(camera, v.viewport);
        const viewport = paged && v.pages.view !== "present" ? storedScrollViewport(doc.layout as "slides" | "a4", displayedViewport, v.viewport.width) : displayedViewport;
        c.publishContext({ viewId: this.viewId, focused: v.focus.mode === "focused" ? v.focus.itemId : null, interacting: v.interacting,
          selection: v.selection.kind === "items" ? v.selection.ids : [], viewport,
          busy: v.gesture !== null || v.editing !== null || v.comment.draft !== null || v.comment.parkedDraft !== null || v.comment.composing, activeThread: v.comment.expanded ? v.comment.activeThreadId : null,
          pages: paged ? { view: v.pages.view, page: presentIndex(v, doc) } : null, trying: this.interact.trying() });
        return;
      }
      case "answer-view-command": c.answerViewCommand(e.id, e.outcome); return;
      case "copy-image": this.copyImage(e.itemId); return;
      case "paste-from":
        void c.pasteItems(e.screenId, e.itemIds, e.to).then((o) => {
          if (this.disposed) return;
          if (o.status === "committed") this.dispatch({ type: "command", command: { kind: "select-copies", itemIds: Object.values(o.copied ?? {}) } });
          else this.onNotice?.(o.status === "failed" ? `Couldn’t paste: ${o.error.message}` : "Couldn’t confirm the paste", true);
        }, () => { if (!this.disposed) this.onNotice?.("Couldn’t confirm the paste", true); });
        return;
    }
  }

  private painted: { world: HTMLElement | null; z: number; room: number; tight: boolean; hidden: boolean; compact: boolean; untitled: boolean; hairline: number } | null = null;

  private widest: { items: BaseDoc["items"]; width: number } | null = null;
  private widestItem(): number {
    const { items } = this.doc();
    if (this.widest?.items !== items) this.widest = { items, width: items.reduce((w, it) => Math.max(w, it.width), 0) };
    return this.widest.width;
  }

  /** Camera writes bypass React. */
  paintCamera() {
    const { x, y, z } = this.view.camera;
    const w = this.world;
    if (w) {
      w.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
      const layout = this.doc().layout;
      const scroll = layout !== "canvas" && this.view.pages.view === "scroll";
      const gap = scroll ? scrollRect(layout as "slides" | "a4", 1, this.view.viewport.width) : null;
      const room = gap ? (gap.y - gap.h) * z : 32;
      const tight = scroll && room < 24, hidden = scroll && room < 10, compact = layout === "canvas" && z <= 0.45;
      const untitled = layout === "canvas" && this.widestItem() * z < MIN_TITLE_PX, hairline = hairlineAt(z);
      const prev = this.painted?.world === w ? this.painted : null;
      if (!prev || room !== prev.room) w.style.setProperty("--page-label-gap", `${room}px`);
      if (!prev || tight !== prev.tight) w.toggleAttribute("data-tight-page-labels", tight);
      if (!prev || hidden !== prev.hidden) w.toggleAttribute("data-hidden-page-labels", hidden);
      if (!prev || compact !== prev.compact) w.toggleAttribute("data-compact-frame-titles", compact);
      if (!prev || untitled !== prev.untitled) w.toggleAttribute("data-untitled-frames", untitled);
      if (!prev || hairline !== prev.hairline) w.style.setProperty("--hairline", String(hairline));
      if (!prev || z !== prev.z) { w.style.setProperty("--zoom", String(z)); w.style.setProperty("--inv", String(1 / z)); }
      this.painted = { world: w, z, room, tight, hidden, compact, untitled, hairline };
    }
    if (this.zoomLabel) {
      const text = `${Math.round(z * 100)}%`;
      if (this.zoomLabel.textContent !== text) this.zoomLabel.textContent = text;
    }
    for (const cb of this.paintSubs) cb();
  }

  private onClient() {
    const st = this.client.get();
    if (st.connection === "ready" && this.lastConnection !== "ready") this.run({ type: "publish-context" });
    this.lastConnection = st.connection;
    const rev = st.committed?.revision ?? -1;
    if (rev !== this.lastRevision) {
      this.lastRevision = rev;
      let kept = false;
      for (const it of Object.values(st.committed?.items ?? {})) if (it.kind === "html-snapshot") {
        const prev = this.versions.get(it.id), key = savedKey(it.saved);
        this.versions.set(it.id, it.contentVersion);
        if ((this.savedKeys.get(it.id) ?? "") !== key) { this.savedKeys.set(it.id, key); kept = true; }
        if (prev && prev !== it.contentVersion && this.frames.live.has(it.id)) this.remount(it.id);
      }
      if (kept) this.interact.documentChanged();
      this.dispatch({ type: "document-changed" }); this.scheduleLive(0);
    } else if (st.pending !== this.lastPending) {
      // A dismissed failed create changes no revision, but its card must close.
      this.dispatch({ type: "document-changed" });
    }
    this.lastPending = st.pending;
    this.followTarget(st);
    this.releaseDropped();
    this.uiVersion++; this.emit();
  }

  /** While following, tells the engine where the followed participant works now, once per change. */
  private followTarget(st: ScreenState) {
    const id = this.view.following;
    if (!id) { this.followKey = null; return; }
    const p = st.roster.find((x) => x.id === id);
    const a = p ? anchorOf(p, new Map(this.doc().items.map((it) => [it.id, it]))) : null;
    const key = a ? `${a.key}:${a.rect.x},${a.rect.y},${a.rect.w},${a.rect.h}` : null;
    if (key === this.followKey) return;
    this.followKey = key;
    if (a) this.dispatch({ type: "follow-target", id, rect: a.rect });
  }

  private emit() { for (const s of this.subs) s(); }

  setTheme(theme: "light" | "dark") {
    // Swap with transitions off, or every color transition fires at once and the chrome smears through the change.
    const still = document.createElement("style");
    still.textContent = "*, *::before, *::after { transition: none !important; }";
    document.head.append(still);
    document.documentElement.dataset.theme = theme;
    void getComputedStyle(document.documentElement).color;
    requestAnimationFrame(() => requestAnimationFrame(() => still.remove()));
    safeStore.set("screens.theme", theme); this.dispatch({ type: "theme", theme });
  }

  // ── Live frames ──

  private scheduleLive(delay: number, admissionRetry = false) {
    if (this.disposed) return;
    opening?.mark("admission.scheduled", { delay });
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveRetryAt = admissionRetry ? performance.now() + delay : null;
    this.liveTimer = setTimeout(() => { this.liveTimer = null; this.liveRetryAt = null; this.recomputeLive(); }, delay);
  }

  /** True while a timer or animation frame this runtime scheduled has yet to fire. */
  timersPending(): boolean { return !!(this.liveTimer || this.contextTimer || this.settleTimer || this.frameRequested || this.reading); }

  recomputeLive() {
    if (this.disposed) return;
    const start = opening?.now();
    const v = this.view;
    const r = rankLiveFrames({ items: this.doc().items, camera: v.camera, viewport: v.viewport, dpr: v.dpr, pointer: v.pointer,
      previous: this.frames.live, interacting: v.interacting, focused: v.focus.mode === "focused" ? v.focus.itemId : null, presenting: v.pages.view === "present" });
    const same = r.live.size === this.frames.live.size && [...r.live].every((id) => this.frames.live.has(id));
    if (!same) {
      const load = new Map(this.frames.load), gen = new Map(this.frames.gen);
      for (const id of r.live) if (!this.frames.live.has(id)) { load.set(id, "loading"); gen.set(id, (gen.get(id) ?? 0) + 1); this.interact.mounting(id); }
      for (const id of this.frames.live) if (!r.live.has(id)) { load.delete(id); this.hostElements.delete(id); this.pausedFrames.delete(id); }
      this.frames = { live: r.live, load, gen };
      this.uiVersion++; this.emit();
    }
    opening?.duration("admission", start, { live: r.live.size, retryAfterMs: r.retryAfterMs, ids: [...r.live] });
    if (r.retryAfterMs) this.scheduleLive(r.retryAfterMs, true);
  }

  /** Content changed under a live frame: remount with a new generation. */
  remount(itemId: ItemId) {
    if (this.hostElements.get(itemId) === document.activeElement) this.refocus = itemId;
    const gen = new Map(this.frames.gen); gen.set(itemId, (gen.get(itemId) ?? 0) + 1);
    const load = new Map(this.frames.load); load.set(itemId, "loading");
    this.pausedFrames.delete(itemId); this.interact.mounting(itemId);
    this.frames = { ...this.frames, gen, load }; this.uiVersion++; this.emit();
  }

  attachHost(itemId: ItemId, gen: number, el: HTMLIFrameElement | null) {
    if (!el) return;
    if (opening && this.hostElements.get(itemId) !== el) {
      opening.mark("frame.attached", { itemId, gen });
      if (el.hasAttribute("srcdoc")) opening.mark("srcdoc.committed", { itemId, gen });
    }
    this.hostElements.set(itemId, el);
    if (el.contentWindow) this.hostWindows.set(el.contentWindow, { itemId, gen });
  }

  itemForActiveFrame(): ItemId | null {
    const a = document.activeElement;
    for (const [id, el] of this.hostElements) if (el === a) return id;
    return null;
  }

  private onMessage = (e: MessageEvent) => {
    const fa = this.client.get().frameAccess;
    if (!fa || e.origin !== (this.client.transportKind === "app" ? "null" : fa.origin) || !e.source) return;
    const host = this.hostWindows.get(e.source as Window);
    const d = e.data as { itemId?: string; kind?: string; gen?: string; x?: number; y?: number; dx?: number; dy?: number; pinch?: boolean; pid?: string | null; w?: number; h?: number } & Record<string, unknown>;
    const tile = this.tileWindows.get(e.source as Window);
    if (tile && d && typeof d === "object" && !Array.isArray(d) && !("itemId" in d) && (this.client.transportKind === "app" ? !("gen" in d) : d.gen === String(tile.gen))) {
      const w = e.source as Window; this.interact.tileMessage(tile.key, d, (m) => this.toWindow(w, tile.gen, m)); return;
    }
    if (!host || !d || typeof d !== "object" || Array.isArray(d) || !this.frames.live.has(host.itemId)
      || this.hostElements.get(host.itemId)?.contentWindow !== e.source || this.frames.gen.get(host.itemId) !== host.gen) return;
    // A direct srcdoc child cannot choose an item or generation. Browser host envelopes carry only their generation.
    if ("itemId" in d || (this.client.transportKind === "app" ? "gen" in d : d.gen !== String(host.gen))) return;
    if (d.kind === "error") d.kind = "failed";
    if (d.kind === "ready" || d.kind === "failed") {
      const becameReady = d.kind === "ready" && this.frames.load.get(host.itemId) === "loading";
      opening?.mark(`frame.${d.kind}`, { itemId: host.itemId, gen: host.gen });
      const load = new Map(this.frames.load); load.set(host.itemId, d.kind === "ready" ? "ready" : "failed");
      this.frames = { ...this.frames, load }; this.uiVersion++; this.emit();
      if (d.kind === "ready") { this.syncPausedFrames(); this.interact.mounted(host.itemId); }
      if (this.refocus === host.itemId) { this.refocus = null; if (d.kind === "ready") { this.hostElements.get(host.itemId)?.focus({ preventScroll: true }); this.toPage(host.itemId, { kind: "focus" }); } }
      // Advance only a pending admission retry. Camera settlement and view commands keep their own timers.
      // Waiting for the current batch avoids piling asset preparation onto frames that are still loading.
      if (becameReady && this.liveTimer && this.liveRetryAt !== null && this.liveRetryAt - performance.now() > READY_RETRY_MS
        && [...this.frames.live].every((id) => this.frames.load.get(id) === "ready")) this.scheduleLive(READY_RETRY_MS);
      return;
    }
    if (d.kind === "kit") { this.interact.message(host.itemId, d.m); return; }
    const pid = typeof d.pid === "string" && /^[a-z][a-z0-9-]{0,23}$/.test(d.pid) ? d.pid : null;
    const emit = (ev: PieceEvent) => { for (const s of this.pieceSubs) s(ev); };
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0), str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
    const part = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    if (d.kind === "rect") {
      emit({ itemId: host.itemId, kind: "rect", box: pid === null ? null : { pid, x: num(d.x), y: num(d.y), w: num(d.w), h: num(d.h), size: num(d.size), weight: num(d.weight), italic: d.italic === true,
        align: str(d.align, 16), color: str(d.color, 64), fill: str(d.fill, 64), font: str(d.font, 200), fit: str(d.fit, 16), free: d.free === true,
        fonts: Array.isArray(d.fonts) ? d.fonts.slice(0, 12).map((f) => str(f, 64)).filter(Boolean) : [] } });
      return;
    }
    const using = this.view.interacting === host.itemId || (this.view.focus.mode === "focused" && this.view.focus.itemId === host.itemId);
    // Mod+D, Mod+C and a right-click inside a page the person is using act on its object, never on another.
    if (d.kind === "duplicate" || d.kind === "copy" || d.kind === "menu") {
      const ids = this.view.selection.kind === "items" ? this.view.selection.ids : [];
      if (!using || ids.length !== 1 || ids[0] !== host.itemId) return;
      if (d.kind === "duplicate") this.dispatch({ type: "command", command: { kind: "duplicate" } });
      // Raises a copy event here, which fills the clipboard. The person's key press in the page allows it.
      else if (d.kind === "copy") { this.stage?.focus({ preventScroll: true }); document.execCommand("copy"); }
      else {
        const it = this.doc().byId.get(host.itemId), box = this.stage?.getBoundingClientRect(), c = this.view.camera;
        if (it && box) this.onMenu?.({ kind: "item", itemId: host.itemId, part: "surface" }, { x: box.left + c.x + (it.x + num(d.x)) * c.z, y: box.top + c.y + (it.y + num(d.y)) * c.z });
      }
      return;
    }
    // Undo and redo pressed inside a page the person is editing. The page can ask for nothing else from history.
    if (d.kind === "history") { if (using) this.dispatch({ type: "command", command: { kind: d.redo === true ? "redo" : "undo" } }); return; }
    if (d.kind === "dbl") { if (pid) emit({ itemId: host.itemId, kind: "dbl", pid }); return; }
    if (d.kind === "text") { if (pid) emit({ itemId: host.itemId, kind: "text", pid, text: typeof d.text === "string" ? d.text.slice(0, 20000) : null }); return; }
    const pids = (v: unknown) => (Array.isArray(v) ? v.slice(0, 50).filter((x): x is string => typeof x === "string" && /^[a-z][a-z0-9-]{0,23}$/.test(x)) : []);
    if (d.kind === "select") { emit({ itemId: host.itemId, kind: "select", pids: pids(d.pids) }); return; }
    if (d.kind === "move") {
      const items = (Array.isArray(d.items) ? d.items.slice(0, 50) : []).flatMap((m: Record<string, unknown> | null): PieceMove[] => {
        const id = m && pids([m.pid])[0];
        return id ? [{ pid: id, rel: m.rel === true, x: part(m.x), y: part(m.y), w: part(m.w), h: part(m.h) }] : [];
      });
      if (items.length) emit({ itemId: host.itemId, kind: "move", items });
      return;
    }
    if (d.kind === "pointer") emit({ itemId: host.itemId, kind: "click", pid, shift: d.shift === true });
    if (d.kind === "pointer") this.dispatch({ type: "bridge", itemId: host.itemId, msg: { kind: "pointer", x: Number(d.x), y: Number(d.y) } });
    else if (d.kind === "zoom") this.dispatch({ type: "bridge", itemId: host.itemId, msg: { kind: "zoom", x: Number(d.x), y: Number(d.y), dy: Number(d.dy), pinch: d.pinch === true } });
    else if (d.kind === "pan") this.dispatch({ type: "bridge", itemId: host.itemId, msg: { kind: "pan", dx: Number(d.dx) || 0, dy: Number(d.dy) || 0 } });
    else if (d.kind === "escape") this.dispatch({ type: "bridge", itemId: host.itemId, msg: { kind: "escape" } });
    else if (d.kind === "shift") this.dispatch({ type: "bridge", itemId: host.itemId, msg: { kind: "shift", down: d.down === true } });
    else if (d.kind === "space") this.dispatch({ type: "bridge", itemId: host.itemId, msg: { kind: "space", down: d.down === true } });
    // A tool key pressed in a page on the canvas. In focus only Interact, so someone editing the page can go on to use it. The canvas takes the keyboard back, so the next key reaches it too.
    else if (d.kind === "tool" && (this.view.focus.mode === "none" ? this.view.interacting === host.itemId : d.key === "i" && this.view.focus.itemId === host.itemId)) {
      const tool = TOOLS.find((t) => t.key === d.key);
      if (tool) { this.stage?.focus({ preventScroll: true }); this.dispatch({ type: "command", command: { kind: "select-tool", tool: tool.id } }); }
    }
  };
}

/** Below this width on screen a frame title shows no more than an ellipsis. */
const MIN_TITLE_PX = 40;

/** The world width of a one-pixel frame outline, in steps of a quarter octave. It stays within 10% of a pixel, and a zoom
 *  repaints every frame's outline only when it crosses a step, not on each frame of the gesture. */
const hairlineAt = (z: number): number => 2 ** (Math.round(-Math.log2(z) * 4) / 4);

export function hitTargetOf(el: EventTarget | null): HitTarget | "excluded" {
  const node = el instanceof Element ? el : null;
  if (!node) return { kind: "background" };
  if (node.closest(".chrome, button, input, textarea, select, a, [contenteditable], .toast")) return "excluded";
  const hit = node.closest("[data-hit]")?.getAttribute("data-hit") ?? "bg";
  const [kind, id, part] = hit.split(":");
  if (kind === "item" && id) return { kind: "item", itemId: id, part: part === "title" ? "title" : "surface" };
  if (kind === "stroke" && id) return { kind: "stroke", strokeId: id };
  if (kind === "thread" && id) return { kind: "thread", threadId: id };
  if (kind === "handle" && id && (HANDLES as readonly string[]).includes(id)) return { kind: "handle", handle: id as Handle };
  return { kind: "background" };
}

/** A focused control that handles Space, Enter, Tab and the arrows itself. */
export function isControl(t: EventTarget | null): boolean {
  const el = t instanceof Element ? t : null;
  return !!el && !el.classList.contains("screens-stage") && !!el.closest("button, a[href], [role='button'], summary");
}

export function isEditable(t: EventTarget | null): boolean {
  const el = t instanceof Element ? t : null;
  return !!el && (!!el.closest("input, textarea, select, [contenteditable=''], [contenteditable='true'], .menu"));
}

const COPIED_MS = 1400, COPY_NOTICE_MS = 4000;

/** A shutter flash on the frame, then a picture of it shrinks along a short arc into the Copy as image button. */
function flyToButton(surface: HTMLElement | null): void {
  const button = document.querySelector<HTMLElement>("[data-copy-image]");
  if (!surface || !button) return;
  const from = surface.getBoundingClientRect(), to = button.getBoundingClientRect();
  // Only the part of the frame on screen takes off, so a frame larger than the window still flies from where it is seen.
  const x0 = Math.max(from.left, 0), y0 = Math.max(from.top, 0), x1 = Math.min(from.right, innerWidth), y1 = Math.min(from.bottom, innerHeight);
  if (x1 <= x0 || y1 <= y0) return;
  const w = x1 - x0, h = y1 - y0;

  const flash = document.createElement("div");
  flash.className = "copy-flash";
  surface.append(flash);
  flash.animate([{ opacity: 0.55 }, { opacity: 0 }], { duration: 260, easing: "ease-out" }).finished.finally(() => flash.remove());

  const ghost = document.createElement("div");
  ghost.className = "copy-ghost";
  const img = surface.querySelector("img");
  let decoded: Promise<unknown> = Promise.resolve();
  if (img?.src) {
    const pic = img.cloneNode() as HTMLImageElement;
    pic.removeAttribute("style");
    // Keep the frame's own crop: the visible part sits where it sits in the frame.
    Object.assign(pic.style, { left: `${from.left - x0}px`, top: `${from.top - y0}px`, width: `${from.width}px`, height: `${from.height}px` });
    ghost.append(pic);
    // A fresh copy of a decoded image still decodes again: fly once it can paint, so the card never starts blank.
    decoded = Promise.race([pic.decode().catch(() => {}), new Promise((r) => setTimeout(r, 120))]);
  }
  Object.assign(ghost.style, { left: `${x0}px`, top: `${y0}px`, width: `${w}px`, height: `${h}px`, visibility: "hidden" });
  document.body.append(ghost);
  void decoded.then(() => { ghost.style.visibility = ""; fly(ghost, button, x0, y0, w, h, to); });
}

function fly(ghost: HTMLElement, button: HTMLElement, x0: number, y0: number, w: number, h: number, to: DOMRect): void {
  // Lands as a small card the button's size across its longest side, then sinks into it.
  const k = Math.min(1, (to.width * 1.6) / Math.max(w, h));
  const dx = to.left + to.width / 2 - (x0 + w / 2), dy = to.top + to.height / 2 - (y0 + h / 2);
  // The midpoint bows sideways off the straight line, so the path reads as a toss rather than a slide.
  const len = Math.hypot(dx, dy) || 1, bow = Math.min(60, len * 0.12) * (dx < 0 ? -1 : 1), mx = dx * 0.55 - (dy / len) * bow, my = dy * 0.55 + (dx / len) * bow;
  ghost.animate([
    { transform: "translate(0, 0) scale(1)", borderRadius: "0px", opacity: 1, offset: 0 },
    { transform: "translate(0, 0) scale(0.94)", borderRadius: "6px", opacity: 1, offset: 0.18, easing: "cubic-bezier(.5, 0, .2, 1)" },
    { transform: `translate(${mx}px, ${my}px) scale(${Math.max(k, 0.35 * (1 + k))})`, offset: 0.62 },
    { transform: `translate(${dx}px, ${dy}px) scale(${k})`, borderRadius: `${8 / k}px`, opacity: 1, offset: 0.9 },
    { transform: `translate(${dx}px, ${dy}px) scale(${k * 0.6})`, borderRadius: `${8 / k}px`, opacity: 0, offset: 1 },
  ], { duration: 620, easing: "linear", fill: "forwards" }).finished.finally(() => ghost.remove());
  button.animate([{ transform: "scale(1)" }, { transform: "scale(1)", offset: 0.85 }, { transform: "scale(0.86)", offset: 0.93 }, { transform: "scale(1)" }], { duration: 760, easing: "ease-out" });
}
