/** Small ZIP reader/writer on Node's built-in zlib: enough for résumé bundles and .xlsx files. No ZIP64, no encryption. */
import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

export interface ZipEntry { name: string; data: Buffer }

/** Builds a ZIP piece by piece: write each `add()` result out, then `end()`. Holds only the index in memory. */
export function zipParts() {
  const central: Buffer[] = [];
  let offset = 0;
  let count = 0;
  return {
    add(fileName: string, data: Buffer): Buffer {
      const name = Buffer.from(fileName, 'utf8');
      const packed = deflateRawSync(data);
      const deflate = packed.length < data.length;
      const body = deflate ? packed : data;
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0);
      h.writeUInt16LE(20, 4);
      h.writeUInt16LE(0x0800, 6); // names are UTF-8
      h.writeUInt16LE(deflate ? 8 : 0, 8);
      h.writeUInt16LE(0x21, 12); // 1 Jan 1980: the date carries no meaning here
      h.writeUInt32LE(crc32(data) >>> 0, 14);
      h.writeUInt32LE(body.length, 18);
      h.writeUInt32LE(data.length, 22);
      h.writeUInt16LE(name.length, 26);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(20, 4);
      h.copy(c, 6, 4, 28); // version, flags, method, time, date, checksum, sizes, name length
      c.writeUInt32LE(offset, 42);
      central.push(c, name);
      const out = Buffer.concat([h, name, body]);
      offset += out.length;
      count++;
      return out;
    },
    end(): Buffer {
      const dir = Buffer.concat(central);
      const e = Buffer.alloc(22);
      e.writeUInt32LE(0x06054b50, 0);
      e.writeUInt16LE(count, 8);
      e.writeUInt16LE(count, 10);
      e.writeUInt32LE(dir.length, 12);
      e.writeUInt32LE(offset, 16);
      return Buffer.concat([dir, e]);
    },
  };
}

export function writeZip(entries: ZipEntry[]): Buffer {
  const z = zipParts();
  const parts = entries.map((e) => z.add(e.name, e.data));
  return Buffer.concat([...parts, z.end()]);
}

/** Reads the wanted entries. `maxBytes` caps the total unpacked size, so a small hostile file can't fill memory. */
export function readZip(buf: Buffer, wanted: (name: string) => boolean, maxBytes: number): Map<string, Buffer> {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('Not a ZIP file');
  const count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  let left = maxBytes;
  const out = new Map<string, Buffer>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('Damaged ZIP file');
    const method = buf.readUInt16LE(p + 10);
    const packed = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (!wanted(name)) continue;
    if (at + 30 > buf.length) throw new Error('Damaged ZIP file');
    const start = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28);
    const body = buf.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw new Error('Unsupported ZIP compression');
    if (left <= 0) throw new Error('The file is too large once unpacked');
    const data = method === 0 ? Buffer.from(body) : inflateRawSync(body, { maxOutputLength: left });
    left -= data.length;
    if (left < 0) throw new Error('The file is too large once unpacked');
    out.set(name, data);
  }
  return out;
}
