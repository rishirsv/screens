// Names and order for files a person downloads. Pure.

import type { CanvasItem, ItemId, ScreenDoc } from "./model.ts";
import { pageOrder } from "./pages.ts";

/** pdf: Presentations and Documents only, one page per item. */
export type ExportFormat = "png" | "html" | "pdf";
export const EXPORT_FORMATS: readonly ExportFormat[] = ["png", "html", "pdf"];

/** File systems allow 255 bytes a name. STEM_MAX_BYTES leaves room for a page number, a repeat number and an extension. */
const NAME_MAX = 80, STEM_MAX_BYTES = 200;

/** The longest start of `s` within both limits, never splitting a character's code point. */
function clip(s: string): string {
  let out = "", chars = 0, bytes = 0;
  for (const c of s) {
    const cp = c.codePointAt(0)!;
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
    if (++chars > NAME_MAX || bytes > STEM_MAX_BYTES) break;
    out += c;
  }
  return out;
}

/** A title as a file name that macOS, Windows and Linux all accept, without an extension. */
export function fileStem(title: string): string {
  // Half of a surrogate pair cannot be encoded in a URL or a header.
  const s = title.replace(/\p{Surrogate}/gu, "\ufffd").replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  const cut = clip(s).replace(/[. ]+$/, "");
  // Windows reserves these names with any extension, so "CON.txt" too.
  return cut.replace(/^(con|prn|aux|nul|(?:com|lpt)[\d¹²³])(?=\s*(?:\.|$))/i, "$1_") || "Untitled";
}

/** The items to export, in stack or page order, each with a unique file stem. Pages are numbered so a folder sorts in
 *  reading order. null: an id names nothing on this Screen. */
export function exportItems(doc: ScreenDoc, itemIds?: readonly ItemId[]): readonly { readonly item: CanvasItem; readonly stem: string }[] | null {
  const want = itemIds && new Set(itemIds);
  if (want && [...want].some((id) => !doc.items[id])) return null;
  const all = pageOrder(Object.values(doc.items)), digits = Math.max(2, String(all.length).length);
  const used = new Set<string>();
  return all.flatMap((item, i) => {
    if (want && !want.has(item.id)) return [];
    const base = doc.layout ? `${String(i + 1).padStart(digits, "0")} ${fileStem(item.title)}` : fileStem(item.title);
    let stem = base;
    // Case-insensitive, as most desktop file systems are.
    for (let n = 2; used.has(stem.toLowerCase()); n++) stem = `${base} ${n}`;
    used.add(stem.toLowerCase());
    return [{ item, stem }];
  });
}
