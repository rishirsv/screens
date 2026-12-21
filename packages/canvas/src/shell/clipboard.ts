// Copied designs travel as IDs, never as content: another page can write this clipboard type, and all it could then
// ask for is a copy of something already in this library.

import type { ItemId, ScreenId } from "@screens/core";
import { safeStore } from "./runtime.ts";

export interface CopiedItems { readonly screenId: ScreenId; readonly itemIds: readonly ItemId[] }
const TYPE = "application/x-screens-items";
/** The last copy in any tab, for the menu's Paste: a click cannot read a custom clipboard type. Where a host blocks
 *  storage, it is the last copy in this one. */
const KEY = "screens.copied";
let last: CopiedItems | null = null;
export const lastCopied = (): CopiedItems | null => parse(safeStore.get(KEY)) ?? last;

export function writeItems(data: DataTransfer, items: CopiedItems, titles: readonly string[]): void {
  last = items;
  safeStore.set(KEY, JSON.stringify(items));
  data.setData(TYPE, JSON.stringify(items));
  data.setData("text/plain", titles.join("\n"));
}

export const readItems = (data: DataTransfer | null): CopiedItems | null => parse(data?.getData(TYPE));

function parse(text: string | null | undefined): CopiedItems | null {
  try {
    const v = JSON.parse(text || "null") as Partial<CopiedItems> | null;
    return v && typeof v.screenId === "string" && Array.isArray(v.itemIds) && v.itemIds.every((id) => typeof id === "string") ? { screenId: v.screenId, itemIds: v.itemIds } : null;
  } catch { return null; }
}
