// Native Screens annotations. Pins share the canvas camera; conversations are screen-space chrome.
// All writes dispatch through the engine and service. Unsent text belongs to the view, not a mounted textarea.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { elementAt, threadArea, threadPoint, threadStatus, type Author, type Rect, type SavedControls, type ThreadStatus } from "@screens/core";
import { commentTarget, isUnsaved, panelThreads, presentThread, renderDocOf, stackPins, type BaseDoc, type Command, type DisplayThread, type PinTip, type ViewState } from "../engine/index.ts";
import type { CanvasRuntime } from "./runtime.ts";
import type { ChatResult } from "./chat.ts";
import { hitTargetOf } from "./runtime.ts";
import { Icon } from "./icons.tsx";

const authorName = (a: Author) => a.kind === "agent" ? a.name.charAt(0).toUpperCase() + a.name.slice(1) : "You";
const Avatar = ({ author }: { author: Author }) => <span className={author.kind === "agent" ? "avatar agent" : "avatar"}>{authorName(author).charAt(0)}</span>;
/** Today shows the time alone; an older comment leads with its day, and with its year once that differs. */
function time(t: number): string {
  if (isUnsaved({ createdAt: t })) return "";
  const d = new Date(t), now = new Date(), clock = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === now.toDateString()) return clock;
  if (d.toDateString() === new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).toDateString()) return `Yesterday, ${clock}`;
  return `${d.toLocaleDateString([], { month: "short", day: "numeric", ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })}, ${clock}`;
}
const Time = ({ at }: { at: number }) => <span className="comment-time" title={isUnsaved({ createdAt: at }) ? undefined : new Date(at).toLocaleString([], { dateStyle: "full", timeStyle: "short" })}>{time(at)}</span>;
const dispatch = (rt: CanvasRuntime, command: Command) => rt.dispatch({ type: "command", command });
function useScrollActivity() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (el: HTMLElement) => {
    el.dataset.scrolling = "";
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { delete el.dataset.scrolling; }, 700);
  };
}
const targetOf = (t: DisplayThread, doc: BaseDoc) => [t.element?.name, t.anchor.kind === "item" ? doc.byId.get(t.anchor.itemId)?.title : "Canvas"].filter(Boolean).join(", ");

const STATUS: Readonly<Record<ThreadStatus, string>> = { open: "Open", "needs-reply": "Needs your reply", done: "Done, to check", resolved: "Resolved" };
const GONE = "The part this was on is gone.";
const numberOf = (t: DisplayThread, doc: BaseDoc) => doc.threadNumbers.get(t.id) ?? 0;
const NumberBadge = ({ t, doc }: { t: DisplayThread; doc: BaseDoc }) => <span className="comment-number" data-status={threadStatus(t)}>{numberOf(t, doc)}</span>;

/** The stacks at the current zoom. Camera-only paints do not render React, so this listens to them and renders only when
 *  the zoom puts pins together or apart. */
function useStacks(rt: CanvasRuntime, pins: readonly PinTip[]): readonly (readonly string[])[] {
  const latest = useRef(pins); latest.current = pins;
  const stacks = stackPins(pins, rt.view.camera.z), key = stacks.map((g) => g.join()).join(";");
  const shown = useRef(key); shown.current = key;
  const [, render] = useState(0);
  useEffect(() => {
    let z = rt.view.camera.z;
    return rt.onPaint(() => {
      if (rt.view.camera.z === z) return;
      z = rt.view.camera.z;
      if (stackPins(latest.current, z).map((g) => g.join()).join(";") !== shown.current) render((n) => n + 1);
    });
  }, [rt]);
  return stacks;
}

export function CommentLayer({ rt, doc, view }: { rt: CanvasRuntime; doc: BaseDoc; view: ViewState }) {
  const draft = view.comment.draft, g = view.gesture;
  const rectOf = (id: string) => doc.byId.get(id)?.rect;
  const point = draft && threadPoint(draft, rectOf), area = draft && threadArea(draft, rectOf);
  // The open pin and one being dragged always stand alone.
  const stacks = useStacks(rt, doc.threads.flatMap((t): PinTip[] => {
    const p = presentThread(t, view, doc);
    return p.visible && p.point && !p.active && !(g?.kind === "pin-drag" && g.threadId === t.id) ? [{ id: t.id, at: p.point }] : [];
  }));
  const stacked = new Set(stacks.flat());
  return <>
    {doc.threads.map((t) => <Pin key={t.id} rt={rt} t={t} stacked={stacked.has(t.id)} doc={doc} view={view} />)}
    {stacks.map((ids) => <Stack key={ids.join()} rt={rt} threads={ids.map((id) => doc.threadById.get(id)!)} doc={doc} view={view} />)}
    <Target rt={rt} doc={doc} view={view} />
    {g?.kind === "comment-area" && g.rect && <Area r={g.rect} active />}
    {area && <Area r={area} active />}
    {point && <div className="comment-pin new screens-pin screens-pin-draft" style={{ left: point.x, top: point.y }}><Icon name="comment" /></div>}
  </>;
}

/** Outlines and names the element a comment would go on. Blank parts, images and the canvas have none. */
function Target({ rt, doc, view }: { rt: CanvasRuntime; doc: BaseDoc; view: ViewState }) {
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null), [, measured] = useState(0);
  const picking = view.tool === "comment" && !view.comment.draft && !view.gesture;
  useEffect(() => rt.elements.subscribe(() => measured((n) => n + 1)), [rt]);
  useEffect(() => {
    if (!picking) return;
    let frame = 0;
    const move = (e: PointerEvent) => {
      const stage = rt.stage, hit = e.pointerType !== "touch" && stage?.contains(e.target as Node) ? hitTargetOf(e.target) : "excluded";
      const r = stage?.getBoundingClientRect(), at = r && hit !== "excluded" && hit.kind !== "thread" ? { x: e.clientX - r.left, y: e.clientY - r.top } : null;
      cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setPointer(at));
    };
    addEventListener("pointermove", move);
    return () => { removeEventListener("pointermove", move); cancelAnimationFrame(frame); setPointer(null); };
  }, [rt, picking]);
  const at = commentTarget(view, doc, picking ? pointer : null), itemId = at?.anchor.kind === "item" ? at.anchor.itemId : null;
  // Asked for once the pointer is on the object, and again when its content or size changes.
  useEffect(() => { if (itemId) rt.elements.want(itemId); });
  const layout = itemId && !rt.interact.tried(itemId) ? rt.elements.of(itemId) : null, r = itemId ? doc.byId.get(itemId)?.rect : undefined, e = at && layout && elementAt(layout, at);
  if (!e || !r) return null;
  return <div className="screens-comment-target" data-element={e.pid} aria-hidden="true" style={{ left: r.x + e.x * r.w, top: r.y + e.y * r.h, width: e.w * r.w, height: e.h * r.h }}><span>{e.name}</span></div>;
}

/** Overlapping pins as one. A press zooms in until they part, or lists them when they share a spot. */
function Stack({ rt, threads, doc, view }: { rt: CanvasRuntime; threads: readonly DisplayThread[]; doc: BaseDoc; view: ViewState }) {
  const [listed, setListed] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!listed) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setListed(false); };
    addEventListener("pointerdown", away, true);
    return () => removeEventListener("pointerdown", away, true);
  }, [listed]);
  const at = presentThread(threads[0]!, view, doc).point!, statuses = (["needs-reply", "open", "done", "resolved"] as const).filter((s) => threads.some((t) => threadStatus(t) === s));
  const press = () => {
    const z = rt.view.camera.z;
    dispatch(rt, { kind: "spread-threads", threadIds: threads.map((t) => t.id) });
    if (rt.view.camera.z === z) setListed(!listed);
  };
  return <div ref={ref} className="screens-pin screens-pin-stack" data-stack={threads.length} style={{ left: at.x, top: at.y }}
    onKeyDown={(e) => { if (listed && e.key === "Escape") { e.stopPropagation(); setListed(false); } }}>
    <button className="comment-stack" aria-expanded={listed} onClick={press}>
      <span className="comment-stack-dots" aria-hidden="true">{statuses.map((s) => <i key={s} className="comment-dot" data-status={s} />)}</span>{threads.length} comments</button>
    {listed && <div className="comment-stack-list panel-body screens-comment-scroll" role="group" aria-label="Comments here">{threads.map((t) => <ThreadRow key={t.id} rt={rt} t={t} doc={doc} view={view} />)}</div>}
  </div>;
}

const Area = ({ r, active, dimmed, thread }: { r: Rect; active?: boolean; dimmed?: boolean; thread?: string }) =>
  <div className={active ? "screens-comment-area active" : "screens-comment-area"} aria-hidden="true" data-area-thread={thread} style={{ left: r.x, top: r.y, width: r.w, height: r.h, opacity: dimmed ? 0.45 : undefined }} />;

function Pin({ rt, t, stacked, doc, view }: { rt: CanvasRuntime; t: DisplayThread; stacked: boolean; doc: BaseDoc; view: ViewState }) {
  const p = presentThread(t, view, doc);
  if (!p.visible || !p.point) return null;
  const first = t.comments[0]!, number = numberOf(t, doc), status = threadStatus(t);
  const sync = t.sync === "failed" || t.comments.some((c) => c.sync === "failed") ? "failed"
    : t.sync === "pending" || t.comments.some((c) => c.sync === "pending") ? "pending" : "committed";
  const area = threadArea(t, (id) => doc.byId.get(id)?.rect), base = threadPoint(t, (id) => doc.byId.get(id)?.rect);
  const shown = area && base ? { ...area, x: area.x + p.point.x - base.x, y: area.y + p.point.y - base.y } : null;
  const open = () => dispatch(rt, { kind: "open-thread", threadId: p.active ? null : t.id });
  return <>
    {shown && <Area r={shown} active={p.active} dimmed={p.dimmed || status === "resolved"} thread={t.id} />}
    {!stacked && <div className={["comment-pin", "screens-pin", p.active && "active"].filter(Boolean).join(" ")}
      data-hit={`thread:${t.id}`} data-thread={t.id} data-sync={sync} data-status={status} data-gone={t.element?.gone}
      style={{ left: p.point.x, top: p.point.y, opacity: p.dimmed ? 0.45 : 1 }}>
      <span className="screens-pin-number" role="button" tabIndex={0} aria-label={`Comment ${number} by ${authorName(first.author)}. ${STATUS[status]}${t.element?.gone ? `. ${GONE}` : ""}`} aria-expanded={p.active}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } }}>{number}</span>
      {!p.active && <button className="screens-comment-preview" aria-label={`Open comment ${number}`} onClick={open}>
        <span>{first.text}</span>{t.comments.length > 1 && <span className="screens-muted">{t.comments.length - 1} {t.comments.length === 2 ? "reply" : "replies"}</span>}
        {sync === "failed" && <span className="screens-muted">Not saved</span>}
        {sync === "pending" && <span className="spinner screens-mini-spinner" aria-label="Saving" />}
      </button>}
    </div>}
  </>;
}

/** One active surface, outside the transformed world. Camera-only paints also move it. */
export function CommentOverlay({ rt, doc, view }: { rt: CanvasRuntime; doc: BaseDoc; view: ViewState }) {
  const ref = useRef<HTMLDivElement>(null);
  const t = view.comment.activeThreadId ? doc.threadById.get(view.comment.activeThreadId) : undefined;
  const draft = view.comment.draft;
  const present = view.pages.view === "present";
  const visible = !present && !(view.viewport.width <= 700 && view.comment.panelOpen) && (!!draft || (!!t && view.comment.expanded && presentThread(t, view, doc).visible));
  useLayoutEffect(() => {
    const el = ref.current, stage = rt.stage;
    if (!el || !stage || !visible) return;
    const tokens = getComputedStyle(stage);
    const inset = parseFloat(tokens.getPropertyValue("--chrome-inset"));
    const gap = parseFloat(tokens.getPropertyValue("--space-1"));
    const pinSize = parseFloat(tokens.getPropertyValue("--control-md"));
    const OBSTACLES = ".screens-right, .screens-tools, .screens-zoom, .screens-pages-controls, .screens-canvas-head";
    const measure = () => {
      const origin = stage.getBoundingClientRect();
      const obstacles = [...stage.querySelectorAll<HTMLElement>(OBSTACLES)]
        .filter((e) => e.offsetWidth && e.offsetHeight)
        .map((e) => { const r = e.getBoundingClientRect(); return { x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height }; });
      return { stageW: stage.clientWidth, stageH: stage.clientHeight, w: el.offsetWidth, h: el.offsetHeight, obstacles };
    };
    let layout = measure();
    let lastVis = "", lastTransform = "", lastCompact: boolean | null = null;
    const paint = () => {
      const v = rt.view, source = v.comment.draft ?? (v.comment.activeThreadId ? rt.doc().threadById.get(v.comment.activeThreadId) : null);
      const gesture = v.gesture;
      const items = renderDocOf(rt.doc(), gesture?.kind === "item-drag" || gesture?.kind === "item-resize" ? gesture.preview : null);
      const p = source && threadPoint(source, (id) => items.byId.get(id)?.rect);
      if (!p) {
        if (lastVis !== "hidden") { lastVis = "hidden"; el.style.visibility = "hidden"; }
        return;
      }
      const { stageW, stageH, w, h, obstacles } = layout;
      const compact = v.viewport.width <= 700;
      const active = !v.comment.draft && v.comment.activeThreadId ? items.threadById.get(v.comment.activeThreadId) : undefined;
      const anchor = active ? presentThread(active, v, items).point ?? p : p;
      const x = v.camera.x + anchor.x * v.camera.z, y = v.camera.y + anchor.y * v.camera.z;
      const vis = compact || (x >= 0 && y >= 0 && x <= stageW && y <= stageH) ? "visible" : "hidden";
      if (vis !== lastVis) { lastVis = vis; el.style.visibility = vis; }
      if (compact) {
        if (lastCompact !== true) {
          lastCompact = true; lastTransform = "";
          el.style.left = ""; el.style.top = ""; el.style.transform = "";
        }
        return;
      }
      if (lastCompact !== false) {
        lastCompact = false;
        el.style.left = "0px"; el.style.top = "0px";
      }
      const clampX = (n: number) => Math.max(inset, Math.min(n, stageW - w - inset));
      const clampY = (n: number) => Math.max(inset, Math.min(n, stageH - h - inset));
      const candidates = [[x + pinSize + gap, y - pinSize], [x - w - gap, y - pinSize], [x + pinSize + gap, y - h], [x - w - gap, y - h], [x, y + gap]];
      const positions = candidates.map(([a, b]) => ({ x: clampX(a!), y: clampY(b!) }));
      const at = positions.find((pos) => !obstacles.some((r) => pos.x < r.x + r.w + gap && pos.x + w + gap > r.x && pos.y < r.y + r.h + gap && pos.y + h + gap > r.y)) ?? positions[0]!;
      const tf = `translate3d(${at.x}px, ${at.y}px, 0)`;
      if (tf !== lastTransform) { lastTransform = tf; el.style.transform = tf; }
    };
    paint();
    const unsub = rt.onPaint(paint);
    const ro = new ResizeObserver(() => { layout = measure(); paint(); });
    ro.observe(el); ro.observe(stage);
    for (const o of stage.querySelectorAll<HTMLElement>(OBSTACLES)) ro.observe(o);
    return () => { unsub(); ro.disconnect(); };
  }, [rt, visible, t, draft, view.comment.panelOpen, view.viewport.width]);
  useEffect(() => {
    if (!visible) return;
    const id = t?.id;
    return () => {
      if (document.activeElement === document.body || ref.current?.contains(document.activeElement)) {
        const pin = id ? rt.stage?.querySelector<HTMLElement>(`.screens-pin[data-thread="${CSS.escape(id)}"] .screens-pin-number`) : null;
        (pin ?? rt.stage)?.focus({ preventScroll: true });
      }
    };
  }, [visible, t?.id, rt]);
  if (!visible) return null;
  return <div ref={ref} className="chrome screens-comment-popover" role="region" aria-label={draft ? "New comment" : "Comment thread"}>
    {draft ? <Composer key={draft.id} rt={rt} label="New comment" draftKey={`new:${draft.id}`} disabled={false} />
      : t && <ThreadDetail key={t.id} rt={rt} t={t} doc={doc} view={view} />}
  </div>;
}

function ThreadDetail({ rt, t, doc, view, readOnly = false }: { rt: CanvasRuntime; t: DisplayThread; doc: BaseDoc; view: ViewState; readOnly?: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scrolling = useScrollActivity();
  const followReplies = useRef(true);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const saved = !isUnsaved(t) && !t.removing, target = targetOf(t, doc), closed = threadStatus(t) === "resolved";
  useLayoutEffect(() => { const el = scrollRef.current; if (el && followReplies.current) el.scrollTop = el.scrollHeight; }, [t.comments.length]);
  return <div className="screens-thread-open" data-thread-card={t.id}>
    <div className="screens-thread-head">
      <NumberBadge t={t} doc={doc} /><span className="comment-target" title={target}>{target}</span>
      {!readOnly && <button className="button small" disabled={!saved} onClick={() => dispatch(rt, { kind: "resolve-thread", threadId: t.id, resolved: !closed })}>
        {!closed && <Icon name="check" />}{closed ? "Reopen" : "Resolve"}</button>}
      <button className="icon-button small" aria-label="Close" onClick={() => dispatch(rt, { kind: "open-thread", threadId: null })}><Icon name="x" /></button>
    </div>
    {t.element?.gone && <div className="screens-thread-gone" role="status">{GONE}</div>}
    <div ref={scrollRef} className="screens-thread-messages screens-comment-scroll" role="region" aria-label="Conversation" tabIndex={0} onScroll={(e) => {
      const el = e.currentTarget;
      followReplies.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 16;
      scrolling(el);
    }}>
      {t.comments.map((c, i) => <div key={c.id} className="comment-thread" data-comment={c.id} data-sync={c.sync} style={{ opacity: c.removing ? 0.45 : 1 }}>
        <div className="comment-head">
          <Avatar author={c.author} /><span className="comment-author">{authorName(c.author)}</span><Time at={c.createdAt} />
          {c.sync === "pending" && <span className="spinner screens-mini-spinner" aria-label="Saving" />}
          {c.sync === "failed" && <span className="comment-time" role="status">Not saved</span>}
          <span className="spacer" />
          {!readOnly && <>
            {c.author.kind === "person" && <button className="icon-button small" aria-label="Edit comment" disabled={!saved || c.sync !== "committed"} onClick={() => {
              const key = `edit:${c.id}`;
              if (!rt.commentDrafts.has(key)) rt.commentDrafts.set(key, { text: c.text, expectedText: c.text });
              dispatch(rt, { kind: "edit-comment", commentId: c.id });
            }}><Icon name="pencil" /></button>}
            <button className={confirmDelete === c.id ? "button small" : "icon-button small"} aria-label={i === 0 ? "Delete thread" : "Delete comment"}
              onBlur={() => setConfirmDelete(null)} disabled={!saved || c.sync !== "committed"}
              onClick={() => { if (i === 0 && confirmDelete !== c.id) setConfirmDelete(c.id); else { setConfirmDelete(null); dispatch(rt, { kind: "delete-comment", threadId: t.id, commentId: c.id }); } }}>{confirmDelete === c.id ? "Delete thread?" : <Icon name="trash" />}</button>
          </>}
        </div>
        {view.comment.editingCommentId === c.id && !readOnly
          ? <Composer key={`edit:${c.id}`} rt={rt} label="Edit comment" draftKey={`edit:${c.id}`} disabled={!saved || c.sync !== "committed"} edit />
          : <div className="comment-body">{c.text}</div>}
        {c.view && !readOnly && t.anchor.kind === "item" && <button className="button small screens-comment-show" title={shows(rt, t.anchor.itemId, c.view.contentVersion) ? undefined : "The design changed since. Settings it no longer has are skipped."}
          onClick={() => showView(rt, t.anchor.kind === "item" ? t.anchor.itemId : "", c.view!)}><Icon name="interact" />Show these settings</button>}
      </div>)}
    </div>
    {!readOnly && !view.comment.editingCommentId && <Composer key={`reply:${t.id}`} rt={rt} label="Reply" placeholder={t.resolved ? "Reply to reopen" : "Reply"} quiet={view.comment.quiet} draftKey={`reply:${t.id}`} disabled={!saved} onSubmit={() => { followReplies.current = true; }} />}
  </div>;
}

function Composer({ rt, label, placeholder = label, draftKey, disabled, edit = false, quiet = false, onSubmit }: { rt: CanvasRuntime; label: string; placeholder?: string; quiet?: boolean; draftKey: string; disabled: boolean; edit?: boolean; onSubmit?: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const cached = rt.commentDrafts.get(draftKey);
  const [blank, setBlank] = useState(!cached?.text.trim()), [include, setInclude] = useState(true);
  // A new comment on a design with controls can carry what the person sees: its values and state.
  const anchor = label === "New comment" ? rt.view.comment.draft?.anchor : null, seen = anchor?.kind === "item" ? rt.interact.viewOf(anchor.itemId) : null;
  const resize = () => { const el = ref.current; if (el) { el.style.height = ""; el.style.height = `${Math.min(192, el.scrollHeight)}px`; } };
  useEffect(() => {
    if (disabled || quiet) return;
    const f = requestAnimationFrame(() => {
      ref.current?.focus({ preventScroll: true }); resize();
      if (rt.commentDrafts.get(draftKey)?.text.trim()) rt.dispatch({ type: "comment-composing", on: true });
    });
    return () => cancelAnimationFrame(f);
  }, [disabled, quiet, draftKey, rt]);
  const cancel = () => {
    rt.commentDrafts.delete(draftKey);
    rt.dispatch({ type: "comment-cancel" });
    rt.stage?.focus({ preventScroll: true });
  };
  const send = () => {
    const el = ref.current, value = rt.commentDrafts.get(draftKey);
    if (!el?.value.trim() || disabled) return;
    if (edit && el.value.trim() === value?.expectedText) { cancel(); return; }
    onSubmit?.();
    rt.dispatch({ type: "comment-submit", text: el.value, ...(edit ? { expectedText: value?.expectedText } : {}), ...(include && seen ? { view: seen } : {}) });
    // The pending ledger now owns submitted text, including failed saves and Retry.
    rt.commentDrafts.delete(draftKey);
    if (!edit) { el.value = ""; el.style.height = ""; setBlank(true); }
    if (label === "New comment") rt.stage?.focus({ preventScroll: true });
  };
  return <div className={edit ? "screens-comment-editor" : "screens-comment-editor screens-comment-composer"}>
    <textarea ref={ref} aria-label={label} placeholder={label === "New comment" ? "Add a comment…" : placeholder} defaultValue={cached?.text ?? ""} rows={1} maxLength={5000} disabled={disabled}
      onInput={(e) => {
        const text = e.currentTarget.value;
        rt.commentDrafts.set(draftKey, { ...rt.commentDrafts.get(draftKey), text });
        setBlank(!text.trim()); resize();
        const on = edit ? text !== rt.commentDrafts.get(draftKey)?.expectedText : !!text.trim();
        if (on !== rt.view.comment.composing) rt.dispatch({ type: "comment-composing", on });
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
        else if (e.key === "Escape") { e.preventDefault(); cancel(); }
      }} />
    {seen && <label className="screens-check screens-comment-include"><input type="checkbox" checked={include} onChange={(e) => setInclude(e.currentTarget.checked)} />Include this view and its settings</label>}
    <div className="screens-comment-editor-actions">
      <button className="button small" onClick={cancel}>Cancel</button>
      <button className="button small primary" aria-label={edit ? "Save comment" : "Send"} disabled={blank || disabled} onClick={send}>{edit ? "Save" : label === "New comment" ? "Comment" : "Reply"}</button>
    </div>
  </div>;
}

const shows = (rt: CanvasRuntime, id: string, version: string) => { const it = rt.client.get().committed?.items[id]; return it?.kind === "html-snapshot" && it.contentVersion === version; };
/** Opens the design as it was when the comment was written, with Interact, so the person can go on from there. */
function showView(rt: CanvasRuntime, itemId: string, view: SavedControls) {
  dispatch(rt, { kind: "open-thread", threadId: null });
  if (rt.view.comment.panelOpen) dispatch(rt, { kind: "comments-panel", open: false });
  if (rt.view.focus.mode !== "focused" || rt.view.focus.itemId !== itemId) dispatch(rt, { kind: "focus", itemId });
  dispatch(rt, { kind: "select-tool", tool: "interact" });
  rt.interact.show(itemId, view);
}

const CHAT_SAID: Readonly<Record<ChatResult | "unsaved", string>> = { attached: "Added to your message", asked: "Check your chat", refused: "The chat didn’t take it", copied: "Copied. Paste it to your agent.", failed: "Couldn’t copy", unsaved: "Save your comments first" };

/** Hands the open comments to the agent's chat, or copies them where there is none. The person sends the message. */
function MessageAgent({ rt, doc }: { rt: CanvasRuntime; doc: BaseDoc }) {
  const [said, setSaid] = useState<ChatResult | "unsaved" | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => {
    // A refusal stays, with Copy beside it, until the person does something about it.
    if (!said || said === "refused") return;
    const timer = setTimeout(() => setSaid(null), 2500);
    return () => clearTimeout(timer);
  }, [said]);
  const failed = doc.threads.some((t) => t.sync === "failed" || t.comments.some((c) => c.sync === "failed"));
  const saving = doc.threads.some((t) => (t.sync !== "committed" && t.sync !== "failed") || t.comments.some((c) => c.sync !== "committed" && c.sync !== "failed"));
  const run = async (act: () => Promise<ChatResult | null>) => {
    if (busy) return;
    if (failed) { setSaid("unsaved"); return; }
    setBusy(true);
    try { setSaid(await act()); } finally { setBusy(false); }
  };
  return <div className="screens-comments-foot" data-message-agent={said ?? ""}>
    {said === "refused" && <span className="screens-muted">{CHAT_SAID.refused}</span>}
    <div className="screens-comments-send">
      <button type="button" className="button small" disabled={saving} title="Put your open comments in a message to your agent" onClick={() => void run(() => rt.chat.press())}>
        <span aria-live="polite">{said && said !== "refused" ? CHAT_SAID[said] : "Message agent"}</span></button>
      {said === "refused" && <button type="button" className="button small" onClick={() => void run(() => rt.chat.copy())}>Copy</button>}
    </div>
  </div>;
}

/** One comment in the list: what it asks for, where it is, and the latest reply. */
function ThreadRow({ rt, t, doc, view }: { rt: CanvasRuntime; t: DisplayThread; doc: BaseDoc; view: ViewState }) {
  const first = t.comments[0]!, last = t.comments.at(-1)!, target = targetOf(t, doc), sync = t.sync !== "committed" ? t.sync : t.comments.find((c) => c.sync !== "committed")?.sync;
  return <button className="comment-thread comment-row screens-row-button" data-thread-row={t.id} data-status={threadStatus(t)} aria-label={`Open comment ${numberOf(t, doc)}`}
    aria-pressed={view.comment.activeThreadId === t.id && view.comment.expanded} onClick={() => dispatch(rt, { kind: "open-thread", threadId: t.id })}>
    <NumberBadge t={t} doc={doc} />
    <span className="comment-row-text">
      <span className="comment-row-first">{first.author.kind === "agent" && <b>{authorName(first.author)}: </b>}{first.text}</span>
      <span className="comment-target" title={target}>{target}</span>
      {t.comments.length > 1 && <span className="comment-row-last"><b>{authorName(last.author)}: </b>{last.text}</span>}
      {sync === "failed" && <span className="comment-target">Not saved</span>}
    </span>
  </button>;
}

/** Optional index; playback uses the same thread content without editing controls. */
export function CommentsPanel({ rt, doc, view }: { rt: CanvasRuntime; doc: BaseDoc; view: ViewState }) {
  const present = view.pages.view === "present";
  const scrolling = useScrollActivity();
  const compact = view.viewport.width <= 700, closed = view.comment.showResolved;
  const rows = panelThreads(doc, view).filter((t) => !present || (view.focus.mode === "focused" && t.anchor.kind === "item" && t.anchor.itemId === view.focus.itemId));
  const row = (t: DisplayThread) => (present || compact) && view.comment.expanded && view.comment.activeThreadId === t.id
    ? <div key={t.id} data-thread-row={t.id}><ThreadDetail rt={rt} t={t} doc={doc} view={view} readOnly={present} /></div>
    : <ThreadRow key={t.id} rt={rt} t={t} doc={doc} view={view} />;
  return <div id="screens-comments" className="panel screens-comments-panel" role="region" aria-label="Comments">
    <div className="panel-head">
      <div className="segmented" role="group" aria-label="Show">{[false, true].map((on) => <button key={String(on)} aria-pressed={closed === on} onClick={() => dispatch(rt, { kind: "comment-filter", showResolved: on })}>{on ? "Resolved" : "Open"}</button>)}</div>
      <span className="spacer" />
      <button className="icon-button small" aria-label="Hide comments" onClick={() => dispatch(rt, { kind: "comments-panel", open: false })}><Icon name="x" /></button>
    </div>
    <div className="panel-body screens-comment-scroll" onScroll={(e) => scrolling(e.currentTarget)}>
      {compact && !present && view.comment.draft && <Composer key={view.comment.draft.id} rt={rt} label="New comment" draftKey={`new:${view.comment.draft.id}`} disabled={false} />}
      {!rows.length && !view.comment.draft && <span className="screens-muted">{closed ? "Nothing resolved yet" : "No open comments"}</span>}
      {/* Open lists a resolved comment only while a reply that would reopen it is unsaved. */}
      {closed ? rows.map(row) : (["needs-reply", "open", "done", "resolved"] as const).map((status) => {
        const group = rows.filter((t) => threadStatus(t) === status);
        return group.length > 0 && <section key={status} aria-label={STATUS[status]} data-group={status}>
          <div className="comment-group"><i className="comment-dot" data-status={status} /><span>{STATUS[status]}</span>
            {status === "done" && !present && <button className="button small" title="Move to Resolved" onClick={() => dispatch(rt, { kind: "check-threads", threadIds: group.map((t) => t.id) })}>Clear</button>}</div>
          {group.map(row)}
        </section>;
      })}
    </div>
    {!present && !closed && doc.threads.some((t) => threadStatus(t) === "open") && <MessageAgent rt={rt} doc={doc} />}
  </div>;
}

/** The Comments button's count of open comments, and a dot while something waits for the person. */
export function CommentCount({ threads }: { threads: readonly DisplayThread[] }) {
  const open = threads.filter((t) => !t.resolved).length, waiting = (["needs-reply", "done"] as const).find((s) => threads.some((t) => threadStatus(t) === s));
  return <>{open || ""}{waiting && <i className="comment-dot" data-status={waiting} role="img" aria-label={STATUS[waiting]} />}</>;
}
