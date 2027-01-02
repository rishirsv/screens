import { useEffect, useRef } from "react";
import { Icon } from "./icons.tsx";

/** What the engine's keyDown and the shell's key handler accept. Each entry of keys is an alternative. */
const GROUPS: readonly { readonly title: string; readonly rows: readonly (readonly [label: string, ...keys: string[]])[] }[] = [
  { title: "Designs", rows: [["Duplicate", "⌘D"], ["Copy", "⌘C"], ["Paste", "⌘V"], ["Copy as image", "⇧⌘C"], ["Rename", "↵"], ["Delete", "⌫"], ["Undo", "⌘Z"], ["Redo", "⇧⌘Z"]] },
  { title: "Select and arrange", rows: [["Select all", "⌘A"], ["Add or remove", "⇧ + click"], ["Next or previous", "⇥", "⇧⇥"], ["Move", "← ↑ ↓ →"], ["Move by 10", "⇧ + arrow"], ["Resize", "⌘ + arrow"], ["Bring forward or send back", "⌘]", "⌘["], ["To front or back", "]", "["]] },
  { title: "View", rows: [["Focus", "F"], ["Zoom in or out", "⌘+", "⌘−"], ["Zoom to 100%", "⌘0"], ["Fit all", "⇧1"], ["Zoom to selection", "⇧2"], ["Pan", "Space + drag", "⇧ + drag"], ["Next or previous comment", "N", "⇧N"]] },
  { title: "Tools", rows: [["Move", "V"], ["Interact", "I"], ["Hand", "H"], ["Pencil", "P"], ["Comment", "C"], ["Keyboard shortcuts", "?"]] },
];

export function Shortcuts({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  // Keys stay in the dialog, so none reaches the canvas behind it. A press on the backdrop lands on the dialog itself.
  return <dialog ref={ref} className="screens-shortcuts" aria-labelledby="shortcuts-title" onClose={onClose}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === "?") ref.current?.close(); }} onPointerDown={(e) => { if (e.target === ref.current) ref.current.close(); }}>
    <div className="screens-shortcuts-body">
      <div className="screens-shortcuts-head"><h2 id="shortcuts-title">Keyboard shortcuts</h2><button className="icon-button" aria-label="Close shortcuts" onClick={() => ref.current?.close()}><Icon name="x" /></button></div>
      <div className="screens-shortcuts-groups">
        {GROUPS.map((g) => <section key={g.title}><h3>{g.title}</h3><dl>
          {g.rows.map(([label, ...keys]) => <div key={label}><dt>{label}</dt><dd>{keys.map((k) => <kbd key={k}>{k}</kbd>)}</dd></div>)}
        </dl></section>)}
      </div>
    </div>
  </dialog>;
}
