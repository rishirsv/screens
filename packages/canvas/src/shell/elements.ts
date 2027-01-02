// Where the elements of each object are, for outlining the one a comment would go on. Measured by the service, so it works
// whether the object is running or shown as its picture.

import { layoutKey, type HtmlSnapshotItem, type ItemId, type ObjectLayout } from "@screens/core";
import type { ScreenClient } from "@screens/client";

export class ElementMaps {
  private readonly known = new Map<ItemId, ObjectLayout>();
  /** layoutKey already asked for, answered or not, so an object that cannot be measured is asked about once. */
  private readonly asked = new Map<ItemId, string>();
  private readonly listeners = new Set<() => void>();
  private readonly client: ScreenClient;
  constructor(client: ScreenClient) { this.client = client; }

  subscribe(f: () => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f); }; }

  private item(id: ItemId): HtmlSnapshotItem | null { const it = this.client.get().committed?.items[id]; return it?.kind === "html-snapshot" ? it : null; }

  /** The layout of the object as it is saved now, or null while that is not measured. */
  of(id: ItemId): ObjectLayout | null {
    const it = this.item(id), l = this.known.get(id);
    return it && l?.key === layoutKey(it) ? l : null;
  }

  want(id: ItemId): void {
    const it = this.item(id); if (!it) return;
    const key = layoutKey(it); if (this.asked.get(id) === key) return;
    this.asked.set(id, key);
    void this.client.layout(id).then((l) => {
      if (!l) return;
      this.known.set(id, l);
      for (const f of this.listeners) f();
      // Pieces get their ids on the first edit. Without one a comment could not name them, so ask for that now.
      if (l.unstamped && l.key === key && this.asked.get(id) === key) this.client.submit({ type: "editObject", itemId: id, edits: [] });
    }, () => { if (this.asked.get(id) === key) this.asked.delete(id); });
  }
}
