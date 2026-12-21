// Downloads: a Screen, or some of its items, as PNG, HTML or PDF. Built on request and held in memory for a short time:
// an export is never stored content and never a revision.

import crypto from "node:crypto";
import { EXPORT_FORMATS, exportItems, fileStem, imageInfo, PAGE_SIZE, type CanvasItem, type ExportFormat, type HtmlSnapshotItem, type ItemId, type ReferenceImageItem, type ScreenDoc } from "@screens/core";
import { standalonePage } from "@screens/frames";
import type { ExportAnswer } from "@screens/protocol";
import type { PageSource, Validator } from "@screens/validator";
import { zip } from "./zip.ts";

/** Long enough for a browser that asks for the file twice, as some embedded ones do before saving. */
const KEEP_MS = 2 * 60_000, KEPT_MAX = 4;
const EXPORT_MAX_BYTES = 1024 ** 3;
/** The most that goes through an MCP host as one base64 answer. */
const RELAY_MAX_BYTES = 64 * 1024 ** 2;
/** Fewer than the validator's slots, so an agent's save is still checked while a long deck exports. */
const PARALLEL = 2;

export interface ReadyExport { readonly name: string; readonly bytes: Uint8Array }
export interface Exports {
  /** Throws a coded error a person can read. */
  create(doc: ScreenDoc, format: ExportFormat, itemIds?: readonly ItemId[]): Promise<ExportAnswer>;
  get(id: string): ReadyExport | null;
  /** For a host relay, which carries the file as one message. */
  relay(id: string): string;
}

export function createExports(o: { readonly read: (hash: string) => Uint8Array | null; readonly validator: Validator;
  /** The design's 2x PNG, as Copy as image renders it. null when it does not load. */
  readonly still: (doc: ScreenDoc, item: HtmlSnapshotItem) => Promise<Uint8Array | null> }): Exports {
  const ready = new Map<string, ReadyExport>();
  const fail = (code: "invalid" | "limit" | "not-found", message: string) => Object.assign(new Error(message), { code });

  const pageOf = (it: CanvasItem): PageSource => it.kind === "html-snapshot" ? { entry: it.entry, manifest: it.assetManifest, read: o.read } : imagePage(it, o.read);

  async function png(doc: ScreenDoc, it: CanvasItem): Promise<Uint8Array> {
    let out: Uint8Array | null = null;
    if (it.kind === "html-snapshot") out = await o.still(doc, it);
    else {
      const bytes = o.read(it.assetHash), info = bytes && imageInfo(bytes);
      if (bytes && info?.mediaType === "image/png") return bytes;
      if (info) {
        const r = await o.validator.check({ ...imagePage(it, o.read), width: info.width, height: info.height, still: 1 });
        out = r.status === "loaded" && r.poster ? r.poster.bytes : null;
      }
    }
    if (!out) throw fail("invalid", `“${it.title}” could not be drawn, so nothing was exported`);
    return out;
  }

  function html(it: CanvasItem): Uint8Array {
    const p = pageOf(it);
    return Buffer.from(standalonePage(p.entry, p.manifest, p.read).html, "utf8");
  }

  return {
    async create(doc, format, itemIds) {
      if (!EXPORT_FORMATS.includes(format)) throw fail("invalid", "format must be png, html or pdf");
      const items = exportItems(doc, itemIds);
      if (!items) throw fail("not-found", "a selected item is no longer on this Screen");
      if (!items.length) throw fail("invalid", "There is nothing to export");
      const title = fileStem(doc.title);
      let file: ReadyExport;
      if (format === "pdf") {
        if (!doc.layout) throw fail("invalid", "PDF export needs a Presentation or a Document");
        const r = await o.validator.pdf({ title: doc.title, ...PAGE_SIZE[doc.layout], pages: items.map((x) => pageOf(x.item)) });
        if (r.status === "failed") throw fail("invalid", r.page === null ? `The PDF could not be made: ${r.reason}` : `“${items[r.page]!.item.title}” ${r.reason}, so nothing was exported`);
        file = { name: `${title}.pdf`, bytes: r.bytes };
      } else {
        let total = 0;
        const files = await mapLimited(items, PARALLEL, async ({ item, stem }) => {
          const bytes = format === "png" ? await png(doc, item) : html(item);
          if ((total += bytes.length) > EXPORT_MAX_BYTES) throw fail("limit", "This export is over 1 GB. Select fewer designs and try again");
          return { name: `${stem}.${format}`, bytes, compress: format === "html" };
        });
        file = files.length === 1 ? files[0]! : { name: `${title}.zip`, bytes: zip(files) };
      }
      const id = crypto.randomUUID();
      ready.set(id, { name: file.name, bytes: file.bytes });
      if (ready.size > KEPT_MAX) ready.delete(ready.keys().next().value!);
      setTimeout(() => ready.delete(id), KEEP_MS).unref();
      return { id, name: file.name, bytes: file.bytes.length, items: items.length };
    },
    get: (id) => ready.get(id) ?? null,
    relay(id) {
      const f = ready.get(id);
      if (!f) throw fail("not-found", "This export has expired. Export again");
      if (f.bytes.length > RELAY_MAX_BYTES) throw fail("limit", "This export is too large for this view. Open the Screen in your browser to export it");
      return Buffer.from(f.bytes.buffer, f.bytes.byteOffset, f.bytes.byteLength).toString("base64");
    },
  };
}

/** A page that shows one image whole, so an image exports the way a design does. */
function imagePage(it: ReferenceImageItem, read: (hash: string) => Uint8Array | null): PageSource {
  const title = it.title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const page = Buffer.from(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>html,body{margin:0;height:100%;background:#fff}img{display:block;width:100%;height:100%;object-fit:contain}</style></head><body><img src="image" alt="${title}"></body></html>`);
  return { entry: "index.html", manifest: { "index.html": { hash: "page", mediaType: "text/html" }, image: { hash: it.assetHash, mediaType: it.mediaType } }, read: (h) => (h === "page" ? page : read(h)) };
}

/** Results in input order. The first failure stops new work and rejects. */
async function mapLimited<T, R>(list: readonly T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (!failed && next < list.length) { const i = next++; try { out[i] = await fn(list[i]!); } catch (e) { failed = true; throw e; } }
  }));
  return out;
}
