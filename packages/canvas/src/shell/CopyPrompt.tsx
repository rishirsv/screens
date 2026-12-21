// A prompt an empty view offers: the person copies it, pastes it to their agent, and the agent fills the view.
import { useEffect, useState } from "react";
import { Icon } from "./icons.tsx";

/** Copies text from a click. Embedded views may be refused the clipboard API, but the browser's copy command still works there. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* refused: use the copy command */ }
  const copy = (e: ClipboardEvent) => { e.preventDefault(); e.stopImmediatePropagation(); e.clipboardData?.setData("text/plain", text); };
  document.addEventListener("copy", copy, true);
  try { return document.execCommand("copy"); } finally { document.removeEventListener("copy", copy, true); }
}

export function CopyPrompt({ text }: { text: string }) {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  return <>
    <p>Paste this to your agent to get started.</p>
    <div className="screens-prompt">
      <span className="screens-prompt-text">{text}</span>
      <button type="button" className="button small" onClick={() => void copyText(text).then((ok) => setState(ok ? "copied" : "failed"))}>
        <Icon name={state === "copied" ? "check" : "copy"} /><span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Couldn’t copy" : "Copy prompt"}</span>
      </button>
    </div>
  </>;
}
