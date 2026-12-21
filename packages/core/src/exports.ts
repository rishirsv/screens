// Names and order for files a person downloads. Pure.

import type { CanvasItem, ItemId, ScreenDoc } from "./model.ts";
import { pageOrder } from "./pages.ts";

/** pdf: Presentations and Documents only, one page per item. */
export type ExportFormat = "png" | "html" | "pdf";
export const EXPORT_FORMATS: readonly ExportFormat[] = ["png", "html", "pdf"];

const NAME_MAX = 80;

/** A title as a file name that macOS, Windows and Linux all accept, without an extension. */
export function fileStem(title: string): string {
  const s = title.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  const cut = [...s].slice(0, NAME_MAX).join("").replace(/[. ]+$/, "");
  // Windows reserves these names with any extension.
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cut) ? `${cut}_` : cut || "Untitled";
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
