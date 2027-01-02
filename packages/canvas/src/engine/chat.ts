// The words that carry open comments to the agent's chat. Pure: reads the saved document only, so an unsaved comment never leaves.

import { threadNumbers, threadStatus, type ScreenDoc, type ThreadId } from "@screens/core";

/** One comment as the chat attaches it. `text` is what the agent reads, so it carries the IDs; `title` is what the person sees. */
export interface CommentBlock { readonly threadId: ThreadId; readonly title: string; readonly text: string }

/** The request that goes with attached comments. */
export const COMMENTS_REQUEST = "Address these comments.";
/** Claude accepts at most this many characters in one message. */
const MESSAGE_MAX = 8000;

/** Open comments in number order. One that waits for the person's reply has nothing for the agent to do yet. */
export function commentBlocks(doc: ScreenDoc): readonly CommentBlock[] {
  const threads = Object.values(doc.threads), numbers = threadNumbers(threads, doc.lastThreadNumber);
  return threads.filter((t) => threadStatus(t) === "open").sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!).map((t) => {
    const item = t.anchor.kind === "item" ? doc.items[t.anchor.itemId] : undefined, n = numbers.get(t.id)!;
    const design = item ? item.title || "Untitled" : "Canvas", el = item && t.element;
    const on = !el ? `“${design}”` : el.gone ? `“${el.name}”, which is no longer in “${design}”` : `“${el.name}” in “${design}”`;
    return { threadId: t.id, title: `${n}. ${el ? `${el.name}, ` : ""}${design}`,
      text: [`Screens comment ${n} (screenId ${doc.id}, threadId ${t.id}${item ? `, itemId ${item.id}` : ""}${el ? `, elementId ${el.pid}` : ""}) on ${on}`,
        ...t.comments.map((c) => `${c.author.kind === "person" ? "Me" : c.author.name || "Agent"}: ${c.text}`)].join("\n") };
  });
}

/** The thread a block's text is about, or null when it is not one of this Screen's comments. Hosts return the text but need not return anything else. */
export function threadOfBlock(text: string, screenId: string): ThreadId | null {
  const m = /^Screens comment \d+ \(screenId ([\w-]+), threadId ([\w-]+)/.exec(text);
  return m && m[1] === screenId ? m[2]! : null;
}

/** The whole request as one message, for a chat without attachments and for the clipboard. Comments that do not fit go by ID. */
export function commentsMessage(doc: ScreenDoc, blocks: readonly CommentBlock[]): string {
  const ask = `Address these comments on my Screen “${doc.title}” (${doc.id}) in Screens. Read the latest version of each one first. Make the change it asks for, reply with what you did, then resolve it. If one is unclear, reply with your question and leave it open.`;
  const full = [ask, ...blocks.map((b) => b.text)].join("\n\n");
  if (full.length <= MESSAGE_MAX) return full;
  const ids = `${ask}\n\nThread IDs: ${blocks.map((b) => b.threadId).join(", ")}`;
  return ids.length <= MESSAGE_MAX ? ids : `${ask}\n\nThey are all the comments with status open.`;
}
