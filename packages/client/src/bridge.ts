// MCP Apps 2026-01-26: the page talks only to its host, never to the service origin.
import type { ClientMessage, ServerMessage } from "@screens/protocol";
import type { HostChat, RequestBody, ServiceTransport } from "./index.ts";
import { openingRequest, setOpeningTraceSink } from "./diagnostics.ts";

/** The host shows this view but cannot relay its tool calls to Screens. The page offers the local browser canvas instead. */
export class AppRelayError extends Error {
  readonly browserUrl: () => Promise<string | null>;
  readonly openLink: (url: string) => Promise<void>;
  constructor(message: string, browserUrl: () => Promise<string | null>, openLink: (url: string) => Promise<void>) {
    super(message);
    this.browserUrl = browserUrl;
    this.openLink = openLink;
  }
}

/** The local canvas URL from the tool result that opened this view. open_screen returns it in structuredContent and as JSON text. */
function canvasUrlOf(result: unknown): string | null {
  const r = result as { structuredContent?: { url?: unknown }; content?: { type?: string; text?: string }[] } | undefined;
  let url = r?.structuredContent?.url;
  if (url === undefined) {
    try { url = (JSON.parse(r?.content?.find((c) => c.type === "text")?.text ?? "") as { url?: unknown }).url; } catch { /* not open_screen's result */ }
  }
  return typeof url === "string" && /^http:\/\/127\.0\.0\.1:\d+(\/|$)/.test(url) ? url : null;
}

const DOWNLOAD_TYPES: Readonly<Record<string, string>> = { png: "image/png", html: "text/html", pdf: "application/pdf", zip: "application/zip" };

interface DisplayContext { displayMode?: string; availableDisplayModes?: string[] }
/** OpenAI's extensions to the host context. Other hosts leave them out. */
interface HostContext extends DisplayContext {
  "openai/modelContext"?: { content?: { type?: string; text?: string }[] } | null;
  "openai/occludingRects"?: { x: number; y: number; width: number; height: number }[];
}

/** Keeps the canvas's bottom controls above a message box that floats over the view. */
function clearOf(rects: HostContext["openai/occludingRects"]) {
  const tops = (rects ?? []).filter((r) => r.width > 0 && r.height > 0 && r.y > innerHeight / 2).map((r) => r.y);
  document.documentElement.style.setProperty("--composer-inset", `${tops.length ? Math.max(0, innerHeight - Math.min(...tops)) : 0}px`);
}

/** A canvas needs more room than a chat row. When the host offers its large view (Claude's side pane, Codex's sidebar
 *  or thread tab), every new view asks for it, so it also comes back there after the host remounts it. A host that
 *  grants the request only from a click or key press gets it once more on the first press in the view. After that the
 *  person's choice stands: moving the view back into the chat is not undone. */
function preferLargeView(context: DisplayContext | undefined, request: () => Promise<unknown>) {
  if (!context?.availableDisplayModes?.includes("fullscreen") || context.displayMode === "fullscreen") return;
  const ask = async () => ((await request().catch(() => undefined)) as { mode?: string } | undefined)?.mode === "fullscreen";
  void ask().then((granted) => {
    if (granted) return;
    const onPress = (e: Event) => {
      if (!e.isTrusted) return;
      removeEventListener("pointerdown", onPress, true); removeEventListener("keydown", onPress, true);
      void ask();
    };
    addEventListener("pointerdown", onPress, true); addEventListener("keydown", onPress, true);
  });
}

export async function connectAppTransport(): Promise<ServiceTransport> {
  const session = crypto.randomUUID();
  let next = 0, closed = false, ending = false, connected = false, cursor = 0, sessionId = "";
  let canvasUrl: string | null = null, hostSaves = false, attaches = false, drafts = false, messages = false;
  let attached: readonly string[] = [];
  const contexts = new Set<(texts: readonly string[]) => void>();
  const applyContext = (c: HostContext | undefined) => {
    if (!c) return;
    if ("openai/occludingRects" in c) clearOf(c["openai/occludingRects"]);
    if (!("openai/modelContext" in c)) return;
    attached = (c["openai/modelContext"]?.content ?? []).flatMap((b) => (b.type === "text" && typeof b.text === "string" ? [b.text] : []));
    for (const cb of contexts) cb(attached);
  };
  const urlWaiters = new Set<() => void>();
  const waiting = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const events = new Set<(m: ServerMessage) => void>();
  const connections = new Set<(up: boolean) => void>();
  const onMessage = (e: MessageEvent) => {
    if (e.source !== parent || !e.data || e.data.jsonrpc !== "2.0") return;
    if (typeof e.data.method === "string") {
      if (e.data.method === "ui/resource-teardown" && e.data.id !== undefined) {
        const id = e.data.id;
        ending = true;
        void Promise.race([call("_screens_call", { kind: "close" }).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 500))]).finally(() => {
          parent.postMessage({ jsonrpc: "2.0", id, result: {} }, "*");
          stop();
        });
      } else if (e.data.id !== undefined) parent.postMessage({ jsonrpc: "2.0", id: e.data.id, error: { code: -32601, message: "Method not found" } }, "*");
      // The tool that opened this view names a Screen to show, or none for the library.
      else if (e.data.method === "ui/notifications/tool-input") {
        const id = e.data.params?.arguments?.screenId;
        dispatchEvent(new CustomEvent("screens:open-screen", { detail: typeof id === "string" ? id : null }));
      } else if (e.data.method === "ui/notifications/host-context-changed") applyContext(e.data.params);
      else if (e.data.method === "ui/notifications/tool-result") {
        const url = canvasUrlOf(e.data.params);
        if (url) { canvasUrl = url; for (const wake of urlWaiters) wake(); }
      }
      return;
    }
    if (typeof e.data.id !== "number") return;
    const w = waiting.get(e.data.id); if (!w) return;
    waiting.delete(e.data.id);
    if (e.data.error) w.reject(new Error(String(e.data.error.message ?? "Host request failed")));
    else w.resolve(e.data.result);
  };
  addEventListener("message", onMessage);
  const rpc = (method: string, params: object) => new Promise<unknown>((resolve, reject) => {
    if (closed) { reject(new Error("connection lost")); return; }
    // Hosts that guard a request by a click or key press read the press from this stamp. Chromium only; others ignore it.
    const id = ++next; waiting.set(id, { resolve, reject });
    parent.postMessage({ jsonrpc: "2.0", id, method, params }, { targetOrigin: "*", includeUserActivation: true } as WindowPostMessageOptions);
  });
  const call = async <T>(name: string, args: object): Promise<T> => {
    const r = await rpc("tools/call", { name, arguments: { ...args, session } }) as { isError?: boolean; structuredContent?: { value?: T }; content?: { text?: string }[] };
    if (r.isError) throw new Error(r.content?.[0]?.text ?? "Tool call failed");
    if (!r.structuredContent || !("value" in r.structuredContent)) throw new Error("Invalid tool response");
    return r.structuredContent.value as T;
  };
  // App traces use the same host relay as content. No loopback or external request is made by this page.
  if ((window as unknown as { __SCREENS_OPENING__?: unknown }).__SCREENS_OPENING__) {
    setOpeningTraceSink(async (trace) => { await call("_screens_opening_trace", { trace }); });
  }
  try {
    const init = await openingRequest("app.initialize", () => rpc("ui/initialize", { appInfo: { name: "Screens", version: "0.1.0" }, appCapabilities: {}, protocolVersion: "2026-01-26" })) as { protocolVersion?: string; hostContext?: HostContext; hostCapabilities?: { downloadFile?: object; message?: object; updateModelContext?: object; experimental?: Record<string, unknown> } };
    if (init.protocolVersion !== "2026-01-26") throw new Error("Unsupported MCP Apps protocol");
    hostSaves = !!init.hostCapabilities?.downloadFile;
    const can = init.hostCapabilities;
    messages = !!can?.message;
    attaches = !!can?.updateModelContext && !!can.experimental?.["openai/modelContext"];
    drafts = messages && !!can?.experimental?.["openai/message"];
    applyContext(init.hostContext);
    parent.postMessage({ jsonrpc: "2.0", method: "ui/notifications/initialized" }, "*");
    preferLargeView(init.hostContext, () => rpc("ui/request-display-mode", { mode: "fullscreen" }));
  } catch (e) { removeEventListener("message", onMessage); throw e; }
  try {
    const hello = await openingRequest("app.connect", () => call<{ sessionId: string; since: number }>("_screens_call", { kind: "connect" }));
    sessionId = hello.sessionId; cursor = hello.since; connected = true;
  } catch (e) {
    // Some hosts render the view but never deliver its tool calls, such as the Claude desktop Code tab for servers
    // that Claude Code starts. The view keeps listening so the tool result's URL and the open-link answer still arrive.
    const browserUrl = async () => {
      if (!canvasUrl) await new Promise<void>((resolve) => { const done = () => { clearTimeout(timer); urlWaiters.delete(done); resolve(); }; const timer = setTimeout(done, 3000); urlWaiters.add(done); });
      return canvasUrl;
    };
    const openLink = async (url: string) => {
      const r = await rpc("ui/open-link", { url }) as { isError?: boolean } | undefined;
      if (r?.isError) throw new Error("The host did not open the link");
    };
    throw new AppRelayError(e instanceof Error ? e.message : String(e), browserUrl, openLink);
  }
  const poll = async () => {
    while (!closed && !ending) {
      try {
        const r = await call<{ connected?: boolean; sessionId: string; since: number; reset: boolean; events: { seq: number; message: ServerMessage }[] }>("_screens_events", { since: cursor });
        if (closed || ending) break;
        // The adapter lost the service: stay disconnected until it is back, then the welcome below reconnects the view.
        if (r.connected === false) {
          if (connected) { connected = false; for (const cb of connections) cb(false); }
          await new Promise((resolve) => setTimeout(resolve, 250));
          continue;
        }
        const replaced = sessionId !== r.sessionId;
        sessionId = r.sessionId;
        if (!connected || r.reset || replaced) { connected = false; for (const cb of connections) cb(false); connected = true; for (const cb of connections) cb(true); }
        cursor = r.since;
        for (const event of r.events) {
          if (event.message.t === "welcome") { for (const cb of connections) cb(false); for (const cb of connections) cb(true); }
          else for (const cb of events) cb(event.message);
        }
      } catch {
        if (closed || ending) break;
        if (connected) { connected = false; for (const cb of connections) cb(false); }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
  };
  void poll();
  const b64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const accepted = async (method: string, params: object) => { try { return !((await rpc(method, params)) as { isError?: boolean } | undefined)?.isError; } catch { return false; } };
  const chat = (): HostChat => ({
    attaches, drafts, messages,
    send: (text, draft) => accepted("ui/message", { role: "user", content: [{ type: "text", text }], ...(draft ? { _meta: { "openai/message": { send: false } } } : {}) }),
    attach: async (blocks) => {
      const ok = await accepted("ui/update-model-context", { content: blocks.map((b) => ({ type: "text", text: b.text, _meta: { "openai/group": { title: b.group }, "openai/title": b.title } })) });
      if (ok) attached = blocks.map((b) => b.text);
      return ok;
    },
    context: () => attached,
    onContext: (cb) => { contexts.add(cb); return () => { contexts.delete(cb); }; },
  });
  function stop() {
    closed = true; connected = false; removeEventListener("message", onMessage);
    for (const w of waiting.values()) w.reject(new Error("connection lost")); waiting.clear();
  }
  return {
    kind: "app",
    get sessionId() { return sessionId; }, get connected() { return connected; },
    request: <T>(message: RequestBody) => openingRequest(`app.${message.t}`, () => message.t === "readContent"
      ? call<T>("_screens_content", { hash: message.hash }) : call<T>("_screens_call", { kind: "request", message })),
    post: (message: ClientMessage) => { void openingRequest(`app.post.${message.t}`, () => call("_screens_call", { kind: "post", message })).catch(() => {}); },
    sendChunk: (hash, size, offset, bytes) => openingRequest("app.chunk", () => call("_screens_call", { kind: "chunk", hash, size, offset, bytes: b64(bytes) })),
    // The view is sandboxed without downloads, so the host saves the file, usually after asking the person.
    saveFile: hostSaves ? async (name, file) => {
      const r = await rpc("ui/download-file", { contents: [{ type: "resource", resource: { uri: `file:///${encodeURIComponent(name)}`, mimeType: DOWNLOAD_TYPES[name.split(".").pop()!] ?? "application/octet-stream", blob: typeof file === "string" ? file : b64(file) } }] }) as { isError?: boolean } | undefined;
      return !r?.isError;
    } : null,
    chat: chat(),
    onEvent: (cb) => { events.add(cb); return () => events.delete(cb); },
    onConnection: (cb) => { connections.add(cb); return () => connections.delete(cb); },
    close: () => { void call("_screens_call", { kind: "close" }).catch(() => {}); stop(); },
  };
}
