// Dev-only MCP Apps host. Relays postMessage tools/call to a real stdio adapter.
import { verifyFrameMessages } from "./frame-messages.ts";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Browser, Page } from "playwright-core";
import type { Service } from "@screens/client";
import { noise, FIXTURES } from "./fixtures.ts";

export async function verifyBridge(browser: Browser, home: string, screenId: string, service: Service, secret: string, origins: readonly string[], only: "messages" | "chat" | null = null, adapterHost: "claude" | "codex" = "codex"): Promise<Record<string, unknown>> {
  const adapter = new Client({ name: "screens-bridge-host", version: "1" });
  const transport = new StdioClientTransport({ command: process.execPath, args: [path.resolve("packages/mcp/src/main.ts"), "--host", adapterHost], env: { ...process.env, SCREENS_HOME: home } as Record<string, string>, stderr: "ignore" });
  await adapter.connect(transport);
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const requests: string[] = [];
  let uploadChunks = 0;
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("request", (req) => { if (origins.some((o) => req.url().startsWith(o)) || /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/i.test(req.url())) requests.push(req.url()); });
  const tool = async (name: string, args: Record<string, unknown>) => {
    const r = await adapter.callTool({ name, arguments: args });
    if (r.isError) throw new Error(`Tool ${name}: ${JSON.stringify(r.content)}`);
    return r;
  };
  try {
    // Both entrypoints open the adapter's own ui:// resource with empty arguments.
    const opener = (await adapter.listTools()).tools.find((t) => t.name === "open_screen") as { _meta?: Record<string, any> } | undefined;
    const uri = opener?._meta?.ui?.resourceUri as string | undefined;
    const entries = opener?._meta?.["openai/ui"]?.entrypoints;
    if (!uri || !Array.isArray(entries) || !["global", "thread"].every((type) => entries.some((entry) => entry.type === type))) throw new Error("open_screen must expose global and thread MCP App entrypoints");
    const empty = await tool("open_screen", {});
    if ((empty.structuredContent as { screenId?: unknown } | undefined)?.screenId !== null) throw new Error("open_screen with empty arguments must open the library");
    // Codex agents work in the sidebar or thread-tab view, so its open_screen never points them at a browser.
    if (adapterHost === "codex" && ((empty.structuredContent as Record<string, unknown> | undefined)?.url !== undefined || "openBrowser" in ((opener as { inputSchema?: { properties?: object } }).inputSchema?.properties ?? {})))
      throw new Error("Codex open_screen must not offer a browser URL or launch");
    const resource = (await adapter.readResource({ uri })).contents[0] as { text?: string; mimeType?: string; _meta?: Record<string, any> };
    if (resource?.mimeType !== "text/html;profile=mcp-app" || !resource.text || !resource._meta?.ui?.csp) throw new Error("the canvas resource is not an MCP App page with a CSP");
    const app = resource.text;
    await tool("open_screen", { screenId });
    // Codex's open_screen returns no browser URL: the browser-tab checks below use the service's canvas origin.
    const opened = { url: `${origins[0]}/s/${screenId}` };
    await page.exposeBinding("__appTool", async (_source, name: string, args: Record<string, unknown>) => {
      if (name === "_screens_call" && args.kind === "chunk") uploadChunks++;
      if (!["_screens_call", "_screens_events", "_screens_content"].includes(name)) throw new Error("unexpected app tool");
      const answer = await adapter.callTool({ name, arguments: args });
      if (answer.isError) errors.push(`${name}: ${JSON.stringify(answer.content)}`);
      return answer;
    });
    const host = `<!doctype html><html><head><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style></head><body><iframe id="app"></iframe><script>
window.__context=null;window.__updates=[];window.__n=0;window.__setContext=(c)=>{window.__context=c;app.contentWindow.postMessage({jsonrpc:'2.0',method:'ui/notifications/host-context-changed',params:{'openai/modelContext':c}},'*');};window.__displayRequests=[];window.__saved=[];window.__messages=[];const app=document.getElementById('app');app.srcdoc=${JSON.stringify(app).replace(/</g, "\\u003c")};
addEventListener('message',async(e)=>{if(e.source!==app.contentWindow||!e.data||e.data.jsonrpc!=='2.0')return;const m=e.data;if(m.method==='ui/notifications/initialized'){e.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-input',params:{arguments:{screenId:${JSON.stringify(screenId)}}}},'*');return;}if(m.id===undefined||!m.method)return;
try{let result;if(m.method==='ui/initialize')result={protocolVersion:'2026-01-26',hostCapabilities:${adapterHost === "codex" ? "{downloadFile:{},message:{text:{}},updateModelContext:{text:{}},experimental:{'openai/modelContext':{},'openai/message':{}}}" : "{message:{text:{}}}"},hostInfo:{name:'screens-cli',version:'1'},hostContext:{displayMode:'inline',availableDisplayModes:['inline','fullscreen'],...(window.__context?{'openai/modelContext':window.__context}:{})}};else if(m.method==='ui/request-display-mode'){const pressed=e.userActivation?.isActive===true;window.__displayRequests.push({mode:m.params.mode,pressed});result={mode:pressed?'fullscreen':'inline'};}else if(m.method==='ui/download-file'){window.__saved.push(m.params.contents[0].resource);result={};}else if(m.method==='ui/message'){window.__messages.push(m.params);result=window.__refuseMessages||window.__refuseDrafts?{isError:true}:{};}else if(m.method==='ui/update-model-context'&&${adapterHost === "codex"}){if(window.__refuseMessages)result={isError:true};else{window.__updates.push(m.params.content);if(window.__holdUpdate)await new Promise((r)=>{window.__releaseUpdate=r;});const updateId='u'+(++window.__n);window.__setContext(m.params.content.length?{updateId,content:m.params.content.map(({_meta,...b})=>b)}:null);const gone=window.__removeInFlight;if(gone&&JSON.stringify(m.params.content).includes(gone)){window.__removeInFlight=null;window.__setContext({updateId:'person',content:window.__context.content.filter((b)=>!b.text.includes(gone))});await new Promise((r)=>setTimeout(r,200));}result={_meta:{'openai/modelContext':{updateId}}};}}else if(m.method==='tools/call')result=await __appTool(m.params.name,m.params.arguments);else throw Error('unsupported method');e.source.postMessage({jsonrpc:'2.0',id:m.id,result},'*');}catch(err){e.source.postMessage({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:String(err)}},'*');}});
</script></body></html>`;
    await page.route("https://screens.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: host }));
    await page.goto(`https://screens.test/s/${screenId}`);
    await page.waitForFunction(() => document.querySelector("iframe")?.contentWindow?.document.querySelector("#root"));
    const appFrame = page.frames().find((f) => f !== page.mainFrame())!;
    await appFrame.waitForFunction(() => !!(window as any).__screensTest, null, { timeout: 15000 });
    if (only === "messages") return await verifyFrameMessages(appFrame, service, screenId, secret);
    if (only === "chat") return await verifyChat(page, tool, service, secret, screenId, adapterHost);
    // The host offers its large view, so the view asks for it at once. This host grants it only from a press.
    const displayRequests = () => page.evaluate(() => (window as any).__displayRequests as { mode: string; pressed: boolean }[]);
    await page.waitForFunction(() => (window as any).__displayRequests.length > 0, null, { timeout: 5000 });
    const firstAsk = (await displayRequests())[0]!;
    if (firstAsk.mode !== "fullscreen" || firstAsk.pressed) throw new Error(`the view's first display request was ${JSON.stringify(firstAsk)}, not an unpressed fullscreen request`);
    const added = await tool("add_object", { screenId, title: "Bridge probe", x: 0, y: 0, width: 400, height: 300, files: [{ path: "index.html", content: "<!doctype html><html><head><link rel='stylesheet' href='./style.css'></head><body><p data-pid='title'>Before</p><p id='probe'>waiting</p><script>fetch('https://blocked.invalid/').then(()=>probe.textContent='loaded',()=>probe.textContent='blocked')</script></body></html>" }, { path: "style.css", content: "body{background:rgb(1,2,3)}" }] });
    const id = (added.structuredContent as { itemId: string }).itemId;
    if (!id) throw new Error("add_object did not return an item ID");
    await appFrame.locator(`[data-item="${id}"]`).waitFor({ timeout: 15000 });
    await appFrame.locator(`[data-item="${id}"][data-load="ready"]`).waitFor({ timeout: 15000 });
    // During an edit the old page stays, hidden from assistive technology, until the new one is ready.
    const snap = appFrame.locator(`[data-item="${id}"] iframe:not([aria-hidden])`);
    if (await snap.getAttribute("sandbox") !== "allow-scripts") throw new Error("snapshot sandbox is not allow-scripts only");
    await snap.contentFrame().locator("#probe").filter({ hasText: "blocked" }).waitFor({ timeout: 10000 });
    // A srcdoc document never enters quirks mode, so the CSP meta before the doctype keeps the validator's layout rules.
    const mode = await snap.contentFrame().locator("body").evaluate(() => document.compatMode);
    if (mode !== "CSS1Compat") throw new Error(`the snapshot frame renders in ${mode}, not standards mode`);
    await snap.contentFrame().locator("body").evaluate((body) => { if (getComputedStyle(body).backgroundColor !== "rgb(1, 2, 3)") throw new Error("inlined stylesheet did not load"); });
    await tool("edit_object", { screenId, itemId: id, edits: [{ at: "title", text: "After" }] });
    await snap.contentFrame().locator('[data-pid="title"]').filter({ hasText: "After" }).waitFor({ timeout: 15000 });
    // Copy as image: the picture comes through the relay, because this page cannot reach the service's image address.
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const copyState = (state: string) => appFrame.locator(`[data-copy-image][data-state="${state}"]`).waitFor({ timeout: 15000 });
    const pngSize = (b64: string) => { const b = Buffer.from(b64, "base64"); return b.toString("latin1", 1, 4) === "PNG" ? `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}` : "not a PNG"; };
    await appFrame.locator(`[data-item="${id}"] .frame-title`).click();
    await appFrame.locator("[data-copy-image]").click();
    await copyState("copied");
    const copied = pngSize(await page.evaluate(async () => {
      const blob = await (await navigator.clipboard.read())[0]!.getType("image/png");
      return btoa(Array.from(new Uint8Array(await blob.arrayBuffer()), (b) => String.fromCharCode(b)).join(""));
    }));
    if (copied !== "800x600") throw new Error(`Copy as image put ${copied} on the clipboard, not the 2x picture`);
    // A host may refuse clipboard writes from embedded views. The view then hands it the same picture as a file, if it saves files.
    await appFrame.waitForFunction(() => !document.querySelector("[data-copy-image][data-state]"));
    await appFrame.evaluate(() => { navigator.clipboard.write = () => Promise.reject(new DOMException("Write permission denied.", "NotAllowedError")); });
    await appFrame.locator("[data-copy-image]").click();
    if (adapterHost === "codex") {
      await copyState("saved");
      const saved = await page.evaluate(() => (window as any).__saved.splice(0) as { uri: string; mimeType: string; blob: string }[]);
      if (saved.length !== 1 || saved[0]!.uri !== "file:///Bridge%20probe.png" || saved[0]!.mimeType !== "image/png" || pngSize(saved[0]!.blob) !== "800x600") throw new Error("a refused copy did not offer the picture as a file");
    } else await copyState("failed");
    // Annotations are Screens UI inside the app resource, with every edit relayed through app-only tools.
    if (await appFrame.locator(".screens-comments-panel").count()) throw new Error("comments panel did not start hidden");
    const note = (await tool("add_comment", { screenId, itemId: id, x: 40, y: 40, text: "Review this spacing" })).structuredContent as { threadId: string };
    await appFrame.locator(`.screens-pin[data-thread="${note.threadId}"]`).click();
    // The first press after a refused request asks again, with the press stamp the host needs.
    await page.waitForFunction(() => (window as any).__displayRequests.length > 1, null, { timeout: 5000 });
    if (!(await displayRequests())[1]!.pressed) throw new Error("the view's second display request carried no press");
    await appFrame.getByRole("textbox", { name: "Reply", exact: true }).fill("Bridge reply");
    await appFrame.getByRole("textbox", { name: "Reply", exact: true }).press("Enter");
    await appFrame.locator(".comment-body").filter({ hasText: "Bridge reply" }).waitFor();
    await appFrame.getByRole("button", { name: "Edit comment", exact: true }).click();
    await appFrame.getByRole("textbox", { name: "Edit comment", exact: true }).fill("Edited through app");
    await appFrame.getByRole("button", { name: "Save comment", exact: true }).click();
    await appFrame.waitForFunction(() => (window as any).__screensTest.probe(["pending"]).pending.size === 0);
    const savedNote = (await service.read(screenId)).threads[note.threadId];
    if (savedNote?.comments[1]?.text !== "Edited through app" || savedNote.comments[1].author.kind !== "person") throw new Error("annotation edit did not commit through the app relay");
    await appFrame.getByRole("button", { name: "Close", exact: true }).click();
    if (await appFrame.locator(".screens-comments-panel").count()) throw new Error("opening a thread forced the index open");
    // Message agent has its own probe (bridge-chat).
    await appFrame.getByRole("button", { name: "Comments", exact: true }).click();
    await appFrame.getByRole("button", { name: "Hide comments", exact: true }).click();
    const box = await appFrame.locator(`[data-item="${id}"] .frame-title`).boundingBox();
    if (!box) throw new Error("frame title is not visible");
    await service.fault(secret, { kind: "delay-commit", ms: 1500, count: 1 });
    const before = await service.read(screenId);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2, { steps: 6 }); await page.mouse.up();
    await appFrame.waitForFunction(() => ((window as any).__screensTest.probe(["pending"]).pending.size > 0), null, { timeout: 5000 });
    if ((await service.read(screenId)).revision !== before.revision) throw new Error("pending drag committed before the check");
    await appFrame.waitForFunction(() => ((window as any).__screensTest.probe(["pending"]).pending.size === 0), null, { timeout: 10000 });
    const after = await service.read(screenId);
    if (after.revision <= before.revision || after.items[id]?.x === before.items[id]?.x) throw new Error("drag did not commit");
    let view: any;
    for (let i = 0; i < 30; i++) { view = (await tool("get_view", { screenId })).structuredContent; if (view?.view?.selection?.includes(id)) break; await new Promise((r) => setTimeout(r, 100)); }
    if (!view?.view?.selection?.includes(id)) throw new Error("get_view did not report bridge selection");
    const open = (await tool("get_view", {})).structuredContent as { screenId?: string };
    if (open.screenId !== screenId) throw new Error(`get_view without screenId named ${open.screenId}, not the open Screen`);
    const viewSession = view.view.sessionId as string;
    await service.fault(secret, { kind: "disconnect", sessionId: viewSession });
    let restored = false, disconnected = false;
    for (let i = 0; i < 80; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const current = await service.readContext(screenId);
      if (current.view?.sessionId !== viewSession) disconnected = true;
      if (disconnected && current.view?.sessionId === viewSession && current.view.selection.includes(id)) { restored = true; break; }
    }
    if (!restored) throw new Error("bridge selection was not restored after reconnect");
    for (const [name, args] of [["show_items", { screenId, itemIds: [id] }], ["focus_item", { screenId, itemId: id }]] as const) {
      await tool(name, args);
    }
    await appFrame.waitForFunction((itemId) => (window as any).__screensTest.probe(["view"]).view.focus === `focused:${itemId}`, id, { timeout: 8000 });
    await tool("focus_item", { screenId });
    await appFrame.waitForFunction(() => (window as any).__screensTest.probe(["view"]).view.focus === "none", null, { timeout: 8000 });
    const file = path.join(home, "bridge-upload.png");
    // New bytes on every run: a file the library already holds sends no chunks.
    fs.writeFileSync(file, noise(randomInt(1, 2 ** 31)));
    const cdp = await context.newCDPSession(page);
    const data = { items: [], files: [file], dragOperationsMask: 1 };
    for (const [type, x] of [["dragEnter", 1], ["dragOver", 400], ["drop", 700]] as const) await cdp.send("Input.dispatchDragEvent", { type, x, y: 600, data });
    for (let i = 0; i < 150; i++) { if (Object.values((await service.read(screenId)).items).some((item) => item.kind === "reference-image")) break; await new Promise((r) => setTimeout(r, 100)); }
    const image = Object.values((await service.read(screenId)).items).find((item) => item.kind === "reference-image");
    if (!image || uploadChunks < 2) throw new Error(`image drop did not commit through multiple chunks (${uploadChunks})`);
    await appFrame.waitForFunction((itemId) => {
      const img = document.querySelector<HTMLImageElement>(`[data-item="${itemId}"] img`);
      return !!img && img.naturalWidth > 0 && img.currentSrc.startsWith("data:");
    }, image.id, { timeout: 10000 });
    // The sandboxed view cannot download, so the host saves an export. A host that cannot is told apart before anything is built.
    await appFrame.getByRole("button", { name: "Export", exact: true }).click();
    if (adapterHost === "codex") {
      await appFrame.getByRole("menuitem", { name: "Export Screen as HTML", exact: true }).click();
      await page.waitForFunction(() => (window as any).__saved.length > 0, null, { timeout: 15000 });
      const saved = await page.evaluate(() => (window as any).__saved[0] as { uri: string; mimeType: string; blob: string });
      if (!saved.uri.endsWith(".zip") || saved.mimeType !== "application/zip" || !saved.blob.startsWith("UEsDB")) throw new Error(`the host was given ${saved.uri} (${saved.mimeType}), not a zip`);
    } else await appFrame.locator(".toast").filter({ hasText: "Open the Screen in your browser" }).waitFor({ timeout: 5000 });
    // A browser tab on another Screen of this library does not redirect the embedded view lookup.
    const other = (await tool("create_screen", { title: "Browser tab" })).structuredContent as { id: string };
    const fallback = { url: `${origins[0]}/s/${other.id}` };
    const tab = await context.newPage();
    await tab.goto(fallback.url);
    for (let i = 0; i < 100 && !(await service.views()).some((v) => v.screenId === other.id && !v.app); i++) await new Promise((r) => setTimeout(r, 100));
    if (!(await service.views()).some((v) => v.screenId === other.id && !v.app)) throw new Error("the browser tab never reported its view");
    const browserView = (await tool("get_view", { browser: true })).structuredContent as { screenId?: string };
    if (browserView?.screenId !== other.id) throw new Error("get_view did not find the browser fallback");
    const scoped = (await tool("get_view", {})).structuredContent as { screenId?: string };
    if (scoped.screenId !== screenId) throw new Error(`get_view without screenId followed a browser tab to ${scoped.screenId}, not the embedded view`);
    // A browser tab on the same Screen keeps its own view: the embedded view's entry survives the tab's newer one.
    await tab.goto(opened.url);
    for (let i = 0; i < 100 && !(await service.views()).some((v) => v.screenId === screenId && !v.app); i++) await new Promise((r) => setTimeout(r, 100));
    const same = (await tool("get_view", {})).structuredContent as { screenId?: string; view?: { sessionId?: string } };
    if (same.screenId !== screenId || same.view?.sessionId !== viewSession) throw new Error(`with a browser tab on the same Screen, get_view read ${same.screenId}/${same.view?.sessionId}, not the embedded view ${viewSession}`);
    // The other host shares the library but has no embedded view in this session.
    const peer = new Client({ name: "screens-peer-host", version: "1" });
    try {
      await peer.connect(new StdioClientTransport({
        command: process.execPath, args: [path.resolve("packages/mcp/src/main.ts"), "--host", adapterHost === "codex" ? "claude" : "codex"],
        env: { ...process.env, SCREENS_HOME: home } as Record<string, string>, stderr: "ignore",
      }));
      for (const args of [{}, { screenId }]) {
        const result = await peer.callTool({ name: "get_view", arguments: args });
        if ((result.structuredContent as { open?: boolean })?.open !== false) throw new Error("get_view followed the other host's embedded canvas");
      }
      const focus = await peer.callTool({ name: "focus_item", arguments: { screenId } });
      if ((focus.structuredContent as { result?: string })?.result !== "no-view") throw new Error("focus_item targeted another host's canvas");
    } finally { await peer.close(); }
    await tab.close();
    // A draft streamed in parts closer together than half a second still shows progress before it commits.
    await tool("set_status", { screenId, name: "Streamer", text: "Writing a draft", new: true });
    let draftShown = 0;
    for (let part = 1; part <= 8; part++) {
      await tool("add_object", { screenId, title: "Streamed", name: "Streamer", more: true, files: [{ path: "index.html", content: `<p>part ${part}</p>` }] });
      await new Promise((r) => setTimeout(r, 200));
      draftShown = Math.max(draftShown, Number(await appFrame.locator('[data-presence-draft="Streamer"]').getAttribute("data-draft-shown", { timeout: 2000 }).catch(() => "0")));
    }
    if (draftShown < 3) throw new Error(`a streamed draft stayed on part ${draftShown} while parts kept arriving`);
    await tool("add_object", { screenId, title: "Streamed", name: "Streamer", files: [{ path: "index.html", content: "<p>done</p>" }] });
    // The MCP App's direct srcdoc frame must hand an unscrollable wheel back to the focused canvas too.
    const wheel = (await tool("add_object", { screenId, title: "Wheel handoff", x: 2000, y: 0, width: 600, height: 3000, files: FIXTURES["wheel-hidden-root"]!() })).structuredContent as { itemId: string };
    await tool("focus_item", { screenId, itemId: wheel.itemId });
    await appFrame.waitForFunction((id) => {
      const view = (window as any).__screensTest.probe(["view"]).view;
      return view.focus === `focused:${id}` && view.camera.z === 1 && view.camera.y === 48 && document.querySelector(`[data-item="${id}"][data-load="ready"] iframe`);
    }, wheel.itemId, { timeout: 10000 });
    const wheelBox = await appFrame.locator(`[data-item="${wheel.itemId}"] iframe`).boundingBox();
    if (!wheelBox) throw new Error("the focused wheel frame is not visible");
    await page.mouse.move(wheelBox.x + 100, wheelBox.y + 200);
    await page.mouse.wheel(0, 300);
    await appFrame.waitForFunction((id) => {
      const view = (window as any).__screensTest.probe(["view"]).view;
      return view.focus === `focused:${id}` && view.camera.y === -252 && !view.moving;
    }, wheel.itemId, { timeout: 5000 });
    // Interact in the embedded view: a control changes the live page, Keep saves through the relay without reloading it, and versions compare.
    const tuned = (await tool("add_object", { screenId, title: "Tuned", x: 1000, y: 0, width: 400, height: 300, files: [{ path: "index.html", content: "<p id='out' data-pid='out'></p><script>window.born=performance.now();screens.dial('Look',{Loud:true}).subscribe(v=>out.textContent=v.Loud?'loud':'quiet')</script>" }] })).structuredContent as { itemId: string; controls?: string };
    if (!tuned.controls?.includes("Loud")) throw new Error("add_object did not list the declared control");
    await tool("focus_item", { screenId, itemId: tuned.itemId });
    await appFrame.locator(`[data-item="${tuned.itemId}"][data-load="ready"]`).waitFor({ timeout: 10000 });
    await appFrame.getByRole("button", { name: "Interact", exact: true }).first().click();
    const tunedPage = appFrame.locator(`[data-item="${tuned.itemId}"] iframe:not([aria-hidden])`).contentFrame(), born = await tunedPage.locator("#out").evaluate(() => (window as any).born as number);
    await appFrame.getByRole("switch", { name: "Loud" }).click();
    await tunedPage.locator("#out").filter({ hasText: "quiet" }).waitFor({ timeout: 5000 });
    await appFrame.getByRole("button", { name: "Keep", exact: true }).click();
    await appFrame.locator(".screens-interact-foot").waitFor({ state: "detached", timeout: 10000 });
    const kept = (await service.read(screenId)).items[tuned.itemId] as { saved?: { values: Record<string, unknown> } };
    if (kept.saved?.values["Look.Loud"] !== false) throw new Error("Keep did not save the control in the embedded view");
    if (await tunedPage.locator("#out").evaluate(() => (window as any).born as number) !== born) throw new Error("Keep reloaded the page");
    await appFrame.getByRole("button", { name: "Save version" }).click();
    await appFrame.getByRole("switch", { name: "Loud" }).click();
    await appFrame.getByRole("button", { name: "Compare versions" }).click();
    for (const [n, text] of [[1, "quiet"], [2, "loud"]] as const) await appFrame.locator(`[data-tile="${n}"] iframe`).contentFrame().locator("#out").filter({ hasText: text }).waitFor({ timeout: 10000 });
    await appFrame.getByRole("button", { name: "Stop comparing" }).click();
    await page.keyboard.press("v");
    // Library links in the srcdoc view navigate in place, and a page without a stored poster gets its cover through the relay.
    const deck = (await tool("create_screen", { title: "Bridge deck", layout: "slides" })).structuredContent as { id: string };
    const slide = (await tool("add_object", { screenId: deck.id, title: "Slide", files: [{ path: "index.html", content: "<!doctype html><html><body style='margin:0;background:rgb(200,40,40)'><h1 data-pid='t'>Deck</h1></body></html>" }] })).structuredContent as { itemId: string };
    await tool("edit_object", { screenId: deck.id, itemId: slide.itemId, edits: [{ at: "t", text: "Deck cover" }] });
    if (((await service.read(deck.id)).items[slide.itemId] as { posterHash?: string | null } | undefined)?.posterHash !== null) throw new Error("the slide still has a stored poster; the cover would not be on demand");
    await appFrame.locator('a[aria-label="Library"]').click();
    let left: { screenId?: string | null } = {};
    for (let i = 0; i < 30; i++) { left = (await tool("get_view", {})).structuredContent as typeof left; if (left.screenId !== screenId) break; await new Promise((r) => setTimeout(r, 100)); }
    if (left.screenId === screenId) throw new Error("get_view still finds the Screen open after the view went back to the library");
    await appFrame.locator('a[aria-label="Presentations"]').click();
    await appFrame.locator('a[aria-label="Presentations"][aria-current]:not([aria-current="false"])').waitFor({ timeout: 8000 });
    if (!appFrame.url().startsWith("about:srcdoc")) throw new Error(`a library link navigated the view away to ${appFrame.url()}`);
    // open_screen naming a Screen, then naming none, moves an open view to that Screen and back to the library.
    const input = (args: Record<string, unknown>) => page.evaluate((a) => document.querySelector("iframe")!.contentWindow!.postMessage({ jsonrpc: "2.0", method: "ui/notifications/tool-input", params: { arguments: a } }, "*"), args);
    await input({ screenId });
    await appFrame.locator('a[aria-label="Library"]').waitFor({ timeout: 8000 });
    await tool("open_screen", {});
    await input({});
    await appFrame.locator('a[aria-label="Library"][aria-current]:not([aria-current="false"])').waitFor({ timeout: 8000 });
    await appFrame.locator('a[aria-label="Presentations"]').click();
    await appFrame.waitForFunction((id) => [...document.querySelectorAll<HTMLImageElement>(`[data-tile="${id}"] .screens-thumb img`)].some((img) => img.currentSrc.startsWith("data:") && img.naturalWidth > 0), deck.id, { timeout: 15000 });
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const frame = document.querySelector("iframe")!;
      const timer = setTimeout(() => reject(new Error("teardown was not acknowledged")), 5000);
      const on = (e: MessageEvent) => { if (e.source === frame.contentWindow && e.data?.id === "teardown-check" && e.data.result) { clearTimeout(timer); removeEventListener("message", on); resolve(); } };
      addEventListener("message", on);
      frame.contentWindow!.postMessage({ jsonrpc: "2.0", id: "teardown-check", method: "ui/resource-teardown", params: { reason: "test" } }, "*");
    }));
    for (let i = 0; i < 30; i++) { if (!(await service.inspect(secret)).conns.some((c) => c.sessionId === viewSession)) break; await new Promise((r) => setTimeout(r, 100)); }
    if ((await service.inspect(secret)).conns.some((c) => c.sessionId === viewSession)) throw new Error("teardown left the canvas connected");
    if (requests.length) throw new Error(`page requested local origins: ${requests.join(", ")}`);
    if ((await displayRequests()).length !== 2) throw new Error(`the view kept asking for the large view after the host granted it: ${JSON.stringify(await displayRequests())}`);
    return { exports: true, interact: true, largeView: true, copyImage: true, copyFallback: true, annotations: true, focusedWheel: true, standardsMode: true, browserTabIgnored: true, libraryInput: true, draftProgress: true, leftScreen: true, libraryLinks: true, onDemandCover: true, resource: true, opened: true, viewScreen: true, live: true, pending: true, revision: after.revision, selection: true, reconnect: true, teardown: true, sandbox: "allow-scripts", fetch: "blocked", assets: true, uploadChunks, localRequests: requests.length };
  } catch (e) {
    const frame = page.frames().find((f) => f !== page.mainFrame());
    const images = await frame?.evaluate(() => [...document.querySelectorAll("[data-item]")].map((el) => { const img = el.querySelector("img"); return { id: el.getAttribute("data-item"), width: img?.naturalWidth, src: img?.currentSrc.slice(0, 30) }; })).catch(() => null);
    await page.screenshot({ path: path.join(home, "..", "evidence", "bridge-host.png") }).catch(() => {});
    throw new Error(`${(e as Error).stack?.split("\n").filter((l) => !/node_modules|node:/.test(l)).slice(0, 3).join(" ")}; images: ${JSON.stringify(images)}; page errors: ${errors.join(" | ")}`);
  } finally { await context.close(); await adapter.close(); }
}

/** Message agent, in a chat with OpenAI's extensions (codex) and in one with standard messages only (claude). */
async function verifyChat(page: Page, tool: (name: string, args: Record<string, unknown>) => Promise<unknown>, service: Service, secret: string, screenId: string, host: "claude" | "codex"): Promise<Record<string, unknown>> {
  const frame = () => page.frames().find((f) => f !== page.mainFrame())!;
  const check = (ok: boolean, what: string, got?: unknown) => { if (!ok) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  type Sent = { content: { text: string }[]; _meta?: { "openai/message"?: { send?: boolean } } };
  type Block = { type: string; text: string; _meta: Record<string, unknown> };
  const messages = () => page.evaluate(() => (window as any).__messages as unknown) as Promise<Sent[]>;
  const updates = () => page.evaluate(() => (window as any).__updates as unknown) as Promise<Block[][]>;
  const updated = async (n: number) => { await page.waitForFunction((k) => (window as any).__updates.length >= k, n, { timeout: 5000 }); await page.waitForTimeout(300); const all = await updates(); check(all.length === n, `expected ${n} updates`, all.length); return all[n - 1]!; };
  const said = (state: string) => frame().locator(`[data-message-agent="${state}"]`).waitFor({ timeout: 5000 });
  const settled = () => frame().waitForFunction(() => (window as any).__screensTest.probe(["pending"]).pending.size === 0);
  const draft = async (x: number, y: number, text: string) => {
    await frame().locator(".stage").focus(); await page.keyboard.press("c"); await page.mouse.click(x, y);
    await frame().waitForFunction(() => document.activeElement?.tagName === "TEXTAREA", null, { timeout: 5000 });
    await page.keyboard.insertText(text); await page.keyboard.press("Enter");
  };
  const write = async (x: number, text: string) => {
    await draft(x, 300, text);
    await frame().locator(".comment-row-first").filter({ hasText: text }).waitFor({ timeout: 5000 });
    await settled(); await page.keyboard.press("v");
    return Object.values((await service.read(screenId)).threads).find((t) => t.comments[0]!.text === text)!;
  };
  const press = () => frame().getByRole("button", { name: "Message agent", exact: true }).click();
  await frame().getByRole("button", { name: "Comments", exact: true }).click();
  const one = await write(150, "Tighten the header"), two = await write(300, "Darker button"), three = await write(450, "Shorter title");
  await tool("add_comment", { screenId, x: 600, y: 500, text: "Which logo?" });
  await frame().locator('[data-group="needs-reply"]').waitFor();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);

  if (host === "claude") {
    await press(); await said("asked");
    const sent = await messages(), text = sent[0]?.content[0]?.text ?? "";
    check(sent.length === 1 && sent[0]!._meta === undefined && [one, two, three].every((t) => text.includes(t.id) && text.includes(t.comments[0]!.text)) && !text.includes("Which logo?") && text.includes(screenId), "the message", sent);
    await said("");
    await page.evaluate(() => { (window as any).__refuseMessages = true; });
    await press(); await said("refused");
    check((await messages()).length === 2, "a refused message was tried again", (await messages()).length);
    await frame().getByRole("button", { name: "Copy", exact: true }).click(); await said("copied");
    check(await page.evaluate(() => navigator.clipboard.readText()) === text, "the copied message differs from the one refused");
    await page.evaluate(() => { (window as any).__refuseMessages = false; });
    await tool("add_comment", { screenId, x: 700, y: 500, text: "y" });
    await write(800, "L".repeat(1900));
    for (const x of [750, 850, 900, 950]) await write(x, `${x} ${"L".repeat(1900)}`);
    await said(""); await press(); await said("asked");
    const big = (await messages()).at(-1)!.content[0]!.text;
    check(big.length <= 8000 && big.includes(one.id) && !big.includes("LLLL"), "a long message", big.length);
    return { message: true, refused: true, long: true };
  }

  await press(); await said("attached");
  let blocks = await updated(1);
  check(blocks.length === 3 && blocks.every((b) => b.type === "text" && (b._meta["openai/group"] as { title?: string })?.title === "Comments" && !!b._meta["openai/title"]) && blocks[0]!.text.includes(one.id) && blocks[0]!.text.includes("Tighten the header"), "the attachment", blocks);
  let drafts = await messages();
  check(drafts.length === 1 && drafts[0]!.content[0]!.text === "Address these comments." && drafts[0]!._meta?.["openai/message"]?.send === false, "the draft", drafts);
  await said(""); await press(); await said("attached"); await page.waitForTimeout(300);
  check((await messages()).length === 1 && (await updates()).length === 1, "choosing it again repeated the draft", await messages());
  // Edits, new comments and resolves reach the attachment. Moving a pin does not.
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "Tighten it more", expectedText: "Tighten the header" });
  blocks = await updated(2); check(blocks.length === 3 && blocks[0]!.text.includes("Tighten it more"), "an edit", blocks);
  await tool("move_comment", { screenId, threadId: one.id, x: 200, y: 420 });
  const four = await write(950, "More space");
  blocks = await updated(3); check(blocks.length === 4, "a new comment", blocks);
  await tool("resolve_comment", { screenId, threadId: two.id });
  blocks = await updated(4); check(blocks.length === 3 && !JSON.stringify(blocks).includes(two.id), "a resolve", blocks);
  // One comment removed in the chat stays out of later updates.
  await page.evaluate((id) => { const w = window as any; w.__setContext({ updateId: "person", content: w.__context.content.filter((b: { text: string }) => !b.text.includes(id)) }); }, three.id);
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "Tighten it a lot", expectedText: "Tighten it more" });
  blocks = await updated(5); check(blocks.length === 2 && !JSON.stringify(blocks).includes(three.id) && blocks[1]!.text.includes(four.id), "a removed comment came back", blocks);
  // The host mounts the view again: what is attached is known, and the removed comment stays out.
  await page.evaluate(() => { const app = document.getElementById("app") as HTMLIFrameElement; app.srcdoc = app.srcdoc + " "; });
  await page.waitForTimeout(500);
  await frame().waitForFunction(() => !!(window as any).__screensTest, null, { timeout: 15000 });
  await frame().getByRole("button", { name: "Comments", exact: true }).click();
  await page.waitForTimeout(500);
  const remounted = (await updates()).length;
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "Tighten it", expectedText: "Tighten it a lot" });
  blocks = await updated(remounted + 1); check(blocks.length === 2 && blocks[0]!.text.endsWith("Tighten it"), "the attachment after a remount", blocks);
  // Removing everything stops the updates until the person chooses Message agent again.
  await page.evaluate(() => (window as any).__setContext(null));
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "Once more", expectedText: "Tighten it" });
  await page.waitForTimeout(500); check((await updates()).length === remounted + 1, "a cleared attachment came back", (await updates()).length);
  await press(); await said("attached"); await page.waitForTimeout(300);
  blocks = (await updates()).at(-1)!; drafts = await messages();
  check(blocks.length === 3 && drafts.length === 2, "attaching again", { blocks, drafts });
  // The chat takes the comments but not the request: the person is told, nothing stays attached, and choosing it again sends both.
  await page.evaluate(() => { const w = window as any; w.__setContext(null); w.__refuseDrafts = true; }); await said("");
  await press(); await said("refused");
  check((await updates()).at(-1)!.length === 0, "comments stayed attached without the request", (await updates()).at(-1));
  await page.evaluate(() => { (window as any).__refuseDrafts = false; });
  await press(); await said("attached");
  check((await messages()).length === 4, "a refused request was not tried again", await messages());
  // A comment removed in the chat before the chat answered the update that brought it stays out.
  await page.evaluate(() => { (window as any).__removeInFlight = "Shorter intro"; });
  await write(950, "Shorter intro"); await page.waitForTimeout(600);
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "And again", expectedText: "Once more" });
  await page.waitForTimeout(500); blocks = (await updates()).at(-1)!;
  check(JSON.stringify(blocks).includes("And again") && !JSON.stringify(blocks).includes("Shorter intro"), "a comment removed during an update came back", blocks);
  // The person removes a comment, asks for it back, then empties the message box before the chat answers: it stays empty.
  await page.evaluate((id) => { const w = window as any; w.__setContext({ updateId: "person", content: w.__context.content.filter((b: { text: string }) => !b.text.includes(id)) }); w.__holdUpdate = true; w.__releaseUpdate = null; }, one.id);
  await said(""); await press();
  await page.waitForFunction(() => !!(window as any).__releaseUpdate, null, { timeout: 5000 });
  await page.evaluate(() => { const w = window as any; w.__setContext(null); w.__holdUpdate = false; setTimeout(() => { w.__releaseUpdate(); w.__releaseUpdate = null; }, 100); });
  await page.waitForTimeout(600); await said("");
  const emptied = (await updates()).length;
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "Still out", expectedText: "And again" });
  await page.waitForTimeout(500);
  check((await updates()).length === emptied && (await updates()).at(-1)!.length === 0 && (await messages()).length === 4, "an emptied message box filled up again", (await updates()).slice(emptied - 1));
  // A comment that did not save goes nowhere.
  await page.evaluate(() => (window as any).__setContext(null)); await said("");
  await service.fault(secret, { kind: "fail-commit", code: "storage", count: 1 });
  await draft(850, 420, "Lost");
  await frame().waitForFunction(() => (window as any).__screensTest.probe(["pending"]).pending.failed === 1, null, { timeout: 5000 });
  await press(); await said("unsaved"); check((await messages()).length === 4, "an unsaved comment was sent", await messages());
  // The floating message box covers the bottom of the view: the toolbar moves above it and back.
  const toolbarBottom = async () => { const b = (await frame().locator(".screens-tools").boundingBox())!; return b.y + b.height; };
  const occlude = (rects: object[]) => page.evaluate((r) => (document.getElementById("app") as HTMLIFrameElement).contentWindow!.postMessage({ jsonrpc: "2.0", method: "ui/notifications/host-context-changed", params: { "openai/occludingRects": r } }, "*"), rects);
  await occlude([{ x: 320, y: 690, width: 640, height: 96 }]); await page.waitForTimeout(100);
  check(await toolbarBottom() <= 690, "the toolbar under the message box", await toolbarBottom());
  await occlude([]); await page.waitForTimeout(100);
  check(await toolbarBottom() > 750, "the toolbar after the message box left", await toolbarBottom());
  // Leaving the Screen while the chat still works on an update: nothing of this Screen reaches the chat after that.
  await frame().locator(".screens-failure-toast").getByRole("button", { name: "Retry" }).click();
  await settled(); await said("");
  const before = { updates: (await updates()).length, messages: (await messages()).length };
  await page.evaluate(() => { (window as any).__holdUpdate = true; });
  await press();
  await page.waitForFunction(() => !!(window as any).__releaseUpdate, null, { timeout: 5000 });
  await tool("edit_comment", { screenId, threadId: one.id, commentId: one.comments[0]!.id, text: "Too late", expectedText: "Still out" });
  await page.waitForTimeout(200);
  await frame().getByRole("link", { name: "Library", exact: true }).click();
  await frame().locator(".stage").waitFor({ state: "detached", timeout: 5000 });
  await page.evaluate(() => { const w = window as any; w.__holdUpdate = false; w.__releaseUpdate(); });
  await page.waitForTimeout(500);
  check((await updates()).length === before.updates + 1 && (await messages()).length === before.messages, "a Screen the person left still wrote to the chat", { updates: (await updates()).length, messages: (await messages()).length, before });
  return { left: true, attached: true, draftOnce: true, current: true, removed: true, remounted: true, cleared: true, unsaved: true, occluded: true };
}

/** A host that shows the view but delivers none of its tool calls, as the Claude desktop Code tab does for servers that
 *  Claude Code starts. The view must offer the local browser canvas from the tool result, and opening it must work. */
export async function verifyRelayFallback(browser: Browser, home: string, screenId: string, service: Service, origins: readonly string[]): Promise<Record<string, unknown>> {
  const adapter = new Client({ name: "screens-no-relay-host", version: "1" });
  await adapter.connect(new StdioClientTransport({ command: process.execPath, args: [path.resolve("packages/mcp/src/main.ts"), "--host", "claude"], env: { ...process.env, SCREENS_HOME: home } as Record<string, string>, stderr: "ignore" }));
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  const requests: string[] = [];
  page.on("request", (req) => { if (origins.some((o) => req.url().startsWith(o)) || /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::|\/)/i.test(req.url())) requests.push(req.url()); });
  try {
    const opener = (await adapter.listTools()).tools.find((t) => t.name === "open_screen") as { _meta?: Record<string, any> } | undefined;
    const uri = opener?._meta?.ui?.resourceUri as string | undefined;
    if (!uri) throw new Error("open_screen does not name an MCP App resource");
    const opened = await adapter.callTool({ name: "open_screen", arguments: { screenId } });
    const url = (opened.structuredContent as { url?: string } | undefined)?.url;
    if (!url) throw new Error("open_screen returned no local URL");
    const app = ((await adapter.readResource({ uri })).contents[0] as { text?: string }).text;
    if (!app) throw new Error("the canvas resource has no page");
    // Some hosts drop structuredContent from the tool result, so this one sends only the text content.
    const toolResult = { content: opened.content };
    const host = `<!doctype html><html><head><style>html,body,iframe{margin:0;width:100%;height:100%;border:0}</style></head><body><iframe id="app"></iframe><script>
window.__calls=0;window.__links=[];const app=document.getElementById('app');app.srcdoc=${JSON.stringify(app).replace(/</g, "\\u003c")};
addEventListener('message',(e)=>{if(e.source!==app.contentWindow||!e.data||e.data.jsonrpc!=='2.0')return;const m=e.data;const reply=(r)=>e.source.postMessage({jsonrpc:'2.0',id:m.id,...r},'*');
if(m.method==='ui/notifications/initialized'){e.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-input',params:{arguments:{screenId:${JSON.stringify(screenId)}}}},'*');e.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:${JSON.stringify(toolResult).replace(/</g, "\\u003c")}},'*');return;}
if(m.id===undefined||!m.method)return;
if(m.method==='ui/initialize')reply({result:{protocolVersion:'2026-01-26',hostCapabilities:{openLinks:{}},hostInfo:{name:'screens-no-relay',version:'1'}}});
else if(m.method==='tools/call'){window.__calls++;reply({error:{code:-32603,message:'MCP error -32603: IPC not available for MCP tool call'}});}
else if(m.method==='ui/open-link'){window.__links.push(m.params.url);reply({result:{}});}
else reply({error:{code:-32601,message:'Method not found'}});});
</script></body></html>`;
    await page.route("https://screens.test/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: host }));
    await page.goto("https://screens.test/");
    await page.waitForFunction(() => document.querySelector("iframe")?.contentWindow?.document.querySelector("#root"));
    const appFrame = page.frames().find((f) => f !== page.mainFrame())!;
    await appFrame.locator("[data-relay-fallback]").waitFor({ timeout: 15000 });
    const shownUrl = await appFrame.locator(".screens-relay-url").textContent();
    if (shownUrl !== url) throw new Error(`the fallback shows ${shownUrl}, not the URL open_screen returned`);
    await appFrame.getByRole("button", { name: "Open in browser", exact: true }).click();
    await page.waitForFunction(() => (window as any).__links.length > 0, null, { timeout: 5000 });
    const links = await page.evaluate(() => (window as any).__links as string[]);
    if (links.length !== 1 || links[0] !== url) throw new Error(`the view asked the host to open ${JSON.stringify(links)}, not ${url}`);
    const calls = await page.evaluate(() => (window as any).__calls as number);
    if (requests.length) throw new Error(`the embedded view requested local origins: ${requests.join(", ")}`);
    // The link the view hands the host opens the same Screen in the browser canvas.
    const tab = await context.newPage();
    await tab.goto(links[0]!);
    for (let i = 0; i < 100 && !(await service.views()).some((v) => v.screenId === screenId && !v.app); i++) await new Promise((r) => setTimeout(r, 100));
    if (!(await service.views()).some((v) => v.screenId === screenId && !v.app)) throw new Error("the browser canvas at the fallback URL never opened the Screen");
    return { fallback: true, urlFromText: true, openLink: true, browserOpened: true, relayCalls: calls, localRequests: requests.length };
  } catch (e) {
    await page.screenshot({ path: path.join(home, "..", "evidence", "relay-fallback.png") }).catch(() => {});
    throw e;
  } finally { await context.close(); await adapter.close(); }
}
