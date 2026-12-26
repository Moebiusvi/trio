/**
 * Videos packed in RAR files without compression, as release groups do: the video lies there in
 * pieces, one per volume. Finds the pieces, so it can be read as if it were one file. Only reads.
 */
import path from 'node:path';
import { Readable } from 'node:stream';
import type { LibraryReader } from './library-reader.js';

export interface Entry {
  /** With the folders inside the archive, if any. */
  name: string;
  /** Of the whole file, unpacked. */
  size: number;
  /** Where its bytes are in this volume. */
  offset: number;
  length: number;
  /** Not compressed and not encrypted. */
  plain: boolean;
  fromBefore: boolean;
  goesOn: boolean;
}

type ReadAt = (position: number, length: number) => Promise<Buffer>;

const RAR4 = Buffer.from('526172211a0700', 'hex');
const RAR5 = Buffer.from('526172211a070100', 'hex');
/** Enough for any header; names are short. */
const HEADER = 4096;
/** The video is the first thing in there, or comes after a few small files. */
const MOST = 40;

async function* entries4(read: ReadAt): AsyncGenerator<Entry> {
  let at = RAR4.length;
  for (let i = 0; i < MOST; i++) {
    const b = await read(at, HEADER);
    if (b.length < 7) return;
    const type = b[2];
    const flags = b.readUInt16LE(3);
    const size = b.readUInt16LE(5);
    // The headers themselves are encrypted, or it isn't what it seems.
    if (size < 7 || (type === 0x73 && flags & 0x80)) return;
    if (type === 0x74 && b.length >= Math.min(size, HEADER) && size >= 32) {
      const large = (flags & 0x100) !== 0;
      const high = (o: number) => (large ? b.readUInt32LE(o) * 2 ** 32 : 0);
      const length = b.readUInt32LE(7) + high(32);
      const from = 32 + (large ? 8 : 0);
      const raw = b.subarray(from, from + b.readUInt16LE(26));
      // A Unicode name comes behind the plain one.
      const end = flags & 0x200 ? raw.indexOf(0) : -1;
      yield {
        name: (end < 0 ? raw : raw.subarray(0, end)).toString('utf8').replaceAll('\\', '/'),
        size: b.readUInt32LE(11) + high(36),
        offset: at + size,
        length,
        plain: b[25] === 0x30 && !(flags & 0x04),
        fromBefore: (flags & 0x01) !== 0,
        goesOn: (flags & 0x02) !== 0,
      };
      at += size + length;
    } else {
      if (type === 0x7b) return;
      at += size + (flags & 0x8000 ? b.readUInt32LE(7) : 0);
    }
  }
}

/** RAR 5 writes numbers with 7 bits in a byte. */
class Numbers {
  constructor(
    private readonly b: Buffer,
    public at: number,
  ) {}
  next(): number {
    let n = 0;
    for (let i = 0; i < 8; i++) {
      const byte = this.b[this.at++];
      if (byte === undefined) throw new RangeError('Header is cut off');
      n += (byte & 0x7f) * 2 ** (7 * i);
      if (!(byte & 0x80)) break;
    }
    return n;
  }
}

async function* entries5(read: ReadAt): AsyncGenerator<Entry> {
  let at = RAR5.length;
  for (let i = 0; i < MOST; i++) {
    const b = await read(at, HEADER);
    if (b.length < 7) return;
    const n = new Numbers(b, 4);
    const size = n.next();
    const end = n.at + size;
    const type = n.next();
    const flags = n.next();
    const extra = flags & 0x01 ? n.next() : 0;
    const length = flags & 0x02 ? n.next() : 0;
    // 4: the headers are encrypted. 5: the end.
    if (!size || type === 4 || type === 5) return;
    if (type === 2) {
      const own = n.next();
      const unpacked = n.next();
      n.next();
      n.at += (own & 0x02 ? 4 : 0) + (own & 0x04 ? 4 : 0);
      const method = Math.floor(n.next() / 128) & 7;
      n.next();
      const letters = n.next();
      const name = b.subarray(n.at, n.at + letters).toString('utf8');
      let secret = false;
      const more = new Numbers(b, end - extra);
      while (extra && more.at < Math.min(end, b.length)) {
        const next = more.next() + more.at;
        secret ||= more.next() === 1;
        more.at = next;
      }
      yield {
        ...{ name, size: unpacked, offset: at + end, length, plain: method === 0 && !secret },
        ...{ fromBefore: (flags & 0x08) !== 0, goesOn: (flags & 0x10) !== 0 },
      };
    }
    at += end + length;
  }
}

/** What is in one volume. Empty for what isn't a RAR file, or is damaged. */
export async function* entries(read: ReadAt): AsyncGenerator<Entry> {
  const start = await read(0, RAR5.length);
  const all = start.equals(RAR5)
    ? entries5(read)
    : start.subarray(0, RAR4.length).equals(RAR4)
      ? entries4(read)
      : null;
  if (!all) return;
  try {
    yield* all;
  } catch (err) {
    if (!(err instanceof RangeError)) throw err;
  }
}

/** The file to open an archive with: "x.rar", "x.part1.rar", not "x.part2.rar". */
export const isFirstVolume = (name: string): boolean =>
  /\.rar$/i.test(name) && Number(/\.part(\d+)\.rar$/i.exec(name)?.[1] ?? 1) === 1;

export const isPacked = (file: string): boolean => /\.rar$/i.test(file);

/** "x.part09.rar" → "x.part10.rar"; "x.rar" → "x.r00" … "x.r99" → "x.s00" */
export function nextVolume(file: string): string {
  const part = /^(.*\.part)(\d+)(\.rar)$/is.exec(file);
  if (part) {
    const n = String(Number(part[2]) + 1).padStart(part[2]?.length ?? 1, '0');
    return `${part[1]}${n}${part[3]}`;
  }
  if (/\.rar$/i.test(file)) return file.replace(/ar$/i, '00');
  return file.replace(/([a-z])(\d\d)$/i, (_, letter: string, n: string) =>
    n === '99'
      ? `${String.fromCharCode(letter.charCodeAt(0) + 1)}00`
      : `${letter}${String(Number(n) + 1).padStart(2, '0')}`,
  );
}

const readerOf =
  (src: LibraryReader, file: string): ReadAt =>
  (position, length) =>
    src.piece(file, position, length);

/** The video in an archive, by its first volume. Null: none, or one that has to be unpacked. */
export async function packedVideo(
  src: LibraryReader,
  file: string,
  extensions: readonly string[],
): Promise<{ name: string; size: number } | null> {
  for await (const e of entries(readerOf(src, file))) {
    if (!extensions.includes(path.posix.extname(e.name).toLowerCase())) continue;
    return e.plain && !e.fromBefore ? { name: path.posix.basename(e.name), size: e.size } : null;
  }
  return null;
}

export class MissingVolumeError extends Error {
  constructor(file: string) {
    super(`A part of this video is missing: ${path.basename(file)}`);
    this.name = 'MissingVolumeError';
  }
}

interface Piece {
  file: string;
  /** Where it goes in the video. */
  start: number;
  offset: number;
  length: number;
}

async function findPieces(
  src: LibraryReader,
  first: string,
  extensions: readonly string[],
): Promise<{ name: string; size: number; pieces: Piece[] }> {
  let found: Entry | undefined;
  for await (const e of entries(readerOf(src, first))) {
    if (!extensions.includes(path.posix.extname(e.name).toLowerCase())) continue;
    if (e.plain) found = e;
    break;
  }
  if (!found) throw new Error('There is no video in this archive that can be played.');
  const { name, size } = found;
  const pieces: Piece[] = [];
  let start = 0;
  let file = first;
  let here: Entry | undefined = found;
  while (here) {
    pieces.push({ file, start, offset: here.offset, length: here.length });
    start += here.length;
    if (!here.goesOn) break;
    file = nextVolume(file);
    here = undefined;
    const volume = file;
    try {
      for await (const e of entries(readerOf(src, volume))) {
        if (e.fromBefore && e.name === name) here = e;
        break;
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
    if (!here) throw new MissingVolumeError(volume);
  }
  if (start !== size) throw new MissingVolumeError(nextVolume(file));
  return { name: path.posix.basename(name), size, pieces };
}

/** Finding the pieces asks every volume, so the last few are remembered. */
const known = new Map<string, ReturnType<typeof findPieces>>();

export interface OpenVideo {
  name: string;
  size: number;
  /** `end` is the last byte that is sent. */
  stream(range: { start: number; end: number }): Readable & { readonly bytesRead: number };
}

/** A stream that knows how much went through it, like that of a file. */
class Counted extends Readable {
  bytesRead = 0;
  constructor(private readonly chunks: AsyncGenerator<Buffer>) {
    super();
  }
  override _read(): void {
    this.chunks.next().then(
      ({ value, done }) => {
        if (!done) this.bytesRead += value.length;
        this.push(done ? null : value);
      },
      (err: Error) => this.destroy(err),
    );
  }
  override _destroy(err: Error | null, done: (err: Error | null) => void): void {
    this.chunks.return(undefined).then(
      () => done(err),
      () => done(err),
    );
  }
}

/** Any video of the library, packed or not. */
export async function openVideo(
  src: LibraryReader,
  file: string,
  extensions: readonly string[],
): Promise<OpenVideo> {
  const { size, mtimeMs } = await src.stat(file);
  if (!isPacked(file)) {
    return {
      name: path.basename(file),
      size,
      stream: (range) => src.stream(file, range),
    };
  }
  const key = `${file}|${size}|${mtimeMs}`;
  let found = known.get(key);
  if (!found) {
    found = findPieces(src, file, extensions);
    known.set(key, found);
    found.catch(() => known.delete(key));
    for (const old of [...known.keys()].slice(0, -20)) known.delete(old);
  }
  const { pieces, ...video } = await found;
  async function* chunks(start: number, end: number): AsyncGenerator<Buffer> {
    for (const p of pieces) {
      const from = Math.max(start, p.start);
      const to = Math.min(end, p.start + p.length - 1);
      if (from > to) continue;
      const range = { start: p.offset + from - p.start, end: p.offset + to - p.start };
      for await (const chunk of src.stream(p.file, range)) yield chunk as Buffer;
    }
  }
  return { ...video, stream: ({ start, end }) => new Counted(chunks(start, end)) };
}
