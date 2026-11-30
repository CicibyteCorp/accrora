// Akışlı ZIP yazıcı (K123): bağımlılıksız, arşivin tamamı bellekte tutulmaz. Her giriş yazılırken çıkışa akar;
// çıkış dolarsa (geri basınç) beklenir. Boyutu bilinen girdiler (ekler, manifest) STORE, akan metin (CSV, JSON)
// DEFLATE + veri tanımlayıcısı (bayrak 3) ile yazılır. Adlar UTF-8 (bayrak 11). ZIP64 yok: arşiv 4 GiB'ın altında
// kalmak zorundadır (export.ts boyut sınırı çok daha küçüktür); aşılırsa yazıcı durur.
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { crc32, createDeflateRaw } from 'node:zlib';

const LIMIT = 0xffff_fff0;
const MAX_ENTRIES = 0xfffe;
const CONTROL = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/;

/** Arşive girecek her adın son denetimi: göreli, '/' ayraçlı; boş, '.', '..' bölümü, ters bölü, ':' ve denetim karakteri yok. */
export function assertSafeEntryName(name: string): void {
  const fail = (why: string): never => { throw new Error(`unsafe zip entry name (${why}): ${JSON.stringify(name)}`); };
  if (name.length === 0 || Buffer.byteLength(name) > 400) fail('length');
  if (name.startsWith('/')) fail('absolute');
  if (name.includes('\\')) fail('backslash');
  if (name.includes(':')) fail('drive or colon');
  if (CONTROL.test(name)) fail('control');
  for (const part of name.split('/')) if (part === '' || part === '.' || part === '..') fail('segment');
}

const UNSAFE = new RegExp(CONTROL.source, 'g');

/** Kullanıcının verdiği görünen adı tek, güvenli bir yol bölümüne çevirir (en çok 120 karakter, '.' ile başlamaz). */
export function safeEntryName(raw: string): string {
  let name = raw.normalize('NFC').replace(UNSAFE, '').replace(/[\\/:*?"<>|]/g, '_');
  name = name.replace(/^[.\s]+/, '');
  name = [...name].slice(0, 120).join('').replace(/[.\s]+$/, '');
  return name || 'file';
}

function dosStamp(d: Date): { date: number; time: number } {
  const year = Math.min(2107, Math.max(1980, d.getUTCFullYear()));
  return {
    date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate(),
    time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2),
  };
}

interface Central { name: Buffer; method: number; flags: number; crc: number; csize: number; size: number; offset: number }

export interface WrittenFile { path: string; bytes: number; sha256: string }

/** Çıkış: parça alıcıya verilir; alıcı hazır olunca çözülür, istemci koptuysa hata fırlatır. */
export type Sink = (chunk: Buffer) => Promise<void>;

export class ZipWriter {
  readonly #sink: Sink;
  readonly #stamp: { date: number; time: number };
  readonly #central: Central[] = [];
  readonly files: WrittenFile[] = [];
  #offset = 0;
  #closed = false;

  constructor(sink: Sink, createdAt: Date) {
    this.#sink = sink;
    this.#stamp = dosStamp(createdAt);
  }

  get bytesWritten(): number {
    return this.#offset;
  }

  async #write(chunk: Buffer): Promise<void> {
    if (this.#offset + chunk.length > LIMIT) throw new Error('zip archive too large');
    this.#offset += chunk.length;
    await this.#sink(chunk);
  }

  #local(name: Buffer, flags: number, method: number, crc: number, csize: number, size: number): Buffer {
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(flags, 6);
    h.writeUInt16LE(method, 8);
    h.writeUInt16LE(this.#stamp.time, 10);
    h.writeUInt16LE(this.#stamp.date, 12);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(csize, 18);
    h.writeUInt32LE(size, 22);
    h.writeUInt16LE(name.length, 26);
    return Buffer.concat([h, name]);
  }

  #begin(path: string): Buffer {
    if (this.#closed) throw new Error('zip already finished');
    assertSafeEntryName(path);
    if (this.#central.length >= MAX_ENTRIES) throw new Error('too many zip entries');
    if (this.files.some((f) => f.path === path)) throw new Error(`duplicate zip entry ${path}`);
    return Buffer.from(path, 'utf8');
  }

  /** Boyutu bilinen girdi (STORE). */
  async addBuffer(path: string, data: Buffer): Promise<void> {
    const name = this.#begin(path);
    const crc = crc32(data);
    const offset = this.#offset;
    await this.#write(this.#local(name, 0x0800, 0, crc, data.length, data.length));
    await this.#write(data);
    this.#central.push({ name, method: 0, flags: 0x0800, crc, csize: data.length, size: data.length, offset });
    this.files.push({ path, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
  }

  /** Akan metin girdisi (DEFLATE + veri tanımlayıcısı): `produce` metni parça parça `write` ile verir. */
  async addStream(path: string, produce: (write: (text: string) => Promise<void>) => Promise<void>): Promise<void> {
    const name = this.#begin(path);
    const flags = 0x0808;
    const offset = this.#offset;
    await this.#write(this.#local(name, flags, 8, 0, 0, 0));
    const deflate = createDeflateRaw({ level: 6 });
    const hash = createHash('sha256');
    let crc = 0;
    let size = 0;
    let csize = 0;
    // Sıkıştırılmış çıktı çıkışa akar; çıkış yavaşsa okuma durur, deflate dolar, write 'drain' bekler.
    const pump = (async () => {
      for await (const chunk of deflate as AsyncIterable<Buffer>) {
        csize += chunk.length;
        await this.#write(chunk);
      }
    })();
    pump.catch(() => {});
    const write = async (text: string) => {
      if (!text) return;
      const buf = Buffer.from(text, 'utf8');
      crc = crc32(buf, crc);
      size += buf.length;
      if (size > LIMIT) throw new Error('zip entry too large');
      hash.update(buf);
      if (!deflate.write(buf)) await Promise.race([once(deflate, 'drain'), pump.then(() => { throw new Error('zip stream closed'); })]);
    };
    try {
      await produce(write);
    } catch (error) {
      deflate.destroy();
      throw error;
    }
    deflate.end();
    await pump;
    const desc = Buffer.alloc(16);
    desc.writeUInt32LE(0x08074b50, 0);
    desc.writeUInt32LE(crc >>> 0, 4);
    desc.writeUInt32LE(csize, 8);
    desc.writeUInt32LE(size, 12);
    await this.#write(desc);
    this.#central.push({ name, method: 8, flags, crc: crc >>> 0, csize, size, offset });
    this.files.push({ path, bytes: size, sha256: hash.digest('hex') });
  }

  /** Merkez dizini ve dizin sonunu yazar. */
  async finish(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const start = this.#offset;
    for (const c of this.#central) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(0x0314, 4); // Unix, sürüm 2.0
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(c.flags, 8);
      h.writeUInt16LE(c.method, 10);
      h.writeUInt16LE(this.#stamp.time, 12);
      h.writeUInt16LE(this.#stamp.date, 14);
      h.writeUInt32LE(c.crc, 16);
      h.writeUInt32LE(c.csize, 20);
      h.writeUInt32LE(c.size, 24);
      h.writeUInt16LE(c.name.length, 28);
      h.writeUInt32LE((0o100600 << 16) >>> 0, 38); // normal dosya, 600
      h.writeUInt32LE(c.offset, 42);
      await this.#write(Buffer.concat([h, c.name]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.#central.length, 8);
    end.writeUInt16LE(this.#central.length, 10);
    end.writeUInt32LE(this.#offset - start, 12);
    end.writeUInt32LE(start, 16);
    await this.#write(end);
  }
}
