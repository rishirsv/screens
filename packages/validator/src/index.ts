// Validation worker: test-loads a snapshot exactly as the canvas would, records what went wrong, and captures a poster.
// It commits nothing. Only the service imports it.
//
// embedder page (synthetic canvas origin)                      stands in for the canvas: waits for the bridge's ready
//  └─ host page (synthetic frame origin, hostResponse())        the same body and CSP header the frame server sends
//       └─ snapshot iframe, sandbox="allow-scripts", srcdoc     the same inlineBundle() child
//
// Every request is answered by route interception, so neither real server sees validator traffic and uncommitted
// content needs no capability. Anything else a page asks for is refused and reported.

import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from "playwright-core";
import { NOTHING_DECLARED, declare, fitSaved, mergeSaved, pathValueError, type AssetManifest, type ControlValues, type Declared, type Rect, type SavedControls, type SnapshotWarning } from "@screens/core";
import { runSteps, type TryReport, type TryStep } from "./try.ts";
export { TRY_LOOKS_MAX, TRY_STEPS_MAX, type TryStep } from "./try.ts";
import { HOST_CSP, hostResponse, inlineBundle, withSaved } from "@screens/frames";

export interface PageSource {
  readonly entry: string;
  readonly manifest: AssetManifest;
  readonly read: (hash: string) => Uint8Array | null;
  /** Control values the page opens with. */
  readonly saved?: SavedControls;
}
export interface PageToCheck extends PageSource {
  /** CSS pixels: the item's size, so the poster matches the frame it covers. */
  readonly width: number;
  readonly height: number;
  /** Piece ids: crop the poster to their union, in CSS pixels of the page. Pieces that are missing or hidden are skipped. */
  readonly clip?: readonly string[];
  /** The poster's pixel cap, when it differs from POSTER_MAX_PIXELS (a slide's poster is full resolution). */
  readonly posterPixels?: number;
  /** A sharp PNG at this many device pixels per CSS pixel (capped by STILL_MAX_PIXELS), instead of the small JPEG poster. */
  readonly still?: number;
}
/** rect is the cropped region in CSS pixels when clip was asked for and found. */
export interface PosterImage { readonly bytes: Uint8Array; readonly mediaType: "image/jpeg" | "image/png"; readonly width: number; readonly height: number; readonly rect?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number } }

/** One overview image composed from stored pictures. Positions are output pixels; images are fetched with read. */
export interface MontageToDraw {
  readonly width: number;
  readonly height: number;
  /** Back to front. fit as the canvas draws it: cover is anchored top left, contain is centered. */
  readonly images: readonly { readonly x: number; readonly y: number; readonly w: number; readonly h: number; readonly hash: string | null; readonly mediaType: string; readonly fit: "fill" | "cover" | "contain" }[];
  /** Titles, drawn above their image: x/y is the image's top left, w the width the text may take. */
  readonly labels: readonly { readonly x: number; readonly y: number; readonly w: number; readonly text: string }[];
  /** An SVG drawn over the images at the output size: the strokes. */
  readonly svg: string;
  readonly read: (hash: string) => Uint8Array | null;
}

/** Pages of one size, printed in order. width and height are CSS pixels. */
export interface PdfToPrint { readonly title: string; readonly width: number; readonly height: number; readonly pages: readonly PageSource[] }
/** page: the index of the page that failed, or null when the whole print did. reason reads after the page's title. */
export type PdfResult = { readonly status: "printed"; readonly bytes: Uint8Array } | { readonly status: "failed"; readonly page: number | null; readonly reason: string };

/** Only "not-loaded" refuses a save. A loaded check without a poster carries a "poster" warning. */
export type Check =
  | { readonly status: "loaded"; readonly poster: PosterImage | null; readonly warnings: readonly SnapshotWarning[];
      /** What the page declared for a person to try, and the saved values and state it no longer takes. */
      readonly declared: Declared; readonly dropped: readonly string[];
      /** data-pid → its box in fractions of the page's size, 0 by 0 when it is not showing. null when the page did not answer. */
      readonly boxes: ReadonlyMap<string, Rect> | null }
  | { readonly status: "not-loaded"; readonly reason: string; readonly warnings: readonly SnapshotWarning[] }
  | { readonly status: "unchecked"; readonly warnings: readonly SnapshotWarning[] };

/** What one try of a design found. steps ends at the first that failed. */
export type TryResult = { readonly status: "ran"; readonly errors: readonly string[] } & TryReport
  | { readonly status: "unavailable"; readonly reason: string } | { readonly status: "failed"; readonly reason: string };
export interface DesignToTry extends PageSource { readonly width: number; readonly height: number; readonly values?: ControlValues; readonly steps: readonly TryStep[] }

export interface Validator {
  /** Never throws for page faults: those are a Check. Safe to call concurrently. */
  check(page: PageToCheck): Promise<Check>;
  /** Opens a fresh copy, uses it as the steps say, and reports. Saves nothing. */
  tryDesign(d: DesignToTry): Promise<TryResult>;
  /** A JPEG of a still image fit within edge×edge, decoded in the shared Chrome. null when Chrome is unavailable or the image will not decode. */
  thumbnail(bytes: Uint8Array, mediaType: string, size: { readonly width: number; readonly height: number }, edge: number): Promise<Uint8Array | null>;
  /** A still image as a PNG with every pixel and its transparency kept, upright as its orientation says. null when Chrome is
   *  unavailable, the image will not decode, or it is larger than a browser canvas. */
  toPng(bytes: Uint8Array, mediaType: string): Promise<Uint8Array | null>;
  /** A JPEG of the montage, drawn in the shared Chrome. null when Chrome is unavailable. */
  montage(m: MontageToDraw): Promise<Uint8Array | null>;
  /** One PDF page per page, with text and shapes kept as vectors. Never throws for page faults. */
  pdf(d: PdfToPrint): Promise<PdfResult>;
  /** Closes the shared browser. */
  close(): Promise<void>;
}

// Starting values, not measured budgets.
const LOAD_TIMEOUT_MS = 5000, SETTLE_MS = 500, POSTER_TIMEOUT_MS = 2000, STILL_TIMEOUT_MS = 5000, CLOSE_TIMEOUT_MS = 2000, IDLE_CLOSE_MS = 5 * 60_000, MAX_PARALLEL = 4;
const POSTER_MAX_PIXELS = 500_000, STILL_MAX_PIXELS = 24_000_000, STILL_SIDE_MAX = 16_384, JPEG_QUALITY = 80, VIEWPORT_MAX = 4096, WARNINGS_MAX = 10, MESSAGE_MAX = 200;
const MONTAGE_QUALITY = 70, CONVERT_TIMEOUT_MS = 30_000;
/** Added to LOAD_TIMEOUT_MS and PDF_TIMEOUT_MS for each page. Starting values. */
const PDF_TIMEOUT_MS = 30_000, PDF_PAGE_MS = 1000;
const CANVAS = "http://canvas.screens.localhost", FRAMES = "http://frames.screens.localhost", MONTAGE = "http://montage.screens.localhost", PRINT = "http://print.screens.localhost";
const GEN = "1";

/** The canvas side of the bridge (runtime.ts onMessage): only the host window, from the frame origin, for this generation. */
const EMBEDDER = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}iframe{display:block;border:0;width:100%;height:100%}</style></head>
<body><iframe id="h" src="${FRAMES}/host?gen=${GEN}"></iframe><script>addEventListener("message",(e)=>{const d=e.data;
if(e.origin!=="${FRAMES}"||e.source!==h.contentWindow||!d||d.gen!=="${GEN}")return;if(d.kind==="ready")window.__screensNotifyReady?.();else if(d.kind==="kit")window.__screensKit?.(d.m);});</script></body></html>`;

/** Chrome's console text for a request the CSP refused (Chrome 156: "Connecting to 'URL' violates the following
 *  Content Security Policy directive"; a self-navigation reads "Framing 'URL' violates …"). */
const CSP_REFUSAL = /'([^']+)' violates the following Content Security Policy/;

/** `browser` is "chrome", "chromium" or an executable path, as screens-cli takes it. */
export function createValidator(o: { readonly browser?: string; readonly refuseLaunch?: () => boolean } = {}): Validator {
  const sel = o.browser ?? process.env.SCREENS_BROWSER ?? (process.platform === "darwin" ? "chrome" : "chromium");
  let launching: Promise<Browser> | null = null;
  let running = 0, idle: NodeJS.Timeout | null = null, doomed = false;
  const queue: (() => void)[] = [];

  const browser = async (): Promise<Browser | string> => {
    if (o.refuseLaunch?.()) return "injected launch failure";
    // A failed launch is not remembered: installing Chrome fixes the next check with no restart.
    launching ??= chromium.launch({ ...(sel === "chrome" ? { channel: "chrome" } : sel === "chromium" ? {} : { executablePath: sel }), headless: true, timeout: 10_000 })
      .then((b) => { b.on("disconnected", () => { if (launching && b === current) { launching = null; pool.length = 0; } }); current = b; return b; });
    try { return await launching; } catch (e) { launching = null; return (e as Error).message.split("\n")[0]!; }
  };
  let current: Browser | null = null;
  const pool: CheckSlot[] = [];
  const retire = async () => { pool.length = 0; const b = current; current = null; launching = null; doomed = false; await b?.close().catch(() => {}); };
  /** A context that would not close: retire the browser once no other check is using it. */
  const doom = async () => { doomed = true; if (running <= 1) await retire(); };

  const slot = async () => {
    if (idle) { clearTimeout(idle); idle = null; }
    if (running >= MAX_PARALLEL) await new Promise<void>((r) => queue.push(r));
    running++;
  };
  const release = () => {
    running--;
    const next = queue.shift(); if (next) { next(); return; }
    if (running === 0) { if (doomed) { void retire(); return; } idle = setTimeout(() => void retire(), IDLE_CLOSE_MS); idle.unref(); }
  };

  return {
    async check(page) {
      const warnings = collector();
      // Take a slot before inlining, so queued checks hold only their inputs, not built pages.
      await slot();
      try {
        let child: string;
        try {
          const r = inlineBundle(page.entry, page.manifest, page.read);
          // An unresolved network reference is the same blocked request the page will make: one warning for both.
          for (const d of r.diagnostics) { const net = /^network reference left unresolved: (.*)$/.exec(d); warnings.add(net ? "network" : "bundle", net ? `blocked request to ${net[1]}` : d); }
          child = withSaved(r.html, page.saved);
        } catch (e) { return { status: "not-loaded", reason: `could not build the page: ${(e as Error).message}`, warnings: warnings.list() }; }
        const b = await browser();
        if (typeof b === "string") {
          warnings.add("unchecked", `Chrome is not available, so this snapshot was saved without a load check or poster (${b})`);
          return { status: "unchecked", warnings: warnings.list() };
        }
        return await checkOnce(b, pool, () => doomed, page, child, warnings, doom);
      } finally { release(); }
    },
    async tryDesign(d) {
      const warnings = collector();
      await slot();
      let s: CheckSlot | null = null;
      try {
        let child: string;
        try { child = withSaved(inlineBundle(d.entry, d.manifest, d.read).html, d.values ? mergeSaved(d.saved, d.values) : d.saved); }
        catch (e) { return { status: "failed", reason: `could not build the page: ${(e as Error).message}` }; }
        const b = await browser(); if (typeof b === "string") return { status: "unavailable", reason: `Chrome is not available (${b})` };
        const w = clamp(d.width), h = clamp(d.height);
        // Motion runs here as it does for a person, so the context is not one of the check's.
        s = await openSlot(b, true);
        const slotNow = s, p = s.page, active: ActiveCheck = { child, warnings, crashed: false, declared: NOTHING_DECLARED, onReady: null };
        const ready = new Promise<void>((r) => { active.onReady = r; });
        s.active = active;
        await p.setViewportSize({ width: w, height: h });
        const loaded = await within(LOAD_TIMEOUT_MS, p.goto(`${CANVAS}/`, { waitUntil: "commit", timeout: LOAD_TIMEOUT_MS }).then(() => ready).then(() => true).catch(() => false));
        const frame = p.frames().find((f) => f.parentFrame()?.parentFrame() === p.mainFrame());
        if (!loaded || active.crashed || !frame) return { status: "failed", reason: active.crashed ? "the page crashed while loading" : `the page did not finish loading within ${LOAD_TIMEOUT_MS / 1000} s` };
        for (const [path, v] of Object.entries(d.values ?? {})) { const bad = pathValueError(active.declared, path, v); if (bad) return { status: "failed", reason: bad }; }
        const post = (kind: string, m: Record<string, unknown>) => p.evaluate(({ to, message }) => (document.getElementById("h") as HTMLIFrameElement).contentWindow!.postMessage(message, to), { to: FRAMES, message: { kind, gen: GEN, ...m } });
        const tell = (m: Record<string, unknown>) => post("kit", { m });
        // The design is in a person's hands from here: it has all input, and an opening timeline plays.
        await post("interact", { on: true }); await tell({ k: "enter" }); await p.waitForTimeout(50);
        const report = async () => { const got = new Promise<{ values: ControlValues; state: string | null }>((r) => { slotNow.onReport = r; }); await tell({ k: "report" }); return (await within(1000, got)) || null; };
        const r = await runSteps({ page: p, cdp: s.cdp, frame, declared: active.declared, width: w, height: h, tell, report }, d.steps);
        return { status: "ran", ...r, errors: warnings.list().map((x) => `${x.code}: ${x.message}`) };
      } catch (e) { return { status: "failed", reason: (e as Error).message.split("\n")[0]! }; }
      finally {
        if (s && !(await within(CLOSE_TIMEOUT_MS, s.ctx.close().then(() => true).catch(() => true)))) await doom();
        release();
      }
    },
    async thumbnail(bytes, mediaType, size, edge) {
      await slot();
      try {
        const b = await browser(); if (typeof b === "string") return null;
        const k = Math.min(1, edge / Math.max(size.width, size.height));
        const w = Math.max(1, Math.round(size.width * k)), h = Math.max(1, Math.round(size.height * k));
        let ctx: BrowserContext | null = null;
        try {
          ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1, serviceWorkers: "block", javaScriptEnabled: true });
          await ctx.route("**/*", (r) => r.abort());
          const p = await ctx.newPage();
          const src = `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
          await p.setContent(`<!doctype html><style>html,body{margin:0;background:#eaeaee}img{display:block;width:${w}px;height:${h}px;object-fit:contain}</style><img id="i">`, { timeout: POSTER_TIMEOUT_MS });
          const ok = await p.evaluate((u) => new Promise<boolean>((res) => { const i = document.getElementById("i") as HTMLImageElement; i.onload = () => i.decode().then(() => res(true), () => res(false)); i.onerror = () => res(false); i.src = u; }), src);
          if (!ok) return null;
          return await p.screenshot({ type: "jpeg", quality: JPEG_QUALITY, timeout: POSTER_TIMEOUT_MS });
        } catch { return null; }
        finally { if (ctx && !(await within(CLOSE_TIMEOUT_MS, ctx.close().then(() => true).catch(() => true)))) await doom(); }
      } finally { release(); }
    },
    async toPng(bytes, mediaType) {
      await slot();
      try {
        const b = await browser(); if (typeof b === "string") return null;
        let ctx: BrowserContext | null = null;
        try {
          ctx = await b.newContext({ serviceWorkers: "block" });
          await ctx.route("**/*", (r) => r.abort());
          const p = await ctx.newPage();
          const png = await within(CONVERT_TIMEOUT_MS, p.evaluate(async ({ b64, type }) => {
            const bmp = await createImageBitmap(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type }));
            const c = new OffscreenCanvas(bmp.width, bmp.height);
            c.getContext("2d")!.drawImage(bmp, 0, 0); bmp.close();
            const blob = await c.convertToBlob({ type: "image/png" });
            return new Promise<string>((res, rej) => { const f = new FileReader(); f.onload = () => res(String(f.result).split(",")[1]!); f.onerror = () => rej(f.error); f.readAsDataURL(blob); });
          }, { b64: Buffer.from(bytes).toString("base64"), type: mediaType }));
          return png ? Buffer.from(png, "base64") : null;
        } catch { return null; }
        finally { if (ctx && !(await within(CLOSE_TIMEOUT_MS, ctx.close().then(() => true).catch(() => true)))) await doom(); }
      } finally { release(); }
    },
    async montage(m) {
      await slot();
      try {
        const b = await browser(); if (typeof b === "string") return null;
        let ctx: BrowserContext | null = null;
        try {
          ctx = await b.newContext({ viewport: { width: m.width, height: m.height }, deviceScaleFactor: 1, serviceWorkers: "block", javaScriptEnabled: true });
          // Pictures come from storage by hash; the page asks for nothing else.
          await ctx.route("**/*", (r) => {
            const u = r.request().url();
            if (u === `${MONTAGE}/`) return r.fulfill({ contentType: "text/html; charset=utf-8", body: montagePage(m) });
            const hit = u.startsWith(`${MONTAGE}/c/`) ? m.images.find((i) => i.hash && u === `${MONTAGE}/c/${i.hash}`) : undefined;
            const bytes = hit?.hash ? m.read(hit.hash) : null;
            return bytes ? r.fulfill({ contentType: hit!.mediaType, body: Buffer.from(bytes) }) : r.abort();
          });
          const p = await ctx.newPage();
          await p.goto(`${MONTAGE}/`, { waitUntil: "load", timeout: LOAD_TIMEOUT_MS });
          await within(SETTLE_MS, p.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))).then(() => undefined)));
          return await p.screenshot({ type: "jpeg", quality: MONTAGE_QUALITY, timeout: STILL_TIMEOUT_MS });
        } catch { return null; }
        finally { if (ctx && !(await within(CLOSE_TIMEOUT_MS, ctx.close().then(() => true).catch(() => true)))) await doom(); }
      } finally { release(); }
    },
    async pdf(d) {
      await slot();
      try {
        const children: string[] = [];
        for (const [i, p] of d.pages.entries()) {
          try { children.push(withSaved(inlineBundle(p.entry, p.manifest, p.read).html, p.saved)); }
          catch (e) { return { status: "failed", page: i, reason: `could not be built (${(e as Error).message})` }; }
        }
        const b = await browser(); if (typeof b === "string") return { status: "failed", page: null, reason: "Chrome is not available" };
        let ctx: BrowserContext | null = null;
        try {
          ctx = await b.newContext({ viewport: { width: d.width, height: d.height }, serviceWorkers: "block", acceptDownloads: false, reducedMotion: "reduce" });
          await ctx.route("**/*", (r) => r.request().url() === `${PRINT}/`
            ? r.fulfill({ headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": HOST_CSP("'none'") }, body: printPage(d, children) })
            : r.fulfill({ status: 204 }));
          const p = await ctx.newPage();
          const loadMs = LOAD_TIMEOUT_MS + PDF_PAGE_MS * children.length;
          await p.goto(`${PRINT}/`, { waitUntil: "commit", timeout: loadMs });
          await p.waitForFunction((n) => (window as unknown as { ready?: Set<number> }).ready?.size === n, children.length, { timeout: loadMs }).catch(() => {});
          const missing = await p.evaluate((n) => { const ready = (window as unknown as { ready?: Set<number> }).ready; for (let i = 0; i < n; i++) if (!ready?.has(i)) return i; return null; }, children.length);
          if (missing !== null) return { status: "failed", page: missing, reason: "did not finish loading" };
          const frames = p.mainFrame().childFrames();
          await within(SETTLE_MS, Promise.all(frames.map((f) => f.evaluate(() => document.fonts.ready.then(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))).catch(() => {}))));
          await Promise.all(frames.map((f) => f.evaluate(keepBackground)));
          // The page's own screen styles, as the canvas shows it, not its print styles.
          await p.emulateMedia({ media: "screen" });
          await p.evaluate(() => document.body.classList.add("print"));
          const bytes = await within(PDF_TIMEOUT_MS + PDF_PAGE_MS * children.length, p.pdf({ printBackground: true, preferCSSPageSize: true }));
          return bytes ? { status: "printed", bytes } : { status: "failed", page: null, reason: "printing took too long" };
        } catch (e) { return { status: "failed", page: null, reason: (e as Error).message.split("\n")[0]! }; }
        finally { if (ctx && !(await within(CLOSE_TIMEOUT_MS, ctx.close().then(() => true).catch(() => true)))) await doom(); }
      } finally { release(); }
    },
    async close() { if (idle) clearTimeout(idle); await retire(); },
  };
}

interface ActiveCheck {
  readonly child: string;
  readonly warnings: Warnings;
  crashed: boolean;
  declared: Declared;
  onReady: (() => void) | null;
}

interface CheckSlot {
  readonly ctx: BrowserContext;
  readonly page: Page;
  readonly cdp: CDPSession;
  active: ActiveCheck | null;
  /** Waits for the control values a try asked the page for. */
  onReport: ((r: { values: ControlValues; state: string | null }) => void) | null;
  w: number;
  h: number;
}

async function openSlot(b: Browser, motion = false): Promise<CheckSlot> {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 }, deviceScaleFactor: 1, serviceWorkers: "block", acceptDownloads: false, reducedMotion: motion ? "no-preference" : "reduce" });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const slot: CheckSlot = { ctx, page, cdp, active: null, onReport: null, w: 1024, h: 768 };
  await ctx.route("**/*", (r) => {
    const a = slot.active;
    if (!a) return r.fulfill({ status: 204 });
    const u = r.request().url();
    if (u === `${CANVAS}/`) return r.fulfill({ contentType: "text/html; charset=utf-8", body: EMBEDDER });
    if (u.startsWith(`${FRAMES}/host`)) { const res = hostResponse(a.child, CANVAS, GEN); return r.fulfill({ headers: { ...res.headers }, body: res.body }); }
    a.warnings.add("network", `blocked request to ${u}`);
    // 204 cancels a navigation without replacing the page, so a self-navigation leaves the poster intact.
    return r.fulfill({ status: 204 });
  });
  const wake = () => { const fn = slot.active?.onReady; if (slot.active) slot.active.onReady = null; fn?.(); };
  page.on("crash", () => { if (slot.active) slot.active.crashed = true; wake(); });
  page.on("pageerror", (e) => { slot.active?.warnings.add("script-error", e.message); });
  page.on("console", (m) => { if (m.type() !== "error") return; const hit = CSP_REFUSAL.exec(m.text()); if (hit) slot.active?.warnings.add("network", `blocked request to ${hit[1]}`); });
  await page.exposeFunction("__screensNotifyReady", wake);
  await page.exposeFunction("__screensKit", (m: { k?: unknown; name?: unknown; message?: unknown; values?: ControlValues; state?: string | null }) => {
    const a = slot.active; if (!a) return;
    if (m?.k === "declare") a.declared = declare(a.declared, m);
    else if (m?.k === "report") { slot.onReport?.({ values: m.values ?? {}, state: m.state ?? null }); slot.onReport = null; }
    else if (m?.k === "misuse") a.warnings.add("prototype", `${String(m.name)}: ${String(m.message)}`);
  });
  return slot;
}

async function checkOnce(b: Browser, pool: CheckSlot[], isDoomed: () => boolean, page: PageToCheck, child: string, warnings: Warnings, doom: () => Promise<void>): Promise<Check> {
  // A still keeps the whole frame up to the largest side Chrome can capture; a poster stops at VIEWPORT_MAX.
  const side = page.still ? STILL_SIDE_MAX : VIEWPORT_MAX;
  const w = clamp(page.width, side), h = clamp(page.height, side);
  if (w !== page.width || h !== page.height) warnings.add("viewport-limited", `rendered at ${w}x${h} of ${page.width}x${page.height}; the poster shows the top left`);
  const dsf = page.still ? Math.min(page.still, Math.sqrt(STILL_MAX_PIXELS / (w * h)), STILL_SIDE_MAX / Math.max(w, h))
    : Math.min(1, Math.sqrt((page.posterPixels ?? POSTER_MAX_PIXELS) / (w * h)));
  let slot: CheckSlot | null = null;
  let reusable = false;
  try {
    slot = pool.pop() ?? await openSlot(b);
    const p = slot.page;
    let resolveReady: (() => void) | null = null;
    const ready = new Promise<void>((resolve) => { resolveReady = resolve; });
    const active: ActiveCheck = { child, warnings, crashed: false, declared: NOTHING_DECLARED, onReady: resolveReady };
    slot.active = active;
    if (slot.w !== w || slot.h !== h) {
      await p.setViewportSize({ width: w, height: h });
      slot.w = w; slot.h = h;
    }

    const deadline = Date.now() + LOAD_TIMEOUT_MS;
    const notLoaded = (): Check => ({ status: "not-loaded", reason: active.crashed ? "the page crashed while loading" : `the page did not finish loading within ${LOAD_TIMEOUT_MS / 1000} s`, warnings: warnings.list() });
    try {
      await p.goto(`${CANVAS}/`, { waitUntil: "commit", timeout: LOAD_TIMEOUT_MS });
      const ok = await within(Math.max(1, deadline - Date.now()), ready.then(() => true));
      if (!ok) return notLoaded();
    } catch { return notLoaded(); }
    if (active.crashed) return notLoaded();

    // Settle: fonts the page asked for, then two frames. Bounded, and a failure here is not a load failure.
    const snap = p.frames().find((f) => f.parentFrame()?.parentFrame() === p.mainFrame());
    await within(SETTLE_MS, (async () => {
      await snap?.evaluate(() => document.fonts.ready.then(() => undefined)).catch(() => {});
      await p.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))).catch(() => {});
    })());

    const dropped = fitSaved(active.declared, page.saved).dropped;
    // Where the pieces are, as parts of the page's real size. A page that repeats an id, such as a list its script fills,
    // is measured at the first one that shows.
    const measure = async (): Promise<ReadonlyMap<string, Rect> | null> => {
      const found = snap && await within(SETTLE_MS, snap.evaluate(async ([fw, fh]) => {
        // The frame takes a new size a moment after the window does.
        while (innerWidth !== fw || innerHeight !== fh) await new Promise((r) => setTimeout(r, 10));
        const out: Record<string, [number, number, number, number]> = {};
        for (const el of document.querySelectorAll("[data-pid]")) {
          const id = el.getAttribute("data-pid")!; if (out[id]?.[2]) continue;
          const r = el.getBoundingClientRect(), shows = r.width > 0 && r.height > 0 && el.checkVisibility({ visibilityProperty: true });
          out[id] = shows ? [r.left, r.top, r.width, r.height] : [0, 0, 0, 0];
        }
        return out;
      }, [fullW, fullH] as const).catch(() => null));
      return found ? new Map(Object.entries(found).map(([id, [x, y, bw, bh]]) => [id, { x: x / page.width, y: y / page.height, w: bw / page.width, h: bh / page.height }])) : null;
    };
    // A page larger than its picture is measured after the picture, in a window of its real size.
    const fullW = Math.max(1, Math.round(page.width)), fullH = Math.max(1, Math.round(page.height)), limited = fullW !== w || fullH !== h;
    const measureFull = async () => {
      slot!.w = fullW; slot!.h = fullH;
      const resized = await within(SETTLE_MS, p.setViewportSize({ width: fullW, height: fullH }).then(() => true, () => false));
      if (!resized) { reusable = false; return null; }
      return measure();
    };
    const early = limited ? null : await measure();
    try {
      // A crop: the union of the asked pieces' boxes, padded a little and kept inside the viewport.
      const want = page.clip?.filter((id) => /^[a-z][a-z0-9-]{0,23}$/.test(id)) ?? [];
      const rect = want.length && snap ? await snap.evaluate((ids: string[]) => {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const id of ids) for (const el of document.querySelectorAll(`[data-pid="${id}"]`)) {
          const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
          x0 = Math.min(x0, r.left); y0 = Math.min(y0, r.top); x1 = Math.max(x1, r.right); y1 = Math.max(y1, r.bottom);
        }
        return x1 > x0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
      }, want).catch(() => null) : null;
      const clip = rect ? (() => { const pad = 8, x = Math.max(0, Math.floor(rect.x - pad)), y = Math.max(0, Math.floor(rect.y - pad));
        return { x, y, width: Math.max(1, Math.min(w, Math.ceil(rect.x + rect.w + pad)) - x), height: Math.max(1, Math.min(h, Math.ceil(rect.y + rect.h + pad)) - y) }; })() : null;
      const shot = await within(page.still ? STILL_TIMEOUT_MS : POSTER_TIMEOUT_MS, slot.cdp.send("Page.captureScreenshot", {
        format: page.still ? "png" : "jpeg",
        ...(page.still ? {} : { quality: JPEG_QUALITY }),
        clip: { x: clip?.x ?? 0, y: clip?.y ?? 0, width: clip?.width ?? w, height: clip?.height ?? h, scale: dsf },
      }));
      if (!shot) throw new Error("screenshot timed out");
      const bytes = Buffer.from(shot.data, "base64");
      reusable = !active.crashed;
      const size = clip ? { width: Math.round(clip.width * dsf), height: Math.round(clip.height * dsf) } : { width: Math.round(w * dsf), height: Math.round(h * dsf) };
      const boxes = limited ? await measureFull() : early;
      return { status: "loaded", poster: { bytes, mediaType: page.still ? "image/png" : "image/jpeg", ...size, ...(clip ? { rect: { x: clip.x, y: clip.y, w: clip.width, h: clip.height } } : {}) }, warnings: warnings.list(), declared: active.declared, dropped, boxes };
    } catch {
      warnings.add("poster", "the page loaded but its poster could not be captured");
      reusable = !active.crashed;
      const boxes = limited ? await measureFull() : early;
      return { status: "loaded", poster: null, warnings: warnings.list(), declared: active.declared, dropped, boxes };
    }
  } finally {
    if (slot) {
      slot.active = null;
      const resetOk = reusable && !isDoomed() && !slot.page.isClosed() &&
        await within(CLOSE_TIMEOUT_MS, slot.page.goto("about:blank", { waitUntil: "commit", timeout: CLOSE_TIMEOUT_MS }).then(() => true).catch(() => false));
      if (resetOk) pool.push(slot);
      else if (!(await within(CLOSE_TIMEOUT_MS, slot.ctx.close().then(() => true).catch(() => true)))) await doom();
    }
  }
}

/** Every page in its own sandboxed frame, one frame per sheet. Until printing they are stacked in view, because Chrome runs no
 *  animation frames in a cross-origin frame that is scrolled out of sight. A frame is never split across sheets. */
function printPage(d: PdfToPrint, children: readonly string[]): string {
  const attr = (t: string) => t.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${attr(d.title)}</title><style>@page{size:${d.width}px ${d.height}px;margin:0}html,body{margin:0;background:#fff}
iframe{position:absolute;top:0;left:0;display:block;border:0;width:${d.width}px;height:${d.height}px}.print iframe{position:static;break-after:page}.print iframe:last-of-type{break-after:auto}</style>
<script>window.ready=new Set();addEventListener("message",(e)=>{if(!e.data||e.data.kind!=="ready")return;const i=[...document.querySelectorAll("iframe")].findIndex((f)=>f.contentWindow===e.source);if(i>=0)ready.add(i)})</script></head>
<body>${children.map((c) => `<iframe sandbox="allow-scripts" srcdoc="${attr(c)}"></iframe>`).join("")}</body></html>`;
}

/** Runs in each page. Chrome drops colors when it prints a sandboxed frame, and never prints the background of the frame's
 *  root, so the page asks for exact colors and repeats that background on an element behind everything. */
function keepBackground(): void {
  const root = document.documentElement, style = document.createElement("style");
  style.textContent = "*,*::before,*::after{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}";
  root.appendChild(style);
  const from = [root, document.body].find((el) => { const c = el && getComputedStyle(el); return c && (c.backgroundColor !== "rgba(0, 0, 0, 0)" || c.backgroundImage !== "none"); });
  if (!from) return;
  const c = getComputedStyle(from), box = root.getBoundingClientRect(), back = document.createElement("div");
  back.style.cssText = "position:fixed;inset:0;z-index:-2147483648;pointer-events:none";
  back.style.background = c.background;
  // A gradient fills the root's box and repeats from there, which may be shorter than the page.
  if (c.backgroundSize === "auto" && c.backgroundImage.includes("gradient(")) back.style.backgroundSize = `${box.width}px ${box.height}px`;
  root.appendChild(back);
}

/** The canvas look at a glance: the canvas color, white behind each picture, titles in the canvas's label style. */
function montagePage(m: MontageToDraw): string {
  const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const px = (n: number) => `${Math.round(n * 100) / 100}px`;
  const imgs = m.images.map((i) => i.hash
    ? `<img src="${MONTAGE}/c/${i.hash}" style="left:${px(i.x)};top:${px(i.y)};width:${px(i.w)};height:${px(i.h)};object-fit:${i.fit};object-position:${i.fit === "cover" ? "left top" : "center"}">`
    : `<div class="none" style="left:${px(i.x)};top:${px(i.y)};width:${px(i.w)};height:${px(i.h)}"></div>`).join("");
  const labels = m.labels.map((l) => `<div class="t" style="left:${px(l.x)};top:${px(l.y - 18)};width:${px(Math.max(40, l.w))}">${esc(l.text)}</div>`).join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:${m.width}px;height:${m.height}px;overflow:hidden;background:#eaeaee;position:relative}
img,.none{position:absolute;display:block;background:#fff}.none{background:#d8d8de}
svg{position:absolute;left:0;top:0}
.t{position:absolute;height:16px;font:12px/16px -apple-system,BlinkMacSystemFont,"Segoe UI",Helvetica,Arial,sans-serif;color:#5e5e70;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}</style></head>
<body>${imgs}${m.svg}${labels}</body></html>`;
}

interface Warnings { add(code: SnapshotWarning["code"], message: string): void; list(): SnapshotWarning[] }
function collector(): Warnings {
  const seen = new Set<string>(), out: SnapshotWarning[] = [];
  let dropped = 0;
  return {
    add(code, message) {
      const m = message.replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);
      const key = `${code}:${m}`; if (seen.has(key)) return; seen.add(key);
      if (out.length < WARNINGS_MAX) out.push({ code, message: m }); else dropped++;
    },
    list: () => (dropped ? [...out, { code: "bundle", message: `and ${dropped} more` }] : [...out]),
  };
}

const clamp = (n: number, max = VIEWPORT_MAX) => Math.max(1, Math.min(max, Math.round(n)));
/** Resolves with the promise's value, or false once ms pass. */
function within<T>(ms: number, p: Promise<T>): Promise<T | false> {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<false>((r) => { t = setTimeout(() => r(false), ms); })]).finally(() => clearTimeout(t));
}
