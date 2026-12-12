// Browser canvases use service URLs; MCP Apps load image bytes through the host relay.
import { useEffect, useState, type ComponentPropsWithRef } from "react";
import { imageInfo } from "@screens/core";
import type { Service } from "@screens/client";

export function imageDataUrl(bytes: Uint8Array, mediaType = imageInfo(bytes)?.mediaType ?? "application/octet-stream"): string {
  const toBase64 = (bytes as Uint8Array & { toBase64?: () => string }).toBase64;
  if (typeof toBase64 === "function") return `data:${mediaType};base64,${toBase64.call(bytes)}`;
  let raw = ""; for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mediaType};base64,${btoa(raw)}`;
}

function lruCache(maxChars: number) {
  const map = new Map<string, string>();
  const inflight = new Map<string, Promise<string>>();
  let size = 0;
  return {
    get(key: string): string | null {
      const v = map.get(key);
      if (v === undefined) return null;
      map.delete(key); map.set(key, v);
      return v;
    },
    load(key: string, fn: () => Promise<string>): Promise<string> {
      const hit = this.get(key);
      if (hit !== null) return Promise.resolve(hit);
      const pending = inflight.get(key);
      if (pending) return pending;
      const p = fn().then((v) => {
        if (v.length <= maxChars) {
          const prev = map.get(key);
          if (prev !== undefined) { map.delete(key); size -= prev.length; }
          map.set(key, v); size += v.length;
          while (size > maxChars) { const [k, old] = map.entries().next().value!; map.delete(k); size -= old.length; }
        }
        return v;
      }).finally(() => inflight.delete(key));
      inflight.set(key, p);
      return p;
    },
    clear() { map.clear(); inflight.clear(); size = 0; },
  };
}

export const appImageCache = lruCache(24 * 1024 * 1024);
export const appSrcdocCache = lruCache(32 * 1024 * 1024);

let appService: Service | null = null;
export function configureAppContent(service: Service) {
  if (appService !== service) { appImageCache.clear(); appSrcdocCache.clear(); }
  appService = service;
}
export function useContentUrl(hash: string | null | undefined, browserUrl?: string): string | undefined {
  const [url, setUrl] = useState<string | undefined>(() => (appService && hash ? appImageCache.get(hash) ?? undefined : undefined));
  useEffect(() => {
    // A poster rendered on demand has no hash yet: ask the service for it through the relay, then read its bytes.
    const onDemand = hash ? null : browserUrl?.match(/^\/poster\/([^/]+)\/([^/]+)\/([^/?]+)\?s=(.+)$/);
    if (!appService || (!hash && !onDemand)) { setUrl(undefined); return; }
    if (hash) {
      const hit = appImageCache.get(hash);
      if (hit !== null) { setUrl(hit); return; }
    }
    let active = true;
    const svc = appService;
    (hash ? Promise.resolve(hash) : svc.poster(onDemand![1]!, onDemand![2]!, undefined, onDemand![3]!, onDemand![4]!).then((p) => p.hash))
      .then((h) => (h ? appImageCache.load(h, async () => imageDataUrl(await svc.readContent(h))) : null))
      .then((dataUrl) => { if (active && dataUrl) setUrl(dataUrl); }).catch(() => {});
    return () => { active = false; };
  }, [hash, browserUrl]);
  return appService ? url : browserUrl;
}
export function ContentImage({ hash, browserUrl, ...props }: ComponentPropsWithRef<"img"> & { hash: string; browserUrl: string }) {
  const src = useContentUrl(hash, browserUrl);
  return <img {...props} src={src} />;
}
