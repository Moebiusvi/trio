/** Packed videos: small archives, built here byte by byte. */
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigStore } from '../src/fs/config.js';
import { LibraryReader } from '../src/fs/library-reader.js';
import { isFirstVolume, nextVolume, openVideo, packedVideo } from '../src/fs/rar.js';
import { scan } from '../src/scan/scanner.js';
import { Context } from '../src/server/context.js';
import { fakeSources } from './fake-sources.js';

const tmp = mkdtempSync(path.join(tmpdir(), 'trio-rar-'));
const lib = path.join(tmp, 'library');
mkdirSync(lib);
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const src = new LibraryReader([{ path: lib, name: 'lib' }]);
const EXT = ['.mkv'];

/** One volume of the older kind. */
function rar4(name: string, data: Buffer, total: number, flags = 0, method = 0x30): Buffer {
  const main = Buffer.from('cf907300000d00000000000000', 'hex');
  const head = Buffer.alloc(32 + name.length);
  head[2] = 0x74;
  head.writeUInt16LE(0x8000 | flags, 3);
  head.writeUInt16LE(head.length, 5);
  head.writeUInt32LE(data.length, 7);
  head.writeUInt32LE(total, 11);
  head[25] = method;
  head.writeUInt16LE(name.length, 26);
  head.write(name, 32);
  const end = Buffer.from('c43d7b00400700', 'hex');
  return Buffer.concat([Buffer.from('526172211a0700', 'hex'), main, head, data, end]);
}
/** One of the newer kind, with everything in it. */
function rar5(name: string, data: Buffer): Buffer {
  const vint = (n: number): number[] => (n < 128 ? [n] : [(n & 127) | 128, ...vint(n >>> 7)]);
  const block = (body: number[]) => Buffer.from([0, 0, 0, 0, ...vint(body.length), ...body]);
  const main = block([1, 0, 0]);
  const file = block([
    ...[2, 2, ...vint(data.length), 0, ...vint(data.length), 0, 0, 0],
    ...[name.length, ...Buffer.from(name)],
  ]);
  return Buffer.concat([Buffer.from('526172211a070100', 'hex'), main, file, data]);
}
const bytes = (n: number) => Buffer.from(Array.from({ length: n }, (_, i) => (i * 7) % 251));
/** A film in volumes, each with a piece of it. */
function release(dir: string, name: string, film: Buffer, inside: string): string {
  const at = path.join(lib, dir);
  mkdirSync(at, { recursive: true });
  const size = Math.ceil(film.length / 3);
  let file = path.join(at, `${name}.rar`);
  for (let i = 0; i < 3; i++) {
    const flags = (i ? 1 : 0) | (i < 2 ? 2 : 0);
    writeFileSync(file, rar4(inside, film.subarray(i * size, (i + 1) * size), film.length, flags));
    file = nextVolume(file);
  }
  return path.join(at, `${name}.rar`);
}
const read = async (file: string, start: number, end: number) => {
  const chunks: Buffer[] = [];
  const stream = (await openVideo(src, file, EXT)).stream({ start, end });
  for await (const c of stream) chunks.push(c as Buffer);
  expect(stream.bytesRead).toBe(end - start + 1);
  return Buffer.concat(chunks);
};

it('knows the volumes', () => {
  expect(['a.rar', 'a.part01.rar', 'a.part02.rar', 'a.r00'].map(isFirstVolume)).toEqual([
    ...[true, true, false, false],
  ]);
  expect(nextVolume('a.part09.rar')).toBe('a.part10.rar');
  expect(['a.rar', 'a.r00', 'a.r99', 'a.s09'].map(nextVolume)).toEqual([
    ...['a.r00', 'a.r01', 'a.s00', 'a.s10'],
  ]);
});

describe('a packed video', () => {
  const film = bytes(300_000);
  it('reads as one file, from anywhere', async () => {
    const file = release('Film.2001.1080p-GRP', 'grp-film', film, 'grp-film.mkv');
    expect(await packedVideo(src, file, EXT)).toEqual({ name: 'grp-film.mkv', size: 300_000 });
    expect((await read(file, 0, film.length - 1)).equals(film)).toBe(true);
    // Across the end of the first volume.
    expect((await read(file, 99_990, 100_020)).equals(film.subarray(99_990, 100_021))).toBe(true);
    expect((await read(file, 299_999, 299_999)).equals(film.subarray(-1))).toBe(true);
  });
  it('reads the newer kind too', async () => {
    const file = path.join(lib, 'new.rar');
    writeFileSync(file, rar5('dir/New.mkv', film));
    expect(await packedVideo(src, file, EXT)).toEqual({ name: 'New.mkv', size: 300_000 });
    expect((await read(file, 5, 250_000)).equals(film.subarray(5, 250_001))).toBe(true);
    unlinkSync(file);
  });
  it('isn’t there when it is compressed, no video, or not a RAR file', async () => {
    const file = path.join(lib, 'odd.rar');
    for (const b of [
      rar4('a.mkv', film, film.length, 0, 0x33),
      rar4('a.iso', film, film.length),
      rar4('a.mkv', film, film.length).subarray(0, 25),
      Buffer.from('not a RAR file at all'),
    ]) {
      writeFileSync(file, b);
      expect(await packedVideo(src, file, EXT)).toBeNull();
    }
    unlinkSync(file);
  });
  it('says so when a volume is missing', async () => {
    const file = release('Broken.2002-GRP', 'b', film, 'b.mkv');
    unlinkSync(path.join(path.dirname(file), 'b.r01'));
    await expect(openVideo(src, file, EXT)).rejects.toThrow(/missing: b\.r01/);
    rmSync(path.dirname(file), { recursive: true });
  });
});

it('is only listed when the user wants it, by the name of its folder', async () => {
  const film = bytes(3000);
  release('Show.S02.1080p-GRP/Show.S02E01.1080p-GRP', 'grp-s201', film, 'grp-s201.mkv');
  release('Show.S02.1080p-GRP/Show.S02E01.1080p-GRP/Subs', 'grp-s201-subs', film, 'grp-s201.idx');
  const config = path.join(tmp, 'config');
  mkdirSync(config);
  const store = new ConfigStore(config);
  const folder = { path: lib, name: 'lib', kind: 'auto', sameDrive: true } as const;
  store.save({ folders: [folder] });
  const ctx = new Context(store, { fetchImpl: fakeSources, separateDrive: false });
  const look = () => scan(ctx.db, ctx.cfg, ctx.src, { minBytes: 0 });
  const titles = () =>
    ctx.db
      .prepare(
        `SELECT t.title, t.year, f.rel, f.season, f.episode, f.size FROM files f
         JOIN titles t ON t.id = f.title_id ORDER BY f.rel`,
      )
      .raw()
      .all();
  await look();
  expect(titles()).toEqual([]);
  store.save({ packed: true });
  await look();
  const listed = titles();
  expect(listed).toEqual([
    ['Film', 2001, 'lib/Film.2001.1080p-GRP/grp-film.mkv', null, null, 300_000],
    [
      ...['Show', null, 'lib/Show.S02.1080p-GRP/Show.S02E01.1080p-GRP/grp-s201.mkv'],
      ...[2, 1, 3000],
    ],
  ]);
  // Unpacked in the same place: once, and still the same video.
  writeFileSync(path.join(lib, 'Film.2001.1080p-GRP', 'grp-film.mkv'), bytes(300_000));
  await look();
  expect(titles()).toEqual(listed);
  // FFmpeg and other players get an address that only works here, with the key in it.
  const file = path.join(lib, 'Film.2001.1080p-GRP', 'grp-film.rar');
  const url = (await ctx.packed.input(file, 'grp-film.mkv')) as URL;
  const res = await fetch(url, { headers: { range: 'bytes=100000-100009' } });
  expect(res.status).toBe(206);
  expect(res.headers.get('content-range')).toBe('bytes 100000-100009/300000');
  expect(Buffer.from(await res.arrayBuffer()).equals(bytes(300_000).subarray(1e5, 100_010))).toBe(
    true,
  );
  expect((await fetch(new URL('/wrong/x.mkv', url))).status).toBe(404);
  ctx.close();
});
