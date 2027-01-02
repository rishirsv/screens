// Shared by the frame server and MCP App canvas. No Node APIs or network access.
import { HIDDEN_RULE, checkClassOf, type AssetManifest, type SavedControls } from "@screens/core";
import { kitScript } from "./kit.ts";
export { withSaved } from "./kit.ts";
const normalize = (from: string, ref: string): string => {
  const parts: string[] = [];
  for (const part of (from.slice(0, from.lastIndexOf("/") + 1) + ref).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { if (parts.length && parts.at(-1) !== "..") parts.pop(); else parts.push(part); } else parts.push(part);
  }
  return parts.join("/");
};
const base64 = (bytes: Uint8Array): string => {
  const toBase64 = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof toBase64 === "function") return toBase64.call(bytes);
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const PAGE_CSP = `default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline' data:; img-src data:; ` +
  `font-src data:; media-src data:; worker-src 'none'`;
export const HOST_CSP = (canvasOrigin: string): string => `${PAGE_CSP}; frame-ancestors ${canvasOrigin}`;

export interface InlineResult { readonly html: string; readonly diagnostics: readonly string[]; readonly bytes: number }

/** A srcset as [URL, size] pairs. A URL runs to the next space, so the comma inside a data: URL does not split it. */
const srcset = (value: string): (readonly [string, string])[] =>
  [...value.matchAll(/[\s,]*(\S*[^\s,])(?:,|\s+([^,]*)|$)/g)].map((m) => [m[1]!, m[2]?.trim() ?? ""] as const);

const JS = /\.(m?js)$/i;
const CSS = /\.css$/i;

/** An imported sheet in place of its @import, under the import's layer, supports and media conditions. */
const conditioned = (css: string, conditions: string): string => {
  let rest = conditions.trim();
  const wraps: string[] = [];
  const layer = /^layer(?:\(([^)]*)\))?(?=\s|$)/i.exec(rest);
  if (layer) { wraps.push(`@layer ${layer[1] ?? ""}`); rest = rest.slice(layer[0].length).trim(); }
  if (/^supports\(/i.test(rest)) {
    let end = 8, depth = 1;
    while (depth && ++end < rest.length) depth += rest[end] === "(" ? 1 : rest[end] === ")" ? -1 : 0;
    wraps.push(`@supports (${rest.slice(9, end)})`); rest = rest.slice(end + 1).trim();
  }
  if (rest) wraps.push(`@media ${rest}`);
  return wraps.reduceRight((body, at) => `${at}{${body}}`, css);
};

/** Pure given `read`. Unresolvable references become diagnostics, never network URLs. A page that can run code gets the
 *  prototype toolkit after the bridge; withSaved gives it the values saved for it. */
export function inlineBundle(entry: string, manifest: AssetManifest, read: (hash: string) => Uint8Array | null): InlineResult {
  const b = build(entry, manifest, read);
  const head = `<script type="importmap">${JSON.stringify({ imports: b.imports })}</script><script>${CHILD_BRIDGE}</script>${b.runs ? kitScript() : ""}${HIDDEN_RULE}`;
  // Not <header>: a page may leave out <head> and still have one of those.
  const tag = /<head(?:\s[^>]*)?>/i;
  return result(tag.test(b.html) ? b.html.replace(tag, (h) => h + head) : head + b.html, b.diagnostics);
}

/** The bundle as one file a person can open or send: no canvas bridge, and the canvas's rules and saved values carried in the file itself.
 *  The design sits in a sandboxed frame, as it does on the canvas: the sandbox stops forms and opening other pages, which a
 *  policy cannot, and the frame inherits the outer page's policy, so it cannot load or move to a network URL either.
 *  A browser reads the charset from the first 1024 bytes. srcdoc is in standards mode without a doctype. */
export function standalonePage(title: string, entry: string, manifest: AssetManifest, read: (hash: string) => Uint8Array | null, saved?: SavedControls): InlineResult {
  const b = build(entry, manifest, read);
  const imports = Object.keys(b.imports).length ? `<script type="importmap">${JSON.stringify({ imports: b.imports })}</script>` : "";
  // On the canvas every live page has the toolkit, for replay and slow motion. A file needs it only for a design written with it.
  const names = (hash: string) => { const body = read(hash); return !!body && /\bscreens\b/.test(new TextDecoder().decode(body)); };
  const usesKit = b.runs && Object.values(manifest).some((a) => /^text\/|javascript|json/.test(a.mediaType) && names(a.hash));
  // Single quotes keep the design's own markup readable in the file.
  const srcdoc = `${imports}${usesKit ? kitScript({ saved, live: true }) : ""}${HIDDEN_RULE}\n${b.html}`.replace(/&/g, "&amp;").replace(/'/g, "&#39;");
  return result(`<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${PAGE_CSP}"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</title><style>html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;border:0;width:100%;height:100%}</style></head>
<body><iframe sandbox="allow-scripts" srcdoc='${srcdoc}'></iframe></body></html>
`, b.diagnostics);
}

const result = (html: string, diagnostics: readonly string[]): InlineResult => ({ html, diagnostics, bytes: new TextEncoder().encode(html).length });

function build(entry: string, manifest: AssetManifest, read: (hash: string) => Uint8Array | null): { readonly html: string; readonly imports: Readonly<Record<string, string>>; readonly diagnostics: readonly string[]; readonly runs: boolean } {
  const diagnostics: string[] = [];
  const text = (p: string) => { const b = read(manifest[p]!.hash); if (!b) throw new Error(`missing content for ${p}`); return new TextDecoder().decode(b); };
  const resolve = (from: string, ref: string): string | null => {
    if (/^(data:|#|about:|javascript:)/i.test(ref)) return null;
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(ref)) { diagnostics.push(`network reference left unresolved: ${ref}`); return null; }
    const clean = ref.split(/[?#]/)[0]!;
    const p = normalize(from, clean);
    if (!manifest[p]) { diagnostics.push(`missing file ${p} (from ${from})`); return null; }
    return p;
  };
  const cache = new Map<string, string>();
  const expanding = new Set<string>();
  /** null when p is already being expanded: an import cycle, reported instead of recursing forever. */
  const dataUrl = (p: string): string | null => {
    const hit = cache.get(p); if (hit) return hit;
    if (expanding.has(p)) { diagnostics.push(`import cycle through ${p}`); return null; }
    expanding.add(p);
    let body: Uint8Array;
    try {
      if (CSS.test(p)) body = new TextEncoder().encode(rewriteCss(p, text(p)));
      else if (JS.test(p)) body = new TextEncoder().encode(rewriteJs(p, text(p)));
      else { const b = read(manifest[p]!.hash); if (!b) throw new Error(`missing content for ${p}`); body = b; }
    } finally { expanding.delete(p); }
    const url = `data:${manifest[p]!.mediaType};base64,${base64(body)}`;
    cache.set(p, url);
    return url;
  };
  const inlined = (from: string, ref: string): string | null => { const p = resolve(from, ref); return p ? dataUrl(p) : null; };
  // A linked or imported sheet goes in as text, with any </style in it escaped. An MCP App host's policy refuses a data: stylesheet, and the frame inherits that policy.
  const sheets = new Map<string, string>();
  const sheet = (p: string): string | null => {
    const hit = sheets.get(p); if (hit !== undefined) return hit;
    if (expanding.has(p)) { diagnostics.push(`import cycle through ${p}`); return null; }
    expanding.add(p);
    try { const css = rewriteCss(p, text(p)).replace(/<\/style/gi, "<\\/style"); sheets.set(p, css); return css; } finally { expanding.delete(p); }
  };
  // Comments and strings match first and stay as written.
  const rewriteCss = (from: string, css: string): string =>
    css.replace(/\/\*[\s\S]*?\*\/|@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?([^;]*);?|url\(\s*(["']?)([^"')]+)\3\s*\)|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/g, (m, sheetRef?: string, conditions?: string, _q?: string, ref?: string) => {
      if (sheetRef) { const p = resolve(from, sheetRef), body = p && sheet(p); return body === null ? m : conditioned(body, conditions ?? ""); }
      const u = ref ? inlined(from, ref.trim()) : null; return u ? `url("${u}")` : m;
    });
  // Relative module specifiers become screens:/<path> keys that the import map resolves to data: modules.
  const rewriteJs = (from: string, js: string): string =>
    js.replace(/(\bimport\s*\(\s*|\bfrom\s*|\bimport\s+)(["'])(\.{1,2}\/[^"']+|\/[^"']+)\2/g, (m, lead: string, q: string, ref: string) => {
      const p = resolve(from, ref); return p ? `${lead}${q}screens:/${p}${q}` : m;
    });

  let html = text(entry);
  const runs = checkClassOf(html, manifest) === "load";
  // Inline module scripts and styles first, so their bodies get rewritten too.
  html = html.replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs: string, css: string) => `<style${attrs}>${rewriteCss(entry, css)}</style>`);
  html = html.replace(/<!--[\s\S]*?-->|<script[\s>][\s\S]*?<\/script>|<link(\s[^>]*)>/gi, (tag, attrs?: string) => {
    if (!attrs || /\sdisabled(?=[\s=/]|$)/i.test(attrs)) return tag;
    const attr = (key: string) => { const m = new RegExp(`\\s${key}=(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(attrs); return m?.[1] ?? m?.[2] ?? m?.[3] ?? ""; };
    const rel = attr("rel").toLowerCase().split(/\s+/), p = rel.includes("stylesheet") && !rel.includes("alternate") ? resolve(entry, attr("href")) : null;
    const css = p && sheet(p);
    // Its id, media and other attributes stay, so the page's own styles and scripts still find it.
    return css === null ? tag : `<style${attrs.replace(/\s(?:rel|href)=(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi, "").replace(/\s*\/?$/, "")}>${css}</style>`;
  });
  html = html.replace(/<script([^>]*\btype=["']module["'][^>]*)>([\s\S]*?)<\/script>/gi, (m, attrs: string, js: string) =>
    /\bsrc=/.test(attrs) ? m : `<script${attrs}>${rewriteJs(entry, js)}</script>`);
  // Every asset attribute of every start tag, quoted or not. Links are navigation, not assets.
  html = html.replace(/<([a-zA-Z][\w-]*)(\s[^>]*)?>/g, (tag, name: string, attrs: string | undefined) => {
    if (!attrs) return tag;
    const out = attrs.replace(/(\s)(src|href|poster|srcset)=(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi, (m, sp: string, attr: string, d?: string, s?: string, bare?: string) => {
      const ref = d ?? s ?? bare ?? "", a = attr.toLowerCase();
      if (a === "href" && name.toLowerCase() === "a") return m;
      if (a === "srcset") return `${sp}${attr}="${srcset(ref).map(([r, size]) => `${inlined(entry, r) ?? r}${size && ` ${size}`}`).join(", ")}"`;
      const u = inlined(entry, ref); return u ? `${sp}${attr}="${u}"` : m;
    });
    return `<${name}${out}>`;
  });

  const imports: Record<string, string> = {};
  for (const p of Object.keys(manifest)) if (JS.test(p)) { const u = dataUrl(p); if (u) imports[`screens:/${p}`] = u; }
  return { html, imports, diagnostics, runs };
}

/** Runs inside the opaque child before any snapshot script. Posts only allowlisted shapes.
 *  The canvas drives piece editing: it says which pieces are selected, and may start or end a text edit on one. Selected
 *  pieces move by drag or arrow keys and one resizes by its handles; a drag from a group or the background draws a marquee.
 *  A piece in the page's flow moves by a relative offset, so the layout around it holds. The page only reports what happened.
 *  With the Interact pointer (play) the page has all input to itself: nothing here selects, edits, pans or zooms. */
export const CHILD_BRIDGE = `(()=>{const p=(m)=>parent.postMessage(m,"*");
const rawRaf=requestAnimationFrame.bind(window);
// A callback already due when the pause lands waits for the resume too. A resume may schedule one twice; the first run removes it.
let paused=false,frames=new Map(),frameId=0;
window.requestAnimationFrame=(fn)=>{if(typeof fn!=="function")return rawRaf(fn);const id=++frameId,run=(t)=>{if(!paused&&frames.delete(id))fn(t)};frames.set(id,run);if(!paused)rawRaf(run);return id};
window.cancelAnimationFrame=(id)=>{frames.delete(id)};
addEventListener("load",()=>p({kind:"ready"}));
// An MCP App host's policy refuses data: fonts. Loading the same bytes from script is not a fetch, so the policy allows it.
const faces=new Set(),loadFaces=(rules)=>{for(const r of rules){if(r.cssRules)loadFaces(r.cssRules);if(!(r instanceof CSSFontFaceRule)||faces.has(r.cssText))continue;faces.add(r.cssText);
const s=r.style,get=(k)=>s.getPropertyValue(k),m=/url\\(\\s*["']?data:[^,"')]*;base64,([^"')]+)/.exec(get("src"));if(!m)continue;
const d={};for(const [k,v] of [["style","font-style"],["weight","font-weight"],["stretch","font-stretch"],["unicodeRange","unicode-range"],["display","font-display"],["featureSettings","font-feature-settings"]])if(get(v))d[k]=get(v);
try{const f=new FontFace(get("font-family").replace(/^["']|["']$/g,""),Uint8Array.from(atob(m[1]),(c)=>c.charCodeAt(0)),d);document.fonts.add(f);f.load().catch(()=>{})}catch(_){}}};
document.addEventListener("securitypolicyviolation",(e)=>{if(e.effectiveDirective==="font-src"&&e.blockedURI.startsWith("data"))for(const x of document.styleSheets)try{loadFaces(x.cssRules)}catch(_){}});
addEventListener("error",(e)=>{if(e.target===window)p({kind:"error",message:String(e.message||"error").slice(0,200)})});
const PID=/^[a-z][a-z0-9-]{0,23}$/,at=(pid)=>pid?document.querySelector('[data-pid="'+pid+'"]'):null,piece=(t)=>t&&t.closest?t.closest("[data-pid]"):null,pidOf=(el)=>el.getAttribute("data-pid");
const free=(el)=>/absolute|fixed/.test(getComputedStyle(el).position),px=(v,d)=>{const n=parseFloat(v);return isFinite(n)?n:d};
// Table parts are placed by their table: they take text and styles, never a position or a size of their own.
const fixed=(el)=>/^(TD|TH|TR|TBODY|THEAD|TFOOT)$/.test(el.tagName);
const TOP="position:fixed;z-index:2147483647;pointer-events:none;display:none;",OUT=TOP+"box-sizing:border-box;border:0 solid #2a74f5;border-radius:2px";
const mk=(css,into)=>{const d=document.createElement("div");d.setAttribute("aria-hidden","true");d.style.cssText=css;(into||document.documentElement).appendChild(d);return d};
let zoom=1,sel=[],boxes=[],grips=null,mq=null,ed=null,was="",ring="",press=null,play=false,queued=false,nudged=null,nudgeTimer=0;
// The outline and handles keep their size on screen: k is page pixels per screen pixel at the canvas zoom.
const box=()=>{const k=1/zoom,o=1.5*k;sel.forEach((pid,i)=>{const b=boxes[i]||(boxes[i]=mk(OUT)),el=at(pid),r=el&&el.getBoundingClientRect();if(!r||!r.width){b.style.display="none";return}
Object.assign(b.style,{display:"block",borderWidth:o+"px",left:r.left-o+"px",top:r.top-o+"px",width:r.width+2*o+"px",height:r.height+2*o+"px"})});
for(let i=sel.length;i<boxes.length;i++)boxes[i].style.display="none";
if(boxes[0]&&!grips){grips=mk("position:absolute;inset:0;display:none",boxes[0]);
for(const d of ["nw","n","ne","e","se","s","sw","w"]){const g=mk("position:absolute;box-sizing:border-box;border:0 solid #2a74f5;background:#fff;pointer-events:auto;touch-action:none;cursor:"+d+"-resize;left:"+(d.includes("w")?0:d.includes("e")?100:50)+"%;top:"+(d.includes("n")?0:d.includes("s")?100:50)+"%",grips);g.dataset.grip=d}}
const one=sel.length===1?at(sel[0]):null;if(!grips)return;grips.style.display=one&&!ed&&!fixed(one)?"block":"none";grips.style.inset=-o+"px";
for(const g of grips.children)Object.assign(g.style,{width:9*k+"px",height:9*k+"px",margin:-4.5*k+"px",borderWidth:1.5*k+"px",borderRadius:2*k+"px"})};
const send=()=>{const el=sel.length===1?at(sel[0]):null,r=el&&el.getBoundingClientRect(),cs=el&&getComputedStyle(el);
p({kind:"rect",pid:el?sel[0]:null,x:r?r.left:0,y:r?r.top:0,w:r?Math.round(r.width):0,h:r?Math.round(r.height):0,size:cs?px(cs.fontSize,0):0,weight:cs?parseInt(cs.fontWeight)||400:0,italic:!!cs&&cs.fontStyle!=="normal",
align:cs?cs.textAlign:"",color:cs?cs.color:"",fill:cs?cs.backgroundColor:"",font:cs?cs.fontFamily:"",fit:cs?cs.objectFit:"",free:!!el&&free(el),
fonts:[...new Set([...document.fonts].map((f)=>String(f.family).replace(/["']/g,"")))].slice(0,12)})};
const follow=()=>{if(queued)return;queued=true;rawRaf(()=>{queued=false;box();if(sel.length)send()})};
// Where a piece starts a move or resize from, and how its position is written: left and top, absolute or as an offset.
const start=(el)=>{const cs=getComputedStyle(el),f=free(el);return{el,pid:pidOf(el),rel:!f,l:px(cs.left,f?el.offsetLeft:0),t:px(cs.top,f?el.offsetTop:0),w:px(cs.width,el.offsetWidth),h:px(cs.height,el.offsetHeight),moved:false,wide:false,tall:false}};
// A piece inside another selected piece moves with it, not on top of it.
const starts=()=>{const els=sel.map(at).filter((el)=>el&&!fixed(el));return els.filter((el)=>!els.some((o)=>o!==el&&o.contains(el))).map(start)};
const put=(s,l,t)=>{const st=s.el.style;if(s.rel&&getComputedStyle(s.el).position==="static")st.position="relative";st.left=Math.round(l)+"px";st.top=Math.round(t)+"px";if(!s.rel){st.right="auto";st.bottom="auto"}s.moved=true};
const report=(list)=>{p({kind:"move",items:list.map((s)=>({pid:s.pid,rel:s.rel,x:s.moved?px(s.el.style.left,0):null,y:s.moved?px(s.el.style.top,0):null,w:s.wide?px(s.el.style.width,0):null,h:s.tall?px(s.el.style.height,0):null}))});send()};
const finish=(keep)=>{const el=ed;if(!el)return;ed=null;el.removeEventListener("blur",blur);el.removeAttribute("contenteditable");el.style.outline=ring;
const text=el.textContent||"";if(!keep)el.textContent=was;p({kind:"text",pid:pidOf(el),text:keep&&text!==was?text.slice(0,20000):null});box();if(sel.length)send()};
const blur=()=>finish(true);
addEventListener("pointerdown",(e)=>{const t=piece(e.target),grip=e.target&&e.target.dataset?e.target.dataset.grip:null;
if(!grip)p({kind:"pointer",x:e.clientX,y:e.clientY,pid:t&&!play?pidOf(t):null,shift:e.shiftKey});
if(play||ed||e.button!==0)return;const at0={x:e.clientX,y:e.clientY,on:false};
if(grip){press={...at0,mode:"size",dir:grip,list:starts()};e.preventDefault()}
// Groups and the background draw a marquee. Text selects words; other pieces move once selected.
else if(!t||t.querySelector("[data-pid]"))press={...at0,mode:"marquee"};
else if(!t.children.length&&t.textContent.trim()&&!/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)&&!e.shiftKey&&!(sel.length>1&&sel.includes(pidOf(t))))press={...at0,mode:"text",pid:pidOf(t)};
else if(!fixed(t))press={...at0,mode:"move",pid:pidOf(t),list:null}},true);
addEventListener("pointermove",(e)=>{const d=press;if(!d)return;const dx=e.clientX-d.x,dy=e.clientY-d.y;
if(!d.on){if(Math.abs(dx)+Math.abs(dy)<4)return;
// Keep the browser's selection gesture intact while the canvas starts editing this text.
if(d.mode==="text"){press=null;p({kind:"dbl",pid:d.pid});return}if(d.mode==="move"){if(!sel.includes(d.pid))return;d.list=starts()}d.on=true;getSelection().removeAllRanges();
// Captured, so a release outside the page still ends the gesture here.
try{document.documentElement.setPointerCapture(e.pointerId);d.id=e.pointerId}catch(_){}}
e.preventDefault();
if(d.mode==="marquee"){if(!mq)mq=mk(TOP+"border:1px solid #2a74f5;background:rgba(42,116,245,.12)");
Object.assign(mq.style,{display:"block",left:Math.min(d.x,e.clientX)+"px",top:Math.min(d.y,e.clientY)+"px",width:Math.abs(dx)+"px",height:Math.abs(dy)+"px"});return}
for(const s of d.list){if(d.mode==="move"){put(s,s.l+dx,s.t+dy);continue}
const g=d.dir,st=s.el.style;if(/[ew]/.test(g)){st.width=Math.max(8,Math.round(s.w+(g.includes("w")?-dx:dx)))+"px";s.wide=true}
if(/[ns]/.test(g)){st.height=Math.max(8,Math.round(s.h+(g.includes("n")?-dy:dy)))+"px";s.tall=true}
if(/[nw]/.test(g))put(s,s.l+(g.includes("w")?dx:0),s.t+(g.includes("n")?dy:0))}box()},true);
const drop=(e)=>{const d=press;press=null;if(!d||!d.on)return;if(d.id!==undefined)try{document.documentElement.releasePointerCapture(d.id)}catch(_){}
if(d.mode!=="marquee"){report(d.list);return}
mq.style.display="none";const x0=Math.min(d.x,e.clientX),y0=Math.min(d.y,e.clientY),x1=Math.max(d.x,e.clientX),y1=Math.max(d.y,e.clientY);
// Every piece wholly inside the marquee, without the pieces inside one already taken.
const inside=[...document.querySelectorAll("[data-pid]")].filter((el)=>{const r=el.getBoundingClientRect();return r.width>0&&r.left>=x0&&r.right<=x1&&r.top>=y0&&r.bottom<=y1});
p({kind:"select",pids:inside.filter((el)=>!inside.some((o)=>o!==el&&o.contains(el))).slice(0,50).map(pidOf)})};
addEventListener("pointerup",drop,true);addEventListener("pointercancel",drop,true);
addEventListener("dblclick",(e)=>{const t=piece(e.target);if(t&&!ed&&!play)p({kind:"dbl",pid:pidOf(t)})},true);
addEventListener("message",(e)=>{const d=e.data;if(e.source!==parent||!d)return;
if(d.kind==="pause"){const next=d.paused===true;if(next===paused)return;paused=next;if(!paused)for(const run of frames.values())rawRaf(run);return}
const pid=typeof d.pid==="string"&&PID.test(d.pid)?d.pid:null;
if(d.kind==="interact"){play=d.on===true;if(play){finish(true);press=null;sel=[];box()}return}
if(d.kind==="commit"){finish(true);return}
if(d.kind==="edit"){const el=at(pid);if(!el||ed)return;ed=el;was=el.textContent||"";ring=el.style.outline;el.style.outline="none";
try{el.contentEditable="plaintext-only"}catch(_){el.contentEditable="true"}el.focus();
const s=getSelection();if(!s.rangeCount||!el.contains(s.anchorNode)){const r=document.createRange();r.selectNodeContents(el);s.removeAllRanges();s.addRange(r)}
el.addEventListener("blur",blur);box();return}
if(d.kind!=="highlight")return;if(typeof d.zoom==="number"&&d.zoom>0.01)zoom=d.zoom;sel=Array.isArray(d.pids)?d.pids.filter((x)=>typeof x==="string"&&PID.test(x)).slice(0,50):[];box();send()});
addEventListener("scroll",follow,true);addEventListener("resize",follow);
// Only scrollingElement scrolls the viewport. Body overflow can propagate to it, without making body a scroll container.
const room=(el,dx,dy)=>{const root=document.documentElement,body=document.body,scroller=document.scrollingElement,rs=getComputedStyle(root);
const fromBody=body&&getComputedStyle(body).display!=="none"&&rs.overflowX==="visible"&&rs.overflowY==="visible",vs=fromBody?getComputedStyle(body):rs;
for(let n=el instanceof Element?el:root;n;n=n.parentElement){const top=n===scroller;if(!top&&(n===root||(n===body&&fromBody)))continue;const cs=top?vs:getComputedStyle(n);
const sy=top?!/hidden|clip/.test(cs.overflowY):/auto|scroll|overlay/.test(cs.overflowY),sx=top?!/hidden|clip/.test(cs.overflowX):/auto|scroll|overlay/.test(cs.overflowX);
if(sy&&dy&&(dy>0?n.scrollTop+n.clientHeight<n.scrollHeight-1:n.scrollTop>0))return true;if(sx&&dx&&(dx>0?n.scrollLeft+n.clientWidth<n.scrollWidth-1:n.scrollLeft>0))return true}return false};
addEventListener("wheel",(e)=>{if(play)return;if(e.ctrlKey||e.metaKey){e.preventDefault();p({kind:"zoom",x:e.clientX,y:e.clientY,dy:e.deltaY,pinch:e.ctrlKey&&!e.metaKey});return}
const k=e.deltaMode===1?16:e.deltaMode===2?innerHeight:1,dx=e.deltaX*k,dy=e.deltaY*k;if(room(e.target,dx,dy))return;e.preventDefault();p({kind:"pan",dx,dy})},{passive:false,capture:true});
// A pinch the page leaves alone must not zoom the browser.
addEventListener("wheel",(e)=>{if(play&&(e.ctrlKey||e.metaKey))e.preventDefault()},{passive:false});
const field=(t)=>t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
addEventListener("keydown",(e)=>{if(ed){e.stopPropagation();if(e.key==="Escape"){e.preventDefault();finish(false)}else if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();finish(true)}return}
// A form control or the page's own editable text keeps its keys: arrows move its caret and undo is its own.
if(play||field(e.target)){if(e.key==="Escape")p({kind:"escape"});return}
// Shift held over the canvas pans it. The canvas cannot see keys pressed in here, so the page reports Shift.
if(e.key==="Shift"&&!e.repeat){p({kind:"shift",down:true});return}
// Arrow keys nudge the selection, ten pixels with Shift. A run of presses is reported once it pauses, as one move.
const dir={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
if(dir&&sel.length&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();e.stopPropagation();const k=e.shiftKey?10:1;
if(!nudged)nudged={list:starts(),x:0,y:0};nudged.x+=dir[0]*k;nudged.y+=dir[1]*k;for(const s of nudged.list)put(s,s.l+nudged.x,s.t+nudged.y);box();
clearTimeout(nudgeTimer);nudgeTimer=setTimeout(()=>{const n=nudged;nudged=null;if(n&&n.list.length)report(n.list)},350);return}
// The person's undo and redo belong to the canvas, which cannot see keys pressed in here.
if((e.metaKey||e.ctrlKey)&&!e.altKey&&e.key.toLowerCase()==="z"){e.preventDefault();p({kind:"history",redo:e.shiftKey});return}
if((e.metaKey||e.ctrlKey)&&!e.altKey&&!e.shiftKey&&e.key.toLowerCase()==="d"){e.preventDefault();if(!e.repeat)p({kind:"duplicate"});return}
if(e.key==="Escape")p({kind:"escape"})},true);
// A right-click opens the canvas menu, unless the page has its own, or the browser's is needed for selected or editable text.
const own=(t)=>play||ed||field(t)||!getSelection().isCollapsed;
addEventListener("contextmenu",(e)=>{if(e.defaultPrevented||own(e.target))return;e.preventDefault();p({kind:"menu",x:e.clientX,y:e.clientY})});
// Mod+C with no text selected copies the design. The canvas owns that clipboard entry.
addEventListener("copy",(e)=>{if(e.defaultPrevented||own(e.target))return;p({kind:"copy"})});
// Space and the tool keys, unless the page used the key itself. A page that scrolls keeps Space for scrolling, as it keeps the wheel.
const canvasKeys=(e)=>{const t=e.target;if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.shiftKey||play||ed||field(t))return;
if(e.key===" "){if((t===document.body||t===document.documentElement)&&!room(t,0,1)&&!room(t,0,-1)){e.preventDefault();if(!e.repeat)p({kind:"space",down:true})}return}
if(!e.repeat&&/^[vhicp]$/i.test(e.key))p({kind:"tool",key:e.key.toLowerCase()})};
// Added again on each press, so it runs after every listener the page put on the window.
addEventListener("keydown",()=>{removeEventListener("keydown",canvasKeys);addEventListener("keydown",canvasKeys)},true);
addEventListener("keyup",(e)=>{if(play)return;if(e.key==="Shift")p({kind:"shift",down:false});else if(e.key===" ")p({kind:"space",down:false})},true);})();`;
