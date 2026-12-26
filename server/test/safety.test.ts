/** The promise of the app: a library folder is only ever read. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ConfigStore } from '../src/fs/config.js';
import { DataFolder, WriteRefused } from '../src/fs/data-folder.js';
import { LibraryReader, NotInLibrary } from '../src/fs/library-reader.js';
import { BrokenLink, closest, contains, holds, leadsHere, settle } from '../src/fs/places.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'trio-safety-'));
const films = path.join(tmp, 'films');
const keep = path.join(tmp, 'keep');
/** Looks like a folder of its own, and is the library. */
const door = path.join(tmp, 'door');
const nowhere = path.join(tmp, 'nowhere');
mkdirSync(films);
writeFileSync(path.join(films, 'film.mkv'), 'x');
symlinkSync(films, door, 'junction');
symlinkSync(path.join(tmp, 'gone'), nowhere, 'junction');
const untouched = () => expect(readdirSync(films)).toEqual(['film.mkv']);
afterAll(() => {
  untouched();
  rmSync(tmp, { recursive: true, force: true });
});

const library = [{ path: films }];
const data = (dir = keep) => new DataFolder(dir, library, { separateDrive: false });

describe('the data folder', () => {
  it('can be written, without leaving drafts', async () => {
    await data().save('images/1-240.webp', 'one');
    await data().save('images/1-240.webp', 'two');
    expect(readdirSync(path.join(keep, 'images'))).toEqual(['1-240.webp']);
    expect(String(await data().picture('images/1-240.webp'))).toBe('two');
    expect(await data().picture('images/../library.db')).toBeNull();
  });
  it('is the only place that can be', async () => {
    const d = data();
    symlinkSync(films, path.join(keep, 'way-out'), 'junction');
    const others = [
      path.join(films, 'evil.txt'),
      path.join(keep, '..', 'films', 'evil.txt'),
      '../films/evil.txt',
      path.join(door, 'evil.txt'),
      'way-out/evil.txt',
      path.join(tmp, 'beside.txt'),
      `${keep}-too/evil.txt`,
    ];
    for (const place of others) await expect(d.save(place, 'x')).rejects.toThrow(WriteRefused);
    expect(() => d.place(path.join(nowhere, 'evil.txt'))).toThrow(BrokenLink);
    expect(() => d.database('way-out')).toThrow(WriteRefused);
    untouched();
  });
  it('has nothing to do with the library', () => {
    expect(() => data(path.join(films, 'data'))).toThrow(WriteRefused);
    expect(() => data(path.join(door, 'data'))).toThrow(WriteRefused);
    expect(() => data(tmp)).toThrow(WriteRefused);
    expect(() => data('\\\\localhost\\c$\\trio')).toThrow();
    untouched();
  });
  it('is on another drive, unless that was agreed to', () => {
    const dir = path.join(tmp, 'other');
    expect(() => new DataFolder(dir, library)).toThrow(WriteRefused);
    expect(existsSync(dir)).toBe(false);
    expect(new DataFolder(dir, [{ path: films, sameDrive: true }]).dir).toBe(settle(dir));
  });
});

it('reads only in the library', async () => {
  const reader = new LibraryReader([{ path: films, name: 'Films' }]);
  const film = path.join(films, 'film.mkv');
  expect(reader.locate(film)).toBe(film);
  expect(reader.locate(path.join(door, 'film.mkv'))).toContain('door');
  expect(reader.listedAs(films, path.join(films, 'a', 'b.mkv'))).toBe('Films/a/b.mkv');
  expect(String(await reader.piece(film, 0, 10))).toBe('x');
  const outside = path.join(films, '..', 'keep', 'x');
  expect(() => reader.locate(outside)).toThrow(NotInLibrary);
  expect(() => reader.stream(outside)).toThrow(NotInLibrary);
  await expect(reader.stat(outside)).rejects.toThrow(NotInLibrary);
  await expect(reader.statListed(outside)).rejects.toThrow(NotInLibrary);
  await expect(reader.list(settle(films), keep)).rejects.toThrow(NotInLibrary);
});

it('knows how folders relate', () => {
  expect(holds(films, films)).toBe(true);
  expect(holds(films, path.join(films, 'a'))).toBe(true);
  expect(holds(films, `${films}-too`)).toBe(false);
  expect(holds(path.join(films, 'a'), films)).toBe(false);
  expect(holds(path.parse(films).root, films)).toBe(true);
  expect(contains(films, path.join(door, 'new', 'film.mkv'))).toBe(true);
  expect(contains(films, keep)).toBe(false);
  expect(closest(path.join(films, 'a', 'b'))).toBe(films);
  for (const p of ['//localhost/c$', '\\\\127.0.0.1\\c$', '\\\\?\\C:\\x', `//${os.hostname()}/x`])
    expect(leadsHere(p)).toBe(true);
  for (const p of ['//some-nas/x', 'C:\\x', '/x']) expect(leadsHere(p)).toBe(false);
});

it('keeps settings, and never in a library folder', () => {
  const dir = path.join(tmp, 'config');
  mkdirSync(dir);
  const store = new ConfigStore(dir);
  store.save({ tmdbKey: 'abc' });
  expect(new ConfigStore(dir).value.tmdbKey).toBe('abc');
  const folder = { path: dir, name: 'x', kind: 'auto', sameDrive: true } as const;
  expect(() => store.save({ folders: [folder] })).toThrow(/inside a library folder/);
  expect(new ConfigStore(dir).value.folders).toEqual([]);
});
