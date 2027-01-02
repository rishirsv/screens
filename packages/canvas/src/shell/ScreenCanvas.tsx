import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { currentPosterHash, savedKey } from "@screens/core";
import type { ScreenClient } from "@screens/client";
import { inlineBundle, HOST_CSP, withSaved } from "@screens/frames/inline";
import { appImageCache, appSrcdocCache, imageDataUrl } from "./content.tsx";
import { opening } from "./opening.ts";
import { readItems, writeItems } from "./clipboard.ts";
import {
  HANDLES, PAN_KEYS, PENCIL_COLORS, PRESENT_KEYS, PRESENT_PRELOAD, boundsOf, copyableItem, nextItem, PENCIL_SIZES, TOOLS, policyOf, presentFrame, presentIndex, presentThread, renderDocOf, selectedIds, slotBar, strokeBounds, strokePath,
  type DisplayItem, type DisplayStroke, type FramePresentation, type PagesView, type ViewState,
} from "../engine/index.ts";
import { CanvasRuntime, hitTargetOf, isControl, isEditable, safeStore } from "./runtime.ts";
import { Icon } from "./icons.tsx";
import { dockAt, Grip, SPOTS, useDock, type DockSpot } from "./Dock.tsx";
import { CommentCount, CommentLayer, CommentOverlay, CommentsPanel } from "./Comments.tsx";
import { PieceEditor } from "./Layers.tsx";
import { Compare, InteractPanel, Timeline, useComparing, useTimeline } from "./Interact.tsx";
import { CopyPrompt } from "./CopyPrompt.tsx";
import { Minimap } from "./Minimap.tsx";
import { Filmstrip } from "./Filmstrip.tsx";
import { PresenceLayer, PresenceOverlay, PresenceRoster } from "./Presence.tsx";

/** onRuntime hands the runtime to the bench or the dev test hook. Nothing else reaches it. */
/** leading and trailing are the library shell's controls, placed around the back button and the Screen name. */
export function ScreenCanvas({ client, viewId, onRuntime, leading, trailing, onShortcuts }: { client: ScreenClient; viewId: string; onRuntime?: (rt: CanvasRuntime) => void; leading?: ReactNode; trailing?: ReactNode;
  onShortcuts?: () => void }) {
  const shell = useRef({ onShortcuts });
  shell.current = { onShortcuts };
  const [rt] = useState(() => new CanvasRuntime(client, viewId));
  useEffect(() => { onRuntime?.(rt); return () => rt.dispose(); }, [rt]);
  useSyncExternalStore((cb) => rt.subscribe(cb), () => rt.uiVersion);
  const stageRef = useRef<HTMLDivElement>(null);
  const worldRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const stage = stageRef.current!, world = worldRef.current!;
    rt.stage = stage; rt.world = world; rt.paintCamera();
    const ro = new ResizeObserver(() => { const r = stage.getBoundingClientRect(); rt.dispatch({ type: "resize", viewport: { width: r.width, height: r.height } }); });
    ro.observe(stage);
    const local = (e: { clientX: number; clientY: number }) => { const r = stage.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const sample = (e: PointerEvent) => ({ pointerId: e.pointerId, client: local(e), pressure: e.pressure, pointerType: (e.pointerType || "mouse") as "mouse" | "pen" | "touch" });
    const down = (e: PointerEvent) => {
      const target = hitTargetOf(e.target);
      if (target === "excluded") return;
      if (e.button === 1) e.preventDefault();
      // Take keyboard focus back from any live page, so shortcuts reach the canvas.
      if (document.activeElement !== stage) stage.focus({ preventScroll: true });
      rt.dispatch({ type: "pointer-down", p: sample(e), target, button: e.button, isPrimary: e.isPrimary, shift: e.shiftKey, mod: e.metaKey || e.ctrlKey });
    };
    const move = (e: PointerEvent) => {
      if (!rt.view.gesture) return;
      const c = e.getCoalescedEvents?.() ?? [];
      rt.dispatch({ type: "pointer-move", pointerId: e.pointerId, samples: (c.length ? c : [e]).map(sample), mod: e.metaKey || e.ctrlKey, shift: e.shiftKey });
    };
    const up = (e: PointerEvent) => rt.dispatch({ type: "pointer-up", pointerId: e.pointerId });
    const cancel = (e: PointerEvent) => rt.dispatch({ type: "pointer-cancel", pointerId: e.pointerId });
    // Pointer capture retargets dblclick to the stage, so hit-test the point instead of trusting e.target.
    const dbl = (e: MouseEvent) => { const t = hitTargetOf(document.elementFromPoint(e.clientX, e.clientY)); if (t !== "excluded") rt.dispatch({ type: "double-click", target: t }); };
    const wheel = (e: WheelEvent) => {
      if ((e.target as Element).closest?.(".panel-body, .chrome")) return;
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
      rt.dispatch({ type: "wheel", dx: e.deltaX * k, dy: e.deltaY * k, zoom: e.metaKey ? "cmd" : e.ctrlKey ? "pinch" : "none", client: local(e) });
    };
    // An open dialog keeps every key and clipboard action, even after a click on its text leaves focus on the body.
    const modal = () => document.querySelector("dialog[open]") !== null;
    const key = (e: KeyboardEvent) => {
      if (modal()) return;
      // Annotation surfaces own their navigation and editing keys; Escape still reaches the canvas close chain.
      if (e.key !== "Escape" && (e.target as Element).closest?.(".screens-comments-panel, .screens-comment-popover")) return;
      const editable = isEditable(e.target), control = !editable && isControl(e.target);
      const mod = e.metaKey || e.ctrlKey, arrow = e.key.startsWith("Arrow");
      // Tab walks the items, then lets the browser move focus on to the toolbar, so focus is never trapped.
      const tab = e.key === "Tab" && !mod && !control && nextItem(rt.view, rt.doc(), e.shiftKey) !== null;
      const presentKey = !control && rt.view.pages.view === "present" && rt.doc().layout !== "canvas" && e.key in PRESENT_KEYS;
      const duplicate = mod && !e.shiftKey && e.key.toLowerCase() === "d";
      if (!editable && (presentKey || (PAN_KEYS.has(e.code) && !control) || tab || (arrow && !control) || (mod && (["=", "+", "-", "0", "1", "z", "Z", "a"].includes(e.key) || duplicate || (e.shiftKey && e.code === "KeyC") || e.code === "BracketLeft" || e.code === "BracketRight")) || ((e.key === "Backspace" || e.key === "Delete") && !mod))) e.preventDefault();
      // A held Mod+D makes one copy, not one per key repeat.
      if (e.repeat && (duplicate || PAN_KEYS.has(e.code))) return;
      if (e.key === "?" && !mod && !editable && rt.view.pages.view !== "present" && shell.current.onShortcuts) { shell.current.onShortcuts(); return; }
      rt.dispatch({ type: "key-down", key: e.key, code: e.code, mod, shift: e.shiftKey, editable, control });
    };
    // A mouse click on a toolbar button leaves keyboard focus on the canvas, so Space, Shift and the arrows keep working.
    const keepFocus = (e: MouseEvent) => { if ((e.target as Element).closest?.(".chrome button:not([data-allow-focus])")) e.preventDefault(); };
    const keyUp = (e: KeyboardEvent) => rt.dispatch({ type: "key-up", code: e.code });
    const blur = () => setTimeout(() => rt.dispatch({ type: "window-blur", activeFrameItem: rt.itemForActiveFrame() }), 0);
    // Image files: a drop lands where it is released; a paste lands in the middle of the view. While files are dragged over
    // the window, frames take no pointer events, so a drop over a live snapshot reaches the canvas.
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    let depth = 0;
    const dragEnter = (e: DragEvent) => { if (hasFiles(e)) { depth++; stage.setAttribute("data-files-over", ""); } };
    const dragLeave = (e: DragEvent) => { if (hasFiles(e) && --depth <= 0) { depth = 0; stage.removeAttribute("data-files-over"); } };
    const dragOver = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer!.dropEffect = stage.contains(e.target as Node) ? "copy" : "none"; } };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); depth = 0; stage.removeAttribute("data-files-over");
      if (stage.contains(e.target as Node) && hitTargetOf(e.target) !== "excluded") void rt.dropImages([...e.dataTransfer!.files], local(e));
    };
    // A right-click, a Control-click on a Mac, or the menu key, which acts on the selection.
    const menu = (e: MouseEvent) => {
      if (!rt.onMenu || rt.view.pages.view === "present") return;
      const sel = selectedIds(rt.view), byKey = (e as PointerEvent).pointerId === -1;
      let target = hitTargetOf(e.target), at = { x: e.clientX, y: e.clientY };
      if (byKey && target !== "excluded" && sel.length) {
        target = { kind: "item", itemId: sel[0]!, part: "surface" };
        const r = stage.querySelector(`[data-item="${CSS.escape(sel[0]!)}"]`)?.getBoundingClientRect();
        if (r) at = { x: Math.max(0, r.left), y: Math.max(0, r.top) };
      }
      if (target === "excluded" || target.kind === "thread") return;
      e.preventDefault();
      if (document.activeElement !== stage) stage.focus({ preventScroll: true });
      rt.dispatch({ type: "command", command: { kind: "menu-target", target } });
      rt.onMenu(target, at);
    };
    stage.addEventListener("contextmenu", menu);
    // Selected text keeps the browser's own copy.
    const copy = (e: ClipboardEvent) => {
      if (modal() || isEditable(e.target) || !e.clipboardData || getSelection()?.isCollapsed === false || rt.view.pages.view === "present") return;
      const its = selectedIds(rt.view).map((id) => rt.doc().byId.get(id)).filter((it) => !!it && !it.removing);
      if (!its.length) return;
      e.preventDefault();
      writeItems(e.clipboardData, { screenId: client.screenId, itemIds: its.map((it) => it!.id) }, its.map((it) => it!.title));
    };
    addEventListener("copy", copy);
    const paste = (e: ClipboardEvent) => {
      if (modal() || isEditable(e.target)) return;
      const items = readItems(e.clipboardData);
      if (items) {
        e.preventDefault();
        if (items.screenId !== client.screenId) rt.dispatch({ type: "command", command: { kind: "paste-items", itemIds: items.itemIds, from: items.screenId } });
        else if (!items.itemIds.some((id) => rt.doc().byId.has(id))) rt.onNotice?.("The copied designs were deleted");
        else rt.dispatch({ type: "command", command: { kind: "paste-items", itemIds: items.itemIds } });
        return;
      }
      if (!e.clipboardData?.files.length) return;
      e.preventDefault();
      void rt.dropImages([...e.clipboardData.files], null);
    };
    addEventListener("dragenter", dragEnter); addEventListener("dragleave", dragLeave); addEventListener("dragover", dragOver); addEventListener("drop", drop);
    addEventListener("paste", paste);
    // Leaving fullscreen (the browser's own Escape included) ends Present.
    const fullscreen = () => { if (!document.fullscreenElement && rt.view.pages.view === "present") rt.dispatch({ type: "command", command: { kind: "pages-view", view: "scroll" } }); };
    document.addEventListener("fullscreenchange", fullscreen);
    stage.addEventListener("pointerdown", down);
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerup", up);
    stage.addEventListener("pointercancel", cancel);
    stage.addEventListener("lostpointercapture", (e) => { if (rt.view.gesture?.pointerId === e.pointerId) cancel(e); });
    stage.addEventListener("dblclick", dbl);
    stage.addEventListener("wheel", wheel, { passive: false });
    addEventListener("keydown", key);
    addEventListener("keyup", keyUp);
    addEventListener("mousedown", keepFocus, true);
    addEventListener("blur", blur);
    return () => { ro.disconnect(); removeEventListener("dragenter", dragEnter); removeEventListener("dragleave", dragLeave); removeEventListener("dragover", dragOver);
      removeEventListener("drop", drop); removeEventListener("paste", paste); removeEventListener("copy", copy); stage.removeEventListener("contextmenu", menu); document.removeEventListener("fullscreenchange", fullscreen); removeEventListener("keydown", key); removeEventListener("keyup", keyUp); removeEventListener("mousedown", keepFocus, true); removeEventListener("blur", blur); };
  }, [rt]);

  const v = rt.view, st = client.get();
  const base = rt.doc();
  const [compactLayersOpen, setCompactLayersOpen] = useState(false);
  // On a wide canvas the person's choice to hide Layers holds across focus; on a compact one it starts closed each time.
  const [wideLayersOpen, setWideLayersOpen] = useState(() => { try { return localStorage.getItem("screens.layersOpen") !== "0"; } catch { return true; } });
  const [minimapOpen, setMinimapOpen] = useState(() => safeStore.get("screens.minimapOpen") === "1");
  const toggleMinimap = () => {
    safeStore.set("screens.minimapOpen", minimapOpen ? "0" : "1");
    setMinimapOpen(!minimapOpen);
  };
  const compactCanvas = v.viewport.width <= 700;
  const focusId = v.focus.mode === "focused" ? v.focus.itemId : null;
  useEffect(() => { setCompactLayersOpen(false); }, [focusId]);
  // The optional index is independent of comment placement and the active bubble.
  const commentsOpen = v.comment.panelOpen;
  const toggleComments = () => rt.dispatch({ type: "command", command: { kind: "comments-panel", open: !commentsOpen } });
  const layersOpen = compactCanvas ? compactLayersOpen : wideLayersOpen;
  const toggleLayers = () => {
    if (compactCanvas) { setCompactLayersOpen(!compactLayersOpen); return; }
    setWideLayersOpen(!wideLayersOpen); try { localStorage.setItem("screens.layersOpen", wideLayersOpen ? "0" : "1"); } catch { /* ignore */ }
  };
  // On a wide canvas an open side panel takes its own strip, so a focused object fits beside it instead of under it.
  // Only an HTML object has layers, so a focused image keeps the full width.
  const hasLayers = !focusId || st.committed?.items[focusId]?.kind === "html-snapshot";
  // The side follows the pointer: Move edits layers, Interact tries the design. Other tools keep the side that was open.
  const lastSide = useRef<"layers" | "interact">("layers");
  if (v.tool === "move" || v.tool === "interact") lastSide.current = v.tool === "move" ? "layers" : "interact";
  const side = lastSide.current;
  const [interactOpen, setInteractOpen] = useState(true);
  useEffect(() => { if (v.tool === "interact") setInteractOpen(rt.view.viewport.width > 700); }, [v.tool, focusId]);
  const sideOpen = side === "interact" ? interactOpen : layersOpen;
  const toggleSide = (to: "layers" | "interact") => {
    const showing = side === to && sideOpen && !commentsOpen;
    if (commentsOpen) toggleComments();
    if (side !== to || (showing ? false : v.tool !== "move" && v.tool !== "interact")) rt.dispatch({ type: "command", command: { kind: "select-tool", tool: to === "layers" ? "move" : "interact" } });
    if (to === "interact") setInteractOpen(!showing); else if (layersOpen === showing) toggleLayers();
  };
  const trying = focusId !== null && hasLayers && side === "interact" && v.pages.view !== "present";
  const timeline = useTimeline(rt, trying ? focusId : null) && !(compactCanvas && sideOpen), comparing = useComparing(rt);
  const [timelineHeight, setTimelineHeight] = useState(0);
  const sidePanel = compactCanvas ? null : commentsOpen || (trying && sideOpen) ? "--panel-width" : layersOpen && hasLayers && !trying ? "--inspector-width" : null;
  const sheet = compactCanvas && trying && sideOpen && !commentsOpen ? Math.round(v.viewport.height * SHEET) : 0;
  useLayoutEffect(() => {
    const tokens = getComputedStyle(stageRef.current!), px = (name: string) => parseFloat(tokens.getPropertyValue(name)) || 0;
    rt.dispatch({ type: "side-panel", width: sidePanel ? px(sidePanel) + px("--chrome-inset") : 0, height: sheet || (timelineHeight ? timelineHeight + px("--chrome-inset") : 0) });
  }, [rt, sidePanel, sheet, timelineHeight]);
  // The filmstrip accompanies a focused slide. Hiding it is the person's choice and holds across Screens.
  const [filmOpen, setFilmOpen] = useState(() => { try { return localStorage.getItem("screens.filmstrip") !== "0"; } catch { return true; } });
  const toggleFilm = () => { setFilmOpen(!filmOpen); try { localStorage.setItem("screens.filmstrip", filmOpen ? "0" : "1"); } catch { /* ignore */ } };
  const selectedItemId = v.selection.kind === "items" && v.selection.ids.length === 1 ? v.selection.ids[0] : null;
  const g = v.gesture;
  const paged = base.layout !== "canvas", pol = policyOf(base.layout, v.pages.view), presenting = paged && v.pages.view === "present";
  // The tool and zoom bars move between spots; the page controls hold bottom-left in Presentations and Documents.
  const [toolsSpot, setToolsSpot] = useDock("screens.dock.tools", "bottom-center"), [zoomSpot, setZoomSpot] = useDock("screens.dock.zoom", "bottom-right");
  const pagesHold: DockSpot[] = paged && !presenting ? ["bottom-left"] : [];
  const zoomAt = dockAt(zoomSpot, "bottom-right", pagesHold), toolsAt = dockAt(toolsSpot, "bottom-center", [...pagesHold, zoomAt]);
  // Present keeps the slides on either side decoded as posters, so a step shows a sharp poster at once.
  const at = presenting ? presentIndex(v, base) : -1;
  const preload = new Set(presenting ? base.items.slice(Math.max(0, at - PRESENT_PRELOAD), at + PRESENT_PRELOAD + 1).map((it) => it.id) : []);
  const bar = paged && g?.kind === "item-drag" && g.reorder && g.dragging && g.slot !== null ? slotBar(base.layout as "slides" | "a4", base.items, new Set(g.initial.keys()), g.slot, v.viewport.width) : null;
  useEffect(() => { if (!presenting && document.fullscreenElement) void document.exitFullscreen().catch(() => {}); }, [presenting]);
  const setView = (view: PagesView) => {
    rt.dispatch({ type: "command", command: { kind: "pages-view", view } });
    // Fullscreen needs the button press itself; a host that refuses leaves Present filling the window.
    if (view === "present" && rt.view.pages.view === "present") void stageRef.current?.requestFullscreen?.().catch(() => {});
  };
  // Pieces are edited on the focused object, and on a page as soon as it is the one selected: a slide needs no mode to edit.
  const editing = focusId ?? (paged && v.pages.view === "scroll" ? selectedItemId : null) ?? null;
  const editId = editing && st.committed?.items[editing]?.kind === "html-snapshot" ? editing : null;
  const film = base.layout === "slides" && !presenting && focusId !== null && filmOpen;
  const doc = renderDocOf(base, g?.kind === "item-drag" || g?.kind === "item-resize" ? g.preview : null);
  const hasCanvasAnnotations = !paged && (
    base.strokes.some((stroke) => stroke.anchor.kind === "world" || doc.byId.has(stroke.anchor.itemId)) ||
    base.threads.some((thread) => presentThread(thread, v, doc).visible) ||
    g?.kind === "stroke" || v.comment.draft !== null
  );
  const guides = g?.kind === "item-drag" || g?.kind === "item-resize" ? g.guides : [];
  // Frames keep one DOM order (by id) and stack by z-index. Moving an iframe's node reloads it, so a reorder must not.
  // On large canvases, far-offscreen non-live frames stay unmounted until the viewport approaches them.
  const rank = new Map(doc.items.map((it, i) => [it.id, i + 1]));
  let mounted = doc.items;
  if (doc.items.length > 48 && !presenting) {
    const pinned = new Set(v.selection.kind === "items" ? v.selection.ids : []);
    if (focusId) pinned.add(focusId);
    if (v.interacting) pinned.add(v.interacting);
    if (v.editing?.kind === "item-title") pinned.add(v.editing.itemId);
    mounted = doc.items.filter((it) => rt.isMounted(it.rect) || rt.frames.live.has(it.id) || pinned.has(it.id) || it.removing || preload.has(it.id));
  }
  const byId = [...mounted].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const fa = st.frameAccess;
  const failures = [...st.pending.values()].filter((e) => e.outcome.status === "failed");
  const pendingCount = [...st.pending.values()].filter((e) => e.outcome.status !== "failed").length;
  // Several selected frames resize together through one box around them; a single frame carries its own handles.
  const sel = v.selection.kind === "items" ? v.selection.ids.map((id) => doc.items.find((it) => it.id === id)).filter((it) => !!it) : [];
  const box = pol.handles && sel.length > 1 && v.tool === "move" && v.focus.mode === "none" && !sel.some((it) => it!.removing)
    ? boundsOf(sel.map((it) => it!.rect)) : null;
  const cursor = v.holdPanning || v.tool === "hand" ? (g?.kind === "pan" ? "grabbing" : "grab") : v.tool === "pencil" || v.tool === "comment" ? "crosshair" : "default";

  return (
    <>
    <div ref={stageRef} className="stage screens-stage" tabIndex={-1} data-filmstrip={film ? "" : undefined} data-tool={v.tool} data-dragging={g ? "" : undefined} data-layout={base.layout} data-tools-dock={toolsAt}
      data-pages={paged ? v.pages.view : undefined} style={{ cursor: presenting ? "default" : cursor }}>
      <div ref={worldRef} className="world" data-hit="bg">
        <div className="frame-layer">
          {byId.map((it) => {
            const load = rt.frames.load.get(it.id);
            const p = presentFrame(it, v, load === "ready");
            return <FrameView key={it.id} rt={rt} item={it} p={p} z={rank.get(it.id)!} live={rt.frames.live.has(it.id)} load={load} gen={rt.frames.gen.get(it.id) ?? 0}
              frameOrigin={fa?.origin ?? null} frameCapability={fa?.capability ?? null} editing={v.editing?.kind === "item-title" && v.editing.itemId === it.id}
              handles={pol.handles && p.selected && v.tool === "move" && !p.focused && !it.removing && v.focus.mode === "none"} page={paged} preload={preload.has(it.id)} />;
          })}
        </div>
        {!presenting && <StrokeLayer byId={doc.byId} strokes={base.strokes} view={v} />}
        {!presenting && <PresenceLayer rt={rt} roster={st.roster} skew={st.rosterSkew} items={doc.items} hidden={rt.hiddenParticipants} drafts={st.drafts} following={v.following} />}
        {!presenting && <CommentLayer rt={rt} doc={doc} view={v} />}
        {bar && <div className="screens-slot-bar" style={{ left: bar.x, top: bar.y, height: bar.h }} />}
        {guides.map((gd, i) => (
          <div key={i} className="guide" style={gd.axis === "x"
            ? { left: gd.pos, top: gd.start, width: `calc(1px * var(--inv))`, height: gd.end - gd.start }
            : { top: gd.pos, left: gd.start, height: `calc(1px * var(--inv))`, width: gd.end - gd.start }} />
        ))}
        {box && <div className="selection-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }}><Handles /></div>}
        {g?.kind === "marquee" && g.rect && <div className="marquee" style={{ left: g.rect.x, top: g.rect.y, width: g.rect.w, height: g.rect.h, boxShadow: "0 0 0 calc(1px * var(--inv)) var(--accent)" }} />}
      </div>

      <CommentOverlay rt={rt} doc={doc} view={v} />
      {comparing && <Compare rt={rt} />}
      {timeline && <Timeline key={focusId} rt={rt} itemId={focusId!} onHeight={setTimelineHeight} />}

      {st.committed && base.items.length === 0 && !hasCanvasAnnotations && !st.roster.some((p) => p.incoming) && (
        <div className="screens-center"><div className="empty-state"><Icon name="layout" /><h2>{base.layout === "slides" ? "Empty presentation" : base.layout === "a4" ? "Empty document" : "Empty canvas"}</h2>
          <CopyPrompt text={`Open my Screen “${base.title}” (${client.screenId}) in Screens, then ask me what ${base.layout === "slides" ? "the presentation should be about" : base.layout === "a4" ? "the document should be about" : "to design"}.`} />
        </div></div>
      )}

      <div className="chrome top-left screens-row screens-canvas-head">
        {leading}
        <a className="icon-button" href="/" aria-label="Library" title="Library"><Icon name="back" /></a>
        <ScreenName rt={rt} title={base.title} editing={v.editing?.kind === "screen-name"} />
        {trailing}
        {(pendingCount > 0 || base.titleSync === "pending") && <span className="screens-saving" role="status"><span className="spinner" /> Saving</span>}
      </div>

      {paged && !presenting && (
        <div className="chrome bottom-left shell screens-pages-controls">
          <div className="segmented" role="tablist" aria-label="View">
            {(["scroll", "grid"] as const).map((view) => (
              <button key={view} role="tab" aria-selected={v.pages.view === view} onClick={() => setView(view)}>{view === "scroll" ? "Scroll" : "Grid"}</button>
            ))}
          </div>
          {base.layout === "slides" && <button className="tool" aria-label="Present" title="Present" disabled={!base.items.length} onClick={() => setView("present")}><Icon name="play" /></button>}
        </div>
      )}

      {presenting && <div className="chrome screens-present-controls shell" role="toolbar" aria-label="Presentation">
        <button className="button small" aria-label="Previous slide" disabled={at <= 0} onClick={() => rt.dispatch({ type: "key-down", key: "ArrowLeft", code: "ArrowLeft", mod: false, shift: false, editable: false, control: false })}>Previous</button>
        <span className="screens-slide-position" aria-live="polite">{at + 1} / {base.items.length}</span>
        <button className="button small" aria-label="Next slide" disabled={at >= base.items.length - 1} onClick={() => rt.dispatch({ type: "key-down", key: "ArrowRight", code: "ArrowRight", mod: false, shift: false, editable: false, control: false })}>Next</button>
        <span className="shell-divider" />
        <button className="icon-button" aria-label="Exit presentation" title="Exit presentation (Esc)" onClick={() => setView("scroll")}><Icon name="x" /></button>
      </div>}

      <div className="chrome screens-stack screens-tools" data-dock={toolsAt}>
        <div className="shell" role="toolbar" aria-label="Tools">
          <Grip label="Move toolbar" spot={toolsAt} open={SPOTS.filter((s) => s !== zoomAt && !pagesHold.includes(s))} onDock={setToolsSpot} />
          {TOOLS.filter((t) => t.available(v.capabilities) && (pol.marks || t.id === "move" || t.id === "interact" || t.id === "hand")).map((t) => (
            <button key={t.id} className="tool" aria-label={`${t.label} (${t.key.toUpperCase()})`} title={t.id === "hand" ? "Hand (H, or hold Space)" : `${t.label} (${t.key.toUpperCase()})`}
              aria-pressed={t.id === "hand" ? v.tool === "hand" || v.holdPanning : v.tool === t.id && !v.holdPanning}
              onClick={() => rt.dispatch({ type: "command", command: { kind: "select-tool", tool: t.id } })}>
              <Icon name={t.id} />
            </button>
          ))}
          <button className="tool" aria-label="Focus selection" aria-pressed={focusId !== null} title={focusId ? "Exit focus (F)" : "Focus selection (F)"}
            disabled={!focusId && (!selectedItemId || base.byId.get(selectedItemId)?.kind !== "html-snapshot")}
            onClick={() => {
              if (focusId) rt.dispatch({ type: "command", command: { kind: "exit-focus" } });
              else if (selectedItemId) rt.dispatch({ type: "command", command: { kind: "focus", itemId: selectedItemId } });
            }}><Icon name="focus" /></button>
          <span className="shell-divider" />
          <button className="tool" data-copy-image="" data-state={rt.copy?.state} aria-label={rt.copy?.state === "copied" ? "Copied" : "Copy as image (⇧⌘C)"} title="Copy as image (⇧⌘C)"
            disabled={!copyableItem(v, base)} onClick={() => rt.dispatch({ type: "command", command: { kind: "copy-image" } })}>
            <Icon key={rt.copy?.state === "copied" ? "check" : "camera"} name={rt.copy?.state === "copied" ? "check" : "camera"} />
          </button>
        </div>
        {v.tool === "pencil" && (
          <div className="shell screens-pencil" role="group" aria-label="Pencil color">
            {PENCIL_COLORS.map((c) => (
              <button key={c.hex} className="tool" aria-label={c.name} title={c.name} aria-pressed={v.pencil.color === c.hex}
                onClick={() => rt.dispatch({ type: "command", command: { kind: "pencil-color", color: c.hex } })}>
                <span className="screens-swatch" style={{ background: c.hex }} />
              </button>
            ))}
            <span className="shell-divider" />
            <span role="group" aria-label="Pencil thickness" className="screens-row">
              {PENCIL_SIZES.map((s) => (
                <button key={s} className="tool" aria-label={`${s}`} title={`Thickness ${s}`} aria-pressed={v.pencil.size === s}
                  onClick={() => rt.dispatch({ type: "command", command: { kind: "pencil-size", size: s } })}>
                  <span className="screens-dot" style={{ width: Math.min(16, s), height: Math.min(16, s) }} />
                </button>
              ))}
            </span>
          </div>
        )}
      </div>

      {minimapOpen && !presenting && !focusId && <Minimap rt={rt} doc={doc} />}
      <div className="chrome screens-zoom" data-dock={zoomAt}>
        <div className="shell">
          <Grip label="Move zoom controls" spot={zoomAt} open={SPOTS.filter((s) => s !== toolsAt && !pagesHold.includes(s))} onDock={setZoomSpot} />
          <button className="tool" aria-label="Minimap" title="Minimap" aria-pressed={minimapOpen} disabled={focusId !== null} onClick={toggleMinimap}><Icon name="map" /></button>
          <button className="tool" aria-label="Theme" title="Theme" onClick={() => rt.setTheme(v.theme === "dark" ? "light" : "dark")}><Icon name={v.theme === "dark" ? "sun" : "moon"} /></button>
          {onShortcuts && <button className="tool screens-shortcuts-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={onShortcuts}><Icon name="keyboard" /></button>}
          <span className="shell-divider" />
          <button className="tool" aria-label="Zoom out" title="Zoom out" onClick={() => rt.dispatch({ type: "command", command: { kind: "zoom-out" } })}><Icon name="minus" /></button>
          <button className="zoom-value" aria-label="Fit all" title="Fit all" ref={(el) => { rt.zoomLabel = el; rt.paintCamera(); }} onClick={() => rt.dispatch({ type: "command", command: { kind: "fit-all" } })} />
          <button className="tool" aria-label="Zoom in" title="Zoom in" onClick={() => rt.dispatch({ type: "command", command: { kind: "zoom-in" } })}><Icon name="plus" /></button>
        </div>
      </div>

      {!presenting && <PresenceOverlay rt={rt} roster={st.roster} items={doc.items} following={v.following} />}
      <div className="chrome top-right screens-stack screens-right">
        <div className="shell screens-right-actions">
          {!presenting && focusId && <>
            <div className="screens-focus-actions" role="group" aria-label="Focus controls">
              {base.layout === "slides" && <button className="button" aria-label="Slides" title="Slides" aria-expanded={filmOpen} onClick={toggleFilm}><Icon name="presentation" /><span>Slides</span></button>}
              {editId && <button className="button" aria-label="Layers" title="Layers" aria-expanded={side === "layers" && layersOpen && !commentsOpen} onClick={() => toggleSide("layers")}><Icon name="panel" /><span>Layers</span></button>}
              {editId && <button className="button" aria-label="Interact" title="Interact (I)" aria-expanded={side === "interact" && interactOpen && !commentsOpen} onClick={() => toggleSide("interact")}><Icon name="interact" /><span>Interact</span></button>}
              <button className="button" aria-label="Exit focus" title="Exit focus (Esc)" onClick={() => rt.dispatch({ type: "command", command: { kind: "exit-focus" } })}><Icon name="x" /><span>Exit focus</span></button>
            </div>
            <span className="shell-divider" />
          </>}
          <button className="button screens-comments-toggle" aria-label="Comments" title="Comments" aria-controls="screens-comments" aria-expanded={commentsOpen} onClick={toggleComments}><Icon name="comment" /><CommentCount threads={base.threads.filter((t) => !presenting || (t.anchor.kind === "item" && t.anchor.itemId === focusId))} /></button>
        </div>
        {!presenting && st.roster.length > 0 && <PresenceRoster rt={rt} roster={st.roster} skew={st.rosterSkew} items={doc.items} following={v.following} hidden={rt.hiddenParticipants} />}
        {!presenting && editId && v.tool !== "interact" && !trying && <PieceEditor key={editId} rt={rt} itemId={editId} panel={focusId !== null && layersOpen && !commentsOpen} />}
        {trying && sideOpen && !commentsOpen && <InteractPanel key={focusId} rt={rt} itemId={focusId!} onClose={() => setInteractOpen(false)} />}
        {commentsOpen && <CommentsPanel rt={rt} doc={base} view={v} />}
      </div>

      <div className="chrome bottom-center screens-stack screens-toasts">
        {rt.copy?.state === "failed" && <div className="toast error" role="alert"><Icon name="alert" />Couldn't copy image</div>}
        {rt.copy?.state === "saved" && <div className="toast" role="status"><Icon name="image" />This app blocks copying, so the image went to a file</div>}
        {st.connection === "reconnecting" && <div className="toast" role="status"><span className="spinner" />Reconnecting…</div>}
        {failures.slice(-1).map((f) => (
          <div key={f.opId} className="toast error screens-failure-toast" role="alert">
            <Icon name="alert" /><span>{f.outcome.status === "failed" && f.outcome.error.message.includes("Disk full.") ? "Disk full. Free some space and retry." : failureText(f.op.type, f.outcome.status === "failed" ? f.outcome.error.code : "")}</span>
            <div className="screens-failure-actions">
              {f.op.type !== "undo" && f.op.type !== "redo" && <button className="button small" onClick={() => client.retry(f.opId)}>Retry</button>}
              <DiscardChange onDiscard={() => client.dismiss(f.opId)} />
            </div>
          </div>
        ))}
      </div>
    </div>
    {film && <Filmstrip rt={rt} items={base.items} current={focusId} />}
    </>
  );
}

function DiscardChange({ onDiscard }: { onDiscard: () => void }) {
  const [armed, setArmed] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!armed) return;
    const outside = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setArmed(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") setArmed(false); };
    addEventListener("click", outside);
    addEventListener("keydown", escape, true);
    return () => { removeEventListener("click", outside); removeEventListener("keydown", escape, true); };
  }, [armed]);
  return <button ref={ref} data-allow-focus className="button small screens-danger" aria-label="Discard unsaved change" onBlur={() => setArmed(false)} onClick={() => {
    if (armed) onDiscard(); else setArmed(true);
  }}>{armed ? "Discard? Can't undo" : "Discard"}</button>;
}

function failureText(op: string, code: string): string {
  if (op === "undo" || op === "redo") return code === "conflict" ? `Can't ${op}: it changed since` : `Couldn't ${op}`;
  if (code === "upload") return "Couldn't upload";
  return code === "conflict" ? "Couldn't save: it changed since" : "Couldn't save";
}

interface FrameProps {
  readonly rt: CanvasRuntime; readonly item: DisplayItem; readonly p: FramePresentation; readonly z: number;
  readonly live: boolean; readonly load: string | undefined; readonly gen: number;
  readonly frameOrigin: string | null; readonly frameCapability: string | null; readonly editing: boolean; readonly handles: boolean;
  /** A page of a Presentation or Document: images fit inside it. preload: kept decoded while presenting. */
  readonly page: boolean; readonly preload: boolean;
}
/** Re-renders only when its own item, presentation or frame state changes: a resize repaints one frame, not all. */
const FrameView = memo(function FrameView({ rt, item, p, z, live, load, gen, frameOrigin, frameCapability, editing, handles, page, preload }: FrameProps) {
  const classes = ["frame", item.kind === "reference-image" && "reference", page && "page", p.showActions && !p.focused && item.kind === "html-snapshot" && "has-actions", p.selected && "selected", p.multiSelected && "multi-selected",
    p.interacting && "interacting", item.sync === "failed" && "failed", load === "failed" && "failed"].filter(Boolean).join(" ");
  const bridge = rt.client.transportKind === "app";
  const savedItem = rt.client.get().committed?.items[item.id];
  const [srcdoc, setSrcdoc] = useState<{ version: string; html: string } | null>(null);
  const [content, setContent] = useState<{ hash: string; url: string } | null>(null);
  const [renderedPoster, setRenderedPoster] = useState<{ key: string; hash: string } | null>(null);
  const [loadedPoster, setLoadedPoster] = useState<{ src: string; width: number; height: number } | null>(null);
  const saved = savedItem?.kind === "html-snapshot" && savedItem.contentVersion === item.contentVersion ? savedItem : null;
  const surfaceRef = useRef<HTMLDivElement>(null);
  const size = saved ? `${saved.width}x${saved.height}` : null, values = savedKey(saved?.saved);
  const posterKey = saved ? `${saved.contentVersion}:${size}:${values}` : null;
  const sizedHash = renderedPoster?.key === posterKey ? renderedPoster.hash : null;
  const imageHash = item.kind === "reference-image" ? item.assetHash : sizedHash ?? item.posterHash;
  const cachedContentUrl = bridge && imageHash && !(item.kind === "reference-image" && item.sync !== "committed") ? appImageCache.get(imageHash) : null;
  const contentUrl = cachedContentUrl ?? (content?.hash === imageHash ? content.url : null);
  const posterSrc = imageHash ? (bridge ? contentUrl : `/content/${imageHash}`) : !bridge && saved
    ? `/poster/${rt.client.screenId}/${item.id}/${saved.contentVersion}?s=${saved.width}x${saved.height}${values && `&k=${values}`}` : null;
  // Allow for rounding to a whole image pixel when comparing a reduced poster with its frame.
  const posterLoaded = loadedPoster !== null && loadedPoster.src === posterSrc;
  const posterFits = posterLoaded && Math.abs(loadedPoster.width * item.height - loadedPoster.height * item.width) <= Math.max(item.width, item.height);
  // The stored image remains a fallback. Request only the committed viewport, once the frame is visible.
  const atSavedSize = saved?.width === item.width && saved.height === item.height;
  const stale = !!saved?.posterHash && !page && !currentPosterHash(saved) && !sizedHash;
  useEffect(() => {
    if (!posterKey || !item.contentVersion || !size || !atSavedSize || sizedHash || !(stale || (bridge && !item.posterHash))) return;
    let active = true;
    const version = item.contentVersion;
    const request = () => {
      const start = opening?.now();
      rt.client.poster(item.id, version, size).then((p) => {
        opening?.duration("poster.answer", start, { itemId: item.id, hash: p.hash });
        if (active && p.hash) setRenderedPoster({ key: posterKey, hash: p.hash });
      }).catch(() => {});
    };
    const observer = stale ? new IntersectionObserver(([entry], obs) => {
      if (entry?.isIntersecting && active) { obs.disconnect(); request(); }
    }) : null;
    if (observer) observer.observe(surfaceRef.current!); else request();
    return () => { active = false; observer?.disconnect(); };
  }, [bridge, item.id, item.posterHash, item.contentVersion, posterKey, size, sizedHash, stale, atSavedSize, rt]);
  useEffect(() => {
    if (!bridge || !imageHash || (item.kind === "reference-image" && item.sync !== "committed")) { setContent(null); return; }
    if (cachedContentUrl !== null) return;
    let active = true;
    const start = opening?.now();
    appImageCache.load(imageHash, async () => {
      const bytes = await rt.client.readContent(imageHash);
      opening?.duration("poster.bytes", start, { itemId: item.id, bytes: bytes.byteLength });
      const encode = opening?.now();
      const url = imageDataUrl(bytes);
      opening?.duration("poster.data-url", encode, { itemId: item.id, bytes: bytes.byteLength });
      return url;
    }).then((url) => { if (active) setContent({ hash: imageHash, url }); })
      .catch(() => { opening?.mark("poster.failed", { itemId: item.id }); });
    return () => { active = false; };
  }, [bridge, imageHash, item.kind, item.sync, rt]);
  // Only a new committed bundle needs inlining. Moving or resizing creates a new item with the same bytes.
  const version = bridge && live ? saved?.contentVersion : undefined;
  const resolvedSrcdoc = !version ? null : srcdoc?.version === version ? srcdoc.html : appSrcdocCache.get(version);
  useEffect(() => {
    if (!version || !saved) { setSrcdoc(null); return; }
    let active = true;
    const run = async () => {
      const html = await appSrcdocCache.load(version, async () => {
        const readStart = opening?.now();
        const uniqueHashes = [...new Set(Object.values(saved.assetManifest).map((a) => a.hash))];
        const entries = await Promise.all(uniqueHashes.map(async (h) => [h, await rt.client.readContent(h)] as const));
        opening?.duration("bundle.read", readStart, { itemId: item.id, gen, files: entries.length, bytes: entries.reduce((n, [, b]) => n + b.byteLength, 0) });
        const files = new Map(entries);
        const inlineStart = opening?.now();
        const inlined = inlineBundle(saved.entry, saved.assetManifest, (h) => files.get(h) ?? null).html;
        opening?.duration("bundle.inline", inlineStart, { itemId: item.id, gen, chars: inlined.length });
        const csp = HOST_CSP("'none'").replace(/; frame-ancestors .*/, "");
        return `<meta http-equiv="Content-Security-Policy" content="${csp}">${inlined}`;
      });
      if (active) { opening?.mark("srcdoc.prepared", { itemId: item.id, gen }); setSrcdoc({ version, html }); }
    };
    void run().catch(() => { opening?.mark("bundle.failed", { itemId: item.id, gen }); if (active) setSrcdoc(null); });
    return () => { active = false; };
  }, [version, rt]);
  // A page starts with the values saved when it mounted. Values kept later reach it as messages, so it never reloads for them.
  const srcDoc = useRef<{ key: string; html: string } | null>(null), mount = `${item.contentVersion}:${gen}`;
  if (resolvedSrcdoc !== null && srcDoc.current?.key !== mount) srcDoc.current = { key: mount, html: withSaved(resolvedSrcdoc, saved?.saved) };
  const [kept, setKept] = useState<HostSource | null>(null);
  let surface: ReactNode = null, current: HostSource | null = null;
  if (item.kind === "reference-image" && item.assetHash) surface = <img src={(item.sync !== "committed" && rt.localImage(item.assetHash)) || (bridge ? contentUrl ?? undefined : `/content/${item.assetHash}`)} alt="" draggable={false} />;
  else {
    const key = mount;
    const source: HostSource | null = bridge ? (live && resolvedSrcdoc !== null && srcDoc.current?.key === mount ? { key, srcDoc: srcDoc.current.html } : null)
      : live && frameOrigin && frameCapability && item.contentVersion ? { key, src: `${frameOrigin}/host/${rt.client.screenId}/${item.id}/${item.contentVersion}?gen=${gen}&cap=${frameCapability}` } : null;
    current = load === "ready" ? source : null;
    // An edit loads the new version under the one on screen, and swaps when it is ready: the page never blinks to its poster.
    // The two are keyed siblings, so React leaves the old page's node where it is. Moving an iframe reloads it.
    const swapping = live && kept !== null && kept.key !== key;
    const old = swapping && load === "loading" ? kept : null;
    const frame = (h: HostSource, top: boolean) => <iframe key={h.key} title={item.title} ref={top ? (el) => rt.attachHost(item.id, gen, el) : undefined} aria-hidden={top ? undefined : true}
      {...(h.srcDoc !== undefined ? { sandbox: "allow-scripts", srcDoc: h.srcDoc } : { src: h.src })}
      style={{ opacity: !top || load === "ready" ? 1 : 0, pointerEvents: top && p.input === "page" ? "auto" : "none", transition: swapping ? "none" : undefined }} />;
    const shown = load === "ready" || old !== null;
    const zoomPoster = current !== null && posterFits && atSavedSize && !stale && p.input === "shield" && !p.focused && !page;
    const poster = posterSrc ? <img key={posterSrc} src={posterSrc} alt="" draggable={false} data-zoom-poster={zoomPoster ? "" : undefined} style={{ opacity: shown ? 0 : 1, objectFit: "contain" }}
      onLoad={(e) => {
        opening?.mark("poster.loaded", { itemId: item.id });
        setLoadedPoster({ src: posterSrc, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight });
      }}
      onError={(e) => { opening?.mark("poster.failed", { itemId: item.id }); e.currentTarget.style.visibility = "hidden"; setLoadedPoster(null); }}
      ref={(el) => { if (el && preload && !el.dataset.decoded) void el.decode().then(() => { el.dataset.decoded = ""; }, () => {}); }} /> : null;
    // Until a poster or the live page shows, a pulsing placeholder sits under it, so a frame never reads as a blank page.
    const waiting = !shown && !posterLoaded;
    surface = <>{waiting && <div className="screens-frame-placeholder" data-waiting={poster ? "poster" : undefined}>{!poster && live && load === "loading" ? <span className="spinner" /> : null}</div>}{poster}{[old && frame(old, false), source && frame(source, true)]}</>;
  }
  useEffect(() => { if (!live) setKept(null); else if (current && current.key !== kept?.key) setKept(current); }, [live, current?.key]);
  return (
    <div className={classes} data-item={item.id} data-load={load ?? "poster"} data-input={p.input}
      style={{ left: item.x, top: item.y, width: item.width, height: item.height, zIndex: z, opacity: p.hiddenByFocus ? 0 : item.removing ? 0.4 : 1,
        visibility: p.hiddenByFocus ? "hidden" : undefined, pointerEvents: item.removing ? "none" : undefined }}>
      {!p.focused && (
        <div className="frame-title" title={item.title} data-hit={`item:${item.id}:title`}>
          <Icon name={item.kind === "reference-image" ? "image" : "code"} className="icon kind" />
          {editing ? <TitleInput rt={rt} initial={item.title} /> : <span>{item.title}</span>}
          {item.sync === "pending" && <span className="spinner screens-mini-spinner" aria-label="Saving" />}
        </div>
      )}
      {p.showActions && !p.focused && item.kind === "html-snapshot" && (
        <div className="frame-actions"><button className="frame-action" aria-label={`Focus ${item.title}`} onClick={() => rt.dispatch({ type: "command", command: { kind: "focus", itemId: item.id } })}><Icon name="focus" /></button></div>
      )}
      <div className="frame-surface" ref={surfaceRef} title={page ? item.title : undefined} style={p.focused ? { boxShadow: "none" } : undefined}>
        {surface}
        {p.input === "shield" && <div className="frame-shield" data-hit={`item:${item.id}:surface`} />}
      </div>
      {handles && <Handles />}
    </div>
  );
}, (a, b) => a.item === b.item && a.z === b.z && a.live === b.live && a.load === b.load && a.gen === b.gen && a.editing === b.editing && a.handles === b.handles &&
  a.page === b.page && a.preload === b.preload &&
  a.frameOrigin === b.frameOrigin && a.frameCapability === b.frameCapability && a.rt === b.rt &&
  (Object.keys(a.p) as (keyof FramePresentation)[]).every((k) => a.p[k] === b.p[k]));

/** The share of a narrow window the Interact panel covers, as in app.css. */
const SHEET = 0.46;

/** One live page: the frame origin's host URL, or in the MCP App the inlined document. */
interface HostSource { readonly key: string; readonly src?: string; readonly srcDoc?: string }

const Handles = () => <>{HANDLES.map((h) => <span key={h} className={`resize-handle ${h}`} data-hit={`handle:${h}`} />)}</>;

function TitleInput({ rt, initial }: { rt: CanvasRuntime; initial: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.select(); }, []);
  const done = useRef(false);
  const commit = () => { if (!done.current) { done.current = true; rt.dispatch({ type: "title-commit", value: ref.current?.value ?? "" }); } };
  return <input ref={ref} className="screens-title-input" defaultValue={initial} maxLength={120} aria-label="Title"
    onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") { done.current = true; rt.dispatch({ type: "title-cancel" }); } e.stopPropagation(); }} onBlur={commit} />;
}

function ScreenName({ rt, title, editing }: { rt: CanvasRuntime; title: string; editing: boolean }) {
  if (editing) return <span className="screen-name"><TitleInput rt={rt} initial={title} /></span>;
  return <button className="screen-name" onClick={() => rt.dispatch({ type: "command", command: { kind: "edit", editing: { kind: "screen-name" } } })}>{title || "Untitled"}</button>;
}

/** Committed points never change in place, so each outline is computed once per points array and size. */
const outlines = new WeakMap<object, { size: number; d: string }>();
function outline(points: DisplayStroke["points"], size: number): string {
  const hit = outlines.get(points);
  if (hit && hit.size === size) return hit.d;
  const d = strokePath(points, size);
  outlines.set(points, { size, d });
  return d;
}

function StrokePath({ stroke, byId, selected, hidden }: { stroke: DisplayStroke; byId: ReadonlyMap<string, DisplayItem>; selected: boolean; hidden: string | null }) {
  let tx = 0, ty = 0, clip: string | undefined;
  if (stroke.anchor.kind === "item") {
    const it = byId.get(stroke.anchor.itemId);
    if (!it || (hidden && it.id !== hidden)) return null; // a stroke whose anchor is gone is hidden, never reparented
    tx = it.x; ty = it.y; clip = `url(#clip-${it.id})`;
  } else if (hidden) return null;
  const b = selected ? strokeBounds(stroke.points, stroke.size) : null;
  return (
    <g transform={`translate(${tx} ${ty})`} opacity={stroke.removing ? 0.3 : 1}>
      <g clipPath={clip}><path d={outline(stroke.points, stroke.size)} fill={stroke.color} data-hit={`stroke:${stroke.id}`} className="screens-stroke" /></g>
      {b && <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="none" stroke="var(--accent)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
    </g>
  );
}

const CommittedStrokes = memo(function CommittedStrokes({ byId, strokes, sel, hidden }: { byId: ReadonlyMap<string, DisplayItem>; strokes: readonly DisplayStroke[]; sel: string | null; hidden: string | null }) {
  return <>{strokes.map((s) => <StrokePath key={s.id} stroke={s} byId={byId} selected={sel === s.id} hidden={hidden} />)}</>;
});

function StrokeLayer({ byId, strokes, view }: { byId: ReadonlyMap<string, DisplayItem>; strokes: readonly DisplayStroke[]; view: ViewState }) {
  const g = view.gesture;
  const draft: DisplayStroke | null = g?.kind === "stroke" && g.drawing ? { ...g.draft, createdAt: Infinity, sync: "pending", removing: false } : null;
  if (strokes.length === 0 && !draft) return null;
  const sel = view.selection.kind === "stroke" ? view.selection.id : null;
  const hidden = view.focus.mode === "focused" ? view.focus.itemId : null;
  const clips = new Map<string, DisplayItem>();
  const clipOf = (s: DisplayStroke) => { if (s.anchor.kind === "item" && !clips.has(s.anchor.itemId)) { const it = byId.get(s.anchor.itemId); if (it) clips.set(it.id, it); } };
  for (const s of strokes) clipOf(s);
  if (draft) clipOf(draft);
  return (
    <svg className="screens-strokes" width="1" height="1">
      {clips.size > 0 && <defs>{[...clips.values()].map((i) => <clipPath key={i.id} id={`clip-${i.id}`}><rect x={0} y={0} width={i.width} height={i.height} /></clipPath>)}</defs>}
      <CommittedStrokes byId={byId} strokes={strokes} sel={sel} hidden={hidden} />
      {draft && <StrokePath stroke={draft} byId={byId} selected={false} hidden={hidden} />}
    </svg>
  );
}

