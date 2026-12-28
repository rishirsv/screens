// The Interact side of focus: the controls a design declares, playback, versions, comparison, and the timeline under it.
// What a person changes here is theirs until Keep, which goes to the service like any other edit.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Clip, ControlRow, ControlValue, ControlValues, ItemId } from "@screens/core";
import { withSaved } from "@screens/frames/inline";
import type { CanvasRuntime } from "./runtime.ts";
import { Control, curveAt, follow, randomFor, SliderRow, TransitionRow } from "./Controls.tsx";
import { appSrcdocCache } from "./content.tsx";
import { copyText } from "./CopyPrompt.tsx";
import { promptFor, SPEEDS, VERSIONS_MAX } from "./interact.ts";
import { Icon } from "./icons.tsx";

function useInteract(rt: CanvasRuntime) { useSyncExternalStore((cb) => rt.interact.subscribe(cb), () => rt.interact.version); return rt.interact; }
/** Whether the open side shows a timeline, so the canvas can leave room for it. */
export function useTimeline(rt: CanvasRuntime, itemId: ItemId | null): boolean { const s = useInteract(rt); return !!itemId && s.get(itemId).declared.timeline !== null; }
export function useComparing(rt: CanvasRuntime): boolean { return useInteract(rt).comparing !== null; }

/** Using the panel takes the keyboard back from the design, so shortcuts such as Undo reach the canvas again. */
const leavePage = () => { if (document.activeElement instanceof HTMLIFrameElement) document.activeElement.blur(); };

const TAKE: Readonly<Record<string, string>> = { tap: "tap", drag: "drag", scroll: "scroll", key: "typing" };

export function InteractPanel({ rt, itemId, onClose }: { rt: CanvasRuntime; itemId: ItemId; onClose: () => void }) {
  const s = useInteract(rt), t = s.get(itemId), d = t.declared, item = rt.client.get().committed?.items[itemId];
  useEffect(() => { s.watch(itemId); return () => s.watch(null); }, [s, itemId]);
  const onChange = useCallback((path: string, v: ControlValue) => s.set(itemId, { [path]: v }), [s, itemId]);
  const onAction = useCallback((path: string) => s.action(itemId, path), [s, itemId]);
  const onPlay = useCallback((path: string) => s.progress(itemId, path), [s, itemId]);
  const onMeter = useCallback((path: string, cb: (v: number) => void) => s.onMeter(itemId, path, cb), [s, itemId]);
  const [copied, setCopied] = useState<boolean | null>(null);
  useEffect(() => { if (copied === null) return; const timer = setTimeout(() => setCopied(null), 2000); return () => clearTimeout(timer); }, [copied]);
  const tried = s.tried(itemId), state = s.stateOf(itemId), clip = s.clip && d.timeline?.clips[s.clip] ? s.clip : null;
  const row = (r: ControlRow) => <Control key={r.path} r={r} value={s.value(itemId, r.path)} changed={s.changedAt(itemId, r.path)} playing={t.playing.has(r.path)} onChange={onChange} onAction={onAction} onPlay={onPlay} onMeter={onMeter} />;
  return <aside className="panel screens-interact" aria-label="Interact" onPointerDownCapture={leavePage}>
    <div className="panel-head"><span className="screens-panel-title">Interact</span><span className="spacer" />
      <button className="button small" title="Start again. Your changes stay." onClick={() => s.restart(itemId)}><Icon name="restore" />Restart</button>
      <button className="icon-button small" aria-label="Close panel" onClick={onClose}><Icon name="x" /></button></div>
    <div className="panel-body">
      {!t.ready ? <p className="screens-muted">This design is a still picture. There is nothing to play here yet.</p> : <>
        <div className="screens-playback">
          <button className="button small" disabled={!t.take || !!s.comparing} onClick={() => s.replay(itemId)}><Icon name="play" /><span>{t.take ? `Replay ${TAKE[t.take.what] ?? "input"}${t.take.ms > 99 ? `, ${(t.take.ms / 1000).toFixed(1)} s` : ""}` : "Nothing to replay"}</span></button>
          <button className="button small" aria-label="Playback speed" title="Playback speed" onClick={() => s.setSpeed(itemId, SPEEDS[(SPEEDS.indexOf(t.speed as 1) + 1) % SPEEDS.length]!)}>{t.speed}×</button>
          <button className="icon-button" aria-label={t.paused ? "Resume" : "Pause"} title={t.paused ? "Resume" : "Pause"} aria-pressed={t.paused} onClick={() => s.setPaused(itemId, !t.paused)}><Icon name={t.paused ? "play" : "pause"} /></button>
          <span className="screens-playback-auto"><span id="screens-auto">Replay after each change</span><button className="screens-switch" role="switch" aria-labelledby="screens-auto" aria-checked={s.auto} onClick={() => s.setAuto(!s.auto)} /></span>
        </div>
        <Versions rt={rt} itemId={itemId} />
        {d.states.length > 0 && <div className="screens-control-group"><Control r={{ path: "state", folder: "", label: "State", type: "select", def: d.states[0], options: d.states.map((n) => ({ value: n, label: n })) }} value={state ?? d.states[0]!}
          changed={tried?.state !== undefined} playing={false} onChange={(_, v) => s.setState(itemId, String(v))} onAction={onAction} onPlay={onPlay} onMeter={onMeter} /></div>}
        {clip && <ClipGroup rt={rt} itemId={itemId} name={clip} path={`${d.timeline!.name}.${clip}`} />}
        {d.panels.map((p) => {
          const folders = p.rows.filter((r) => r.type === "folder"), inside = (folder: string) => p.rows.filter((r) => r.type !== "folder" && r.folder === folder);
          const under = (folder: string) => p.rows.filter((r) => r.path.startsWith(`${folder}.`));
          return <div key={p.name}>
            {(inside(p.name).length > 0 || d.panels.length > 1) && <Group title={p.name} rows={inside(p.name)} onSet={(v) => s.set(itemId, v)}>{inside(p.name).map(row)}</Group>}
            {folders.map((f) => <Group key={f.path} title={f.label} rows={under(f.path)} collapsed={f.collapsed} onSet={(v) => s.set(itemId, v)}>{inside(f.path).map(row)}</Group>)}
          </div>;
        })}
        {!d.panels.length && !d.states.length && !d.timeline && <p className="screens-muted">This design declares no controls. Replay, slow motion and versions still work.</p>}
      </>}
    </div>
    {(tried || t.saving) && <div className="screens-interact-foot">
      <button className="button" title="Copies a prompt with the new values, for any agent" onClick={() => { if (tried && item) void copyText(promptFor(item.title, itemId, { id: rt.client.screenId, title: rt.doc().title }, tried)).then(setCopied); }}>
        <span aria-live="polite">{copied === null ? "Copy for agent" : copied ? "Copied" : "Couldn’t copy"}</span></button>
      <button className="button primary" disabled={t.saving} onClick={() => s.keep(itemId)}>{t.saving ? "Saving…" : "Keep"}</button>
    </div>}
  </aside>;
}

function Group({ title, rows, collapsed, onSet, onClose, children }: { title: string; rows: readonly ControlRow[]; collapsed?: boolean; onSet?: (v: ControlValues) => void; onClose?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(!collapsed), can = rows.filter((r) => r.def !== undefined && r.type !== "progress"), mix = can.filter((r) => randomFor(r) !== undefined);
  return <section className="screens-control-section">
    <div className="screens-control-title">
      <button className="screens-control-fold" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" className={`icon${open ? " open" : ""}`} />{title}</button>
      {onSet && mix.length > 0 && <button className="icon-button small" aria-label={`Shuffle ${title}`} title="Shuffle" onClick={() => onSet(Object.fromEntries(mix.map((r) => [r.path, randomFor(r)!])))}><Icon name="dice" /></button>}
      {onSet && can.length > 0 && <button className="icon-button small" aria-label={`Reset ${title}`} title="Reset to the original values" onClick={() => onSet(Object.fromEntries(can.map((r) => [r.path, r.def!])))}><Icon name="restore" /></button>}
      {onClose && <button className="icon-button small" aria-label="Close clip" onClick={onClose}><Icon name="x" /></button>}
    </div>
    {open && <div className="screens-control-group">{children}</div>}
  </section>;
}

function ClipGroup({ rt, itemId, name, path }: { rt: CanvasRuntime; itemId: ItemId; name: string; path: string }) {
  const s = rt.interact, source = s.get(itemId).declared.timeline!.clips[name]!, c = s.value(itemId, path) as unknown as Clip, set = (v: object) => s.set(itemId, { [path]: v as ControlValue });
  return <Group title={`${source.label} clip`} rows={[]} onClose={() => s.setClip(null)}>
    <SliderRow r={{ label: "Starts", min: 0, max: Math.max(3, source.at * 2), step: 0.01, unit: " s" }} value={c.at} onChange={(at) => set({ at })} />
    <SliderRow r={{ label: "Lasts", min: 0.05, max: Math.max(3, source.duration * 2), step: 0.01, unit: " s" }} value={c.duration} onChange={(duration) => set({ duration })} />
    <TransitionRow fixed label={<span className="screens-control-label">Curve</span>} value={c.transition as never} onChange={(transition) => set({ transition })} />
  </Group>;
}

function Versions({ rt, itemId }: { rt: CanvasRuntime; itemId: ItemId }) {
  const s = rt.interact, t = s.get(itemId), it = rt.doc().byId.get(itemId), list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }); }, [t.version, t.versions.length]);
  const shape = it ? Math.max(0.5, Math.min(1.6, it.width / it.height)) : 1;
  return <div className="screens-versions"><div ref={list} className="screens-version-list" role="group" aria-label="Versions">
    {t.versions.map((v, i) => <button key={i} className="screens-version" style={{ aspectRatio: shape }} aria-label={`Version ${i + 1}`} title={`Version ${i + 1}`} aria-pressed={i === t.version} onClick={() => s.useVersion(itemId, i)}>
      {v.picture && <img src={v.picture} alt="" draggable={false} />}<span>{i + 1}</span></button>)}</div>
    <button className="icon-button" aria-label="Save version" title="Save version. Your changes move into it, until you close this Screen." disabled={t.versions.length >= VERSIONS_MAX} onClick={() => s.addVersion(itemId)}><Icon name="plus" /></button>
    {t.versions.length > 1 && <button className="icon-button" aria-label="Compare versions" title="Compare versions side by side" aria-pressed={!!s.comparing} onClick={() => (s.comparing ? s.stopComparing() : s.compare(itemId))}><Icon name="compare" /></button>}
  </div>;
}

// ── Comparison ──

/** Versions side by side over the canvas, each on its own page. Input on one is repeated on the others. */
export function Compare({ rt }: { rt: CanvasRuntime }) {
  const s = useInteract(rt), c = s.comparing, ref = useRef<HTMLDivElement>(null), v = rt.view, it = c && rt.doc().byId.get(c.itemId), saved = c && rt.client.get().committed?.items[c.itemId];
  // The pages load once, with the values saved at that moment. Later changes reach them as messages.
  const sources = useMemo(() => {
    const fa = rt.client.get().frameAccess; if (!c || !fa || saved?.kind !== "html-snapshot") return new Map<number, object>();
    const app = rt.client.transportKind === "app" ? appSrcdocCache.get(saved.contentVersion) : null;
    return new Map(c.tiles.map((t) => [t.key, app !== null ? { sandbox: "allow-scripts", srcDoc: withSaved(app, saved.saved) }
      : { src: `${fa.origin}/host/${rt.client.screenId}/${saved.id}/${saved.contentVersion}?gen=${t.key}&cap=${fa.capability}` }]));
  }, [c?.tiles.map((t) => t.key).join()]);
  if (!c || !it) return null;
  const t = s.get(c.itemId), n = c.tiles.length, gap = 24, head = 36, room = { w: Math.max(120, v.viewport.width - v.sidePanel - 2 * gap), h: Math.max(120, v.viewport.height - v.bottomPanel - 170) };
  // Whichever arrangement shows the versions largest.
  const [cols, k] = Array.from({ length: n }, (_, i) => { const x = i + 1, y = Math.ceil(n / x); return [x, Math.min(1, (room.w - (x - 1) * gap) / x / it.width, (room.h - y * head - (y - 1) * gap) / y / it.height)] as const; }).reduce((a, b) => (b[1] > a[1] ? b : a));
  return <div ref={ref} className="chrome screens-compare" style={{ right: v.sidePanel, bottom: v.bottomPanel }}>
    <div className="screens-compare-grid" style={{ gridTemplateColumns: `repeat(${cols}, ${it.width * k}px)` }}>
      {c.tiles.map((tile) => <div key={tile.key} className="screens-compare-tile" data-tile={tile.version + 1} data-load={tile.load}>
        <button className="button small" aria-pressed={tile.version === t.version} onClick={() => s.useVersion(c.itemId, tile.version)}>Version {tile.version + 1}</button>
        <div style={{ width: it.width * k, height: it.height * k }}><iframe title={`Version ${tile.version + 1}`} ref={(el) => rt.attachTile(tile.key, el)} {...sources.get(tile.key)} style={{ width: it.width, height: it.height, transform: `scale(${k})` }} /></div>
      </div>)}
    </div>
    <div className="shell screens-compare-bar"><span>Use one and all {n} respond</span><button className="button small" onClick={() => s.stopComparing()}>Stop comparing</button></div>
  </div>;
}

// ── Timeline ──

/** The clips under a focused design. Drag a bar to move it, its right edge to change how long it lasts, the ruler to scrub. */
export function Timeline({ rt, itemId, onHeight }: { rt: CanvasRuntime; itemId: ItemId; onHeight: (h: number) => void }) {
  const s = useInteract(rt), t = s.get(itemId), tl = t.declared.timeline!, ref = useRef<HTMLDivElement>(null), head = useRef<HTMLSpanElement>(null), clock = useRef<HTMLSpanElement>(null);
  const clips = Object.keys(tl.clips).map((name) => ({ name, path: `${tl.name}.${name}`, source: tl.clips[name]!, now: s.value(itemId, `${tl.name}.${name}`) as unknown as Clip }));
  const end = Math.max(tl.duration, ...clips.map((c) => c.now.at + c.now.duration)), [held, setHeld] = useState<number | null>(null);
  // The scale holds still while a bar is dragged, so the bar stays under the pointer.
  const max = held ?? Math.max(1, Math.ceil(end * 4 + 1) / 4), pct = (v: number) => `${(v / max) * 100}%`, step = max > 8 ? 2 : max > 4 ? 1 : 0.5, scale = useRef(max); scale.current = max;
  useEffect(() => { s.watch(itemId); return s.onMeter(itemId, "time", (at) => {
    if (head.current) head.current.style.left = `${Math.min(1, at / scale.current) * 100}%`;
    if (clock.current) clock.current.textContent = `${at.toFixed(2)} s`;
  }); }, [s, itemId]);
  useLayoutEffect(() => { const el = ref.current!, ro = new ResizeObserver(() => onHeight(el.offsetHeight)); ro.observe(el); onHeight(el.offsetHeight); return () => { ro.disconnect(); onHeight(0); }; }, []);
  const pick = (name: string) => s.setClip(s.clip === name ? null : name);
  return <div ref={ref} className="chrome panel screens-timeline" role="region" aria-label="Timeline" onPointerDownCapture={leavePage}>
    <div className="panel-head"><span className="screens-panel-title">{tl.name}</span><span className="spacer" /><span ref={clock} className="screens-muted screens-timeline-clock">0.00 s</span>
      <button className="icon-button small" aria-label={t.rolling ? "Pause timeline" : "Play timeline"} title={t.rolling ? "Pause" : "Play"} onClick={() => s.time(itemId, { op: t.rolling ? "pause" : "play" })}><Icon name={t.rolling ? "pause" : "play"} /></button>
      <button className="icon-button small" aria-label="Play from the start" title="Play from the start" onClick={() => s.time(itemId, { op: "replay" })}><Icon name="restore" /></button>
      <button className="icon-button small" aria-label="Loop" title="Loop" aria-pressed={t.loop} onClick={() => s.setLoop(itemId, !t.loop)}><Icon name="loop" /></button></div>
    <div className="screens-timeline-rows">
      <div className="screens-timeline-row"><span /><div className="screens-timeline-lane ruler" onPointerDown={(e) => follow(e, e.currentTarget, (d) => s.time(itemId, { op: "seek", v: d.x * max }))}>
        {Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => <em key={i} style={{ left: pct(i * step) }}>{i * step}s</em>)}</div></div>
      {clips.map((c) => <div key={c.name} className="screens-timeline-row"><span title={c.source.label}>{c.source.label}</span><div className="screens-timeline-lane">
        <div className="screens-clip" role="button" tabIndex={0} data-clip={c.name} aria-label={c.source.label} aria-pressed={s.clip === c.name} style={{ left: pct(c.now.at), width: pct(c.now.duration) }}
          onPointerDown={(e) => {
            const el = e.currentTarget, lane = el.parentElement!.clientWidth, sizing = (e.target as Element).tagName === "I", from = c.now; let moved = false;
            follow(e, el, (d) => {
              if (!moved && Math.abs(d.dx) < 3) return;
              if (!moved) { moved = true; setHeld(max); }
              const by = (d.dx / lane) * max; s.set(itemId, { [c.path]: sizing ? { duration: Math.max(0.05, +(from.duration + by).toFixed(2)) } : { at: Math.max(0, +(from.at + by).toFixed(2)) } });
            }, () => { setHeld(null); if (moved) s.setClip(c.name); else pick(c.name); });
          }}
          onKeyDown={(e) => {
            const by = ({ ArrowLeft: -0.01, ArrowRight: 0.01 } as Record<string, number>)[e.key];
            if (by) { e.preventDefault(); e.stopPropagation(); s.set(itemId, { [c.path]: e.altKey ? { duration: Math.max(0.05, +(c.now.duration + by).toFixed(2)) } : { at: Math.max(0, +(c.now.at + by).toFixed(2)) } }); }
            else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); pick(c.name); }
          }}>
          <svg viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><path vectorEffect="non-scaling-stroke" d={Array.from({ length: 31 }, (_, i) => `${i ? "L" : "M"}${((i / 30) * 100).toFixed(1)} ${(17 - curveAt(c.now.transition as never, (i / 30) * c.now.duration, c.now.duration) * 12).toFixed(1)}`).join("")} /></svg><i />
        </div></div></div>)}
      <div className="screens-playhead"><span ref={head} /></div>
    </div>
  </div>;
}
