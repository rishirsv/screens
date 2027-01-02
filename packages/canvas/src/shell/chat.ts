// Message agent: hands the open comments to the chat that shows this view and, where that chat has attachments, keeps
// them current until the person sends or removes them.

import type { HostChat, ScreenClient } from "@screens/client";
import { COMMENTS_REQUEST, commentBlocks, commentsMessage, threadOfBlock, type CommentBlock } from "../engine/index.ts";
import { copyText } from "./CopyPrompt.tsx";

/** attached: in the message box, for the person to send. asked: the chat took it, which says nothing about whether the
 *  person allowed it or the agent read it. refused: the chat did not take it. */
export type ChatResult = "attached" | "asked" | "refused" | "copied" | "failed";

const keyOf = (blocks: readonly CommentBlock[]) => JSON.stringify(blocks.map((b) => [b.title, b.text]));

export class CommentChat {
  /** What the chat holds, as last accepted. null while nothing of this Screen is attached. */
  private held: readonly CommentBlock[] | null = null;
  /** What is on its way to the chat. */
  private flying: readonly CommentBlock[] | null = null;
  /** The chat showed the update on its way, so what it lacks from now on was removed. */
  private arrived = false;
  /** Comments the person removed in the chat. They stay out until the person chooses Message agent again. */
  private left = new Set<string>();
  /** The person emptied the attachment while an update was on its way. */
  private cleared = false;
  /** After a remount, comments missing from the attachment count as removed. Settled once the document is here. */
  private restored: ReadonlySet<string> | null = null;
  private revision = -1;
  private disposed = false;
  private tail: Promise<unknown> = Promise.resolve();
  private readonly client: ScreenClient;
  private readonly chat: HostChat | null;
  private readonly off: () => void;

  constructor(client: ScreenClient) {
    this.client = client; this.chat = client.chat;
    const kept = (this.chat?.context() ?? []).flatMap((text) => { const threadId = threadOfBlock(text, client.screenId); return threadId ? [{ threadId, text, title: "" }] : []; });
    if (kept.length) { this.held = kept; this.restored = new Set(kept.map((b) => b.threadId)); }
    const offClient = client.subscribe(() => this.follow()), offChat = this.chat?.onContext((texts) => this.changedInChat(texts));
    this.off = () => { offClient(); offChat?.(); };
    this.follow();
  }

  /** The chat outlives this Screen's view, and may hold another Screen's comments by then. */
  dispose() { this.disposed = true; this.off(); }

  /** Attaches, asks or copies, whichever the chat offers. Saved comments only. null: the person emptied the message box first. */
  async press(): Promise<ChatResult | null> {
    const doc = this.client.get().committed, chat = this.chat;
    if (!doc) return "failed";
    const blocks = commentBlocks(doc), text = commentsMessage(doc, blocks);
    if (!chat?.attaches && !chat?.messages) return await copyText(text) ? "copied" : "failed";
    if (!chat.attaches) return !await chat.send(text, chat.drafts) ? "refused" : chat.drafts ? "attached" : "asked";
    const before = this.held;
    this.left.clear(); this.restored = null; this.held ??= [];
    if (!await this.queue()) {
      // Emptied by the person meanwhile, which is their choice and not a refusal.
      if (!this.held) return null;
      if (!before) this.detach();
      return "refused";
    }
    if (this.disposed) return "failed";
    // The chat adds the words to the draft on every call, so they go in once per attachment.
    if (!before && chat.drafts && !await chat.send(COMMENTS_REQUEST, true)) {
      // Comments without the request would look finished, here and after a remount, so they go too.
      this.detach();
      await (this.tail = this.tail.then(() => this.disposed || this.held ? false : chat.attach([])));
      return "refused";
    }
    return "attached";
  }

  /** The same message on the clipboard, after the chat refused it. */
  async copy(): Promise<ChatResult> {
    const doc = this.client.get().committed;
    return doc && await copyText(commentsMessage(doc, commentBlocks(doc))) ? "copied" : "failed";
  }

  private idsIn(texts: readonly string[]) { return new Set(texts.flatMap((t) => threadOfBlock(t, this.client.screenId) ?? [])); }

  /** Sends the attachment again when a saved change touched it. */
  private follow() {
    const doc = this.client.get().committed;
    if (!this.held || !doc || doc.revision === this.revision) return;
    this.revision = doc.revision;
    if (this.restored) {
      for (const b of commentBlocks(doc)) if (!this.restored.has(b.threadId)) this.left.add(b.threadId);
      this.restored = null;
    }
    void this.queue();
  }

  /** One update at a time, each from the newest document. Each replaces the one before it in the chat. */
  private queue(): Promise<boolean> {
    const next = this.tail.then(() => this.update());
    this.tail = next;
    return next;
  }

  private async update(): Promise<boolean> {
    const doc = this.client.get().committed;
    if (this.disposed || !this.held || !doc || !this.chat) return false;
    const blocks = commentBlocks(doc).filter((b) => !this.left.has(b.threadId));
    if (keyOf(blocks) === keyOf(this.held)) return true;
    this.flying = blocks; this.arrived = false;
    const ok = await this.chat.attach(blocks.map((b) => ({ text: b.text, title: b.title, group: "Comments" })));
    this.flying = null;
    if (this.cleared) {
      this.cleared = false; this.detach();
      if (ok && blocks.length && !this.disposed) await this.chat.attach([]);
      return false;
    }
    if (!ok) return false;
    if (blocks.length) this.held = blocks; else this.detach();
    return true;
  }

  private detach() { this.held = null; this.left.clear(); }

  /** The person removed one comment, or all of them, in the chat. An echo of our own update removes nothing. */
  private changedInChat(texts: readonly string[]) {
    if (!this.held) return;
    const ids = this.idsIn(texts);
    if (!ids.size) {
      if (!this.flying) this.detach(); else if (this.flying.length) this.cleared = true;
      return;
    }
    const ours = this.flying && new Set(this.flying.map((b) => b.threadId)), old = new Set(this.held.map((b) => b.text));
    // Until the chat shows something only the update has, it may still be showing what it held before.
    if (this.flying?.some((b) => !old.has(b.text) && texts.includes(b.text))) this.arrived = true;
    if (this.arrived) for (const b of this.flying ?? []) if (!ids.has(b.threadId)) this.left.add(b.threadId);
    for (const b of this.held) if (!ids.has(b.threadId) && (!ours || ours.has(b.threadId))) this.left.add(b.threadId);
    this.held = this.held.filter((b) => ids.has(b.threadId));
    // An update on its way still carries what was just removed, so another follows it.
    if (this.flying) void this.queue();
  }
}
