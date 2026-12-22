// A minimal ZIP writer for downloads: UTF-8 names, no ZIP64, so the caller keeps the total under 4 GB.

import zlib from "node:zlib";

/** compress: deflate this entry. PNG bytes are already compressed, so they are stored. */
export interface ZipEntry { readonly name: string; readonly bytes: Uint8Array; readonly compress: boolean }

const UTF8 = 0x0800, VERSION = 20;

export function zip(entries: readonly ZipEntry[], now = new Date()): Buffer {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8"), data = e.compress ? zlib.deflateRawSync(e.bytes) : Buffer.from(e.bytes.buffer, e.bytes.byteOffset, e.bytes.byteLength);
    // The fields the local header and the central directory share, from "version needed" to "extra length".
    const f = Buffer.alloc(26);
    f.writeUInt16LE(VERSION, 0); f.writeUInt16LE(UTF8, 2); f.writeUInt16LE(e.compress ? 8 : 0, 4); f.writeUInt16LE(time, 6); f.writeUInt16LE(date, 8);
    f.writeUInt32LE(zlib.crc32(e.bytes), 10); f.writeUInt32LE(data.length, 14); f.writeUInt32LE(e.bytes.length, 18); f.writeUInt16LE(name.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), f, name]);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    central.push(Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), Buffer.from([VERSION, 0]), f, tail, name]));
    parts.push(local, data);
    at += local.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
