/** The whole server over a small made-up library, with TMDB answering from fake-sources.ts. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Hono } from 'hono';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Card, Home, TitleDetail } from '../src/db/library.js';
import { ConfigStore } from '../src/fs/config.js';
import { SourceError } from '../src/meta/types.js';
import { createApp, type SettingsState, type Status } from '../src/server/app.js';
import { Context } from '../src/server/context.js';
import {
  Codes,
  createRemoteApp,
  isHomeAddress,
  PinGuard,
  RemoteServer,
} from '../src/server/remote.js';
import type { Watch } from '../src/server/shared.js';
import { Updater } from '../src/server/updater.js';
import { demoLibrary } from './demo-library.js';
import { fakeSources } from './fake-sources.js';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'mc-app-'));
const lib = path.join(tmp, 'library');
const KEY = 'a'.repeat(32);
let ctx: Context;
let updater: Updater;
let app: Hono;

const NAMES = [
  'Movies/Anora.2024.1080p.mkv',
  'Movies/Civil.War.2024.1080p.mkv',
  'Movies/Nobody.Knows.This.One.2019.mkv',
  'Movies/Your.Name.2016.1080p.mkv',
  'TV/Alien.Earth.S01E01.mkv',
  'TV/Alien.Earth.S01E02.mkv',
  'TV/Alien.Earth.S01E04.mkv',
  'TV/Okusama wa Majo (2004)/Okusama wa Majo - 01.mkv',
  'TV/Okusama wa Majo (2004)/Okusama wa Majo - 02.mkv',
  'Anime/[SubsPlease] Shangri-La Frontier - 14 (1080p).mkv',
  'Anime/[SubsPlease] Shangri-La Frontier - 17 (1080p).mkv',
  'Mixed/SAVR-271.mkv',
];

const get = async <T>(url: string): Promise<T> => (await app.request(url, at)).json() as Promise<T>;
const at = { headers: { host: '127.0.0.1:8740' } };
const post = (url: string, body: object = {}, headers: Record<string, string> = {}) =>
  app.request(url, {
    method: 'POST',
    headers: { host: 'localhost:8740', 'x-trio': '1', ...headers },
    body: JSON.stringify(body),
  });
const titled = async (title: string): Promise<TitleDetail> => {
  const card = (await get<Card[]>('/api/titles')).find((c) => c.title === title);
  if (!card) throw new Error(`No ${title}`);
  return get<TitleDetail>(`/api/titles/${card.id}`);
};
const update = async () => {
  updater.start();
  await updater.idle();
};
/** Every file with its size, time and contents. */
const snapshot = (dir: string): string =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .sort()
    .map((f) => {
      const st = statSync(path.join(dir, f));
      const hash = st.isFile()
        ? createHash('sha1')
            .update(readFileSync(path.join(dir, f)))
            .digest('hex')
        : '';
      return [f, st.size, st.mtimeMs, hash].join('|');
    })
    .join('\n');
let before = '';

beforeAll(async () => {
  demoLibrary(lib, NAMES, 90);
  const book = path.join(lib, 'Movies/Some Book.mp4');
  const silence = ['-f', 'lavfi', '-i', 'anullsrc=r=22050:cl=mono', '-t', '90', '-c:a', 'aac'];
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...silence, book]);
  before = snapshot(lib);
  const config = path.join(tmp, 'config');
  mkdirSync(config);
  const folder = { path: lib, name: 'library', kind: 'auto', sameDrive: true };
  writeFileSync(
    path.join(config, 'trio.config.json'),
    JSON.stringify({ folders: [folder], tmdbKey: KEY }),
  );
  ctx = new Context(new ConfigStore(config), {
    fetchImpl: fakeSources,
    separateDrive: false,
  });
  updater = new Updater(ctx, 0);
  app = createApp({ ctx, updater, remote: new RemoteServer(ctx), desktop: false });
  await update();
}, 120_000);
afterAll(() => {
  ctx.close();
  rmSync(tmp, { recursive: true, force: true });
});

describe('the library', () => {
  it('finds out what everything is', async () => {
    const cards = await get<Card[]>('/api/titles');
    expect(cards.map((c) => [c.title, c.kind, c.state]).sort()).toEqual([
      ['Alien: Earth', 'tv', 'matched'],
      ['Anora', 'movie', 'matched'],
      ['Civil War', 'movie', 'matched'],
      ['My Wife is a Witch', 'tv', 'matched'],
      ['Nobody Knows This One', 'movie', 'none'],
      ['Shangri-La Frontier', 'anime', 'matched'],
      ['Your Name.', 'anime', 'matched'],
    ]);
    // Two films have this name.
    expect(cards.find((c) => c.title === 'Civil War')?.year).toBe(2024);
  });
  it('asks again what sort of film it is when Wikidata was busy', async () => {
    const { id } = await titled('Anora');
    const row = ctx.db.prepare('SELECT source, source_id, adult, alts FROM titles WHERE id = ?');
    const was = row.get(id) as Record<string, unknown>;
    ctx.db.prepare("UPDATE titles SET source = 'cinemeta', source_id = 'tt1' WHERE id = ?").run(id);
    const ask = vi.spyOn(ctx.sources.wikidata, 'labelsOf');
    ask.mockRejectedValueOnce(new SourceError('Wikidata', 'busy'));
    await update();
    expect((await titled('Anora')).adult).toBe(false);
    ask.mockResolvedValueOnce(new Map([['tt1', { original: null, names: [], adult: true }]]));
    await update();
    expect((await titled('Anora')).adult).toBe(true);
    await update();
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockRestore();
    ctx.db
      .prepare(
        'UPDATE titles SET source = @source, source_id = @source_id, adult = @adult, alts = @alts WHERE id = @id',
      )
      .run({ ...was, id });
    ctx.library.changed();
  });
  it('keeps 18+ titles out of sight, as far as the user wants', async () => {
    const film = await titled('Anora');
    const show = await titled('Alien: Earth');
    expect(film.adult).toBe(false);
    const veiled = async () =>
      (await get<Card[]>('/api/titles')).filter((c) => c.veiled).map((c) => c.title);
    await post(`/api/titles/${film.id}/adult`, { on: true });
    // A series too, when the user says so. The first page never has them.
    await post(`/api/titles/${show.id}/adult`, { on: true });
    expect((await veiled()).sort()).toEqual(['Alien: Earth', 'Anora']);
    const file = show.seasons[0]?.episodes[0]?.files[0]?.id ?? 0;
    await post('/api/watched', { files: [file], watched: true });
    expect(await get<Home>('/api/home')).toEqual({ resume: [], next: [] });

    await post('/api/settings/adult', { mode: 'hidden' });
    expect((await get<Card[]>('/api/titles')).map((c) => c.title)).not.toContain('Anora');
    await post('/api/settings/adult', { mode: 'shown' });
    expect(await veiled()).toEqual([]);
    expect((await get<Card[]>('/api/titles')).map((c) => c.title)).toContain('Anora');
    expect((await get<Home>('/api/home')).next).toHaveLength(1);

    await post('/api/settings/adult', { mode: 'ask' });
    await post('/api/watched', { files: [file], watched: false });
    await post(`/api/titles/${film.id}/adult`, { on: false });
    await post(`/api/titles/${show.id}/adult`, { on: false });
    expect(await veiled()).toEqual([]);
  });
  it('lists episodes, and which are missing', async () => {
    const t = await titled('Alien: Earth');
    expect(t.seasons[0]?.episodes.map((e) => [e.episode, e.name])).toEqual([
      [1, 'Chapter 1'],
      [2, 'Chapter 2'],
      [4, 'Chapter 4'],
    ]);
    expect(t.seasons[0]?.missing).toEqual([3, 5, 6, 7, 8]);
    expect(t.genres).toEqual(['Sci-Fi', 'Fantasy']);
  });
  it('places numbers that go straight on in their season', async () => {
    const t = await titled('Shangri-La Frontier');
    expect(t.seasons.map((s) => [s.season, s.episodes.map((e) => e.episode)])).toEqual([
      [1, [14]],
      [2, [2]],
    ]);
  });
  it('reads what is in the files', async () => {
    const [f] = (await titled('Anora')).files;
    expect(f).toMatchObject({ width: 1280, height: 720, vcodec: 'h264' });
    expect(f?.duration).toBeCloseTo(90, 0);
  });
  it('keeps everything on a second update', async () => {
    const ids = (await get<Card[]>('/api/titles')).map((c) => c.id);
    await update();
    expect((await get<Card[]>('/api/titles')).map((c) => c.id)).toEqual(ids);
    expect((await get<Status>('/api/status')).update.summary).toBe('Everything is up to date');
  });
  it('looks for new videos at the start, unless it did so not long ago', async () => {
    const begin = async () => {
      const u = new Updater(ctx, 0);
      const start = vi.spyOn(u, 'start');
      u.begin();
      const looked = start.mock.calls[0]?.[0];
      await u.idle();
      return looked;
    };
    const ago = (hours: number) =>
      ctx.db.prepare('UPDATE looked SET at = ?').run(Date.now() - hours * 3_600_000);
    await update();
    expect(await begin()).toBe(false);
    ago(11);
    expect(await begin()).toBe(false);
    ago(13);
    expect(await begin()).toBe(true);
    // That was a look too.
    expect(await begin()).toBe(false);
    ago(-5);
    expect(await begin()).toBe(true);
    // Stopped halfway.
    updater.start();
    updater.stop();
    await updater.idle();
    expect(await begin()).toBe(true);
    // The drive is off.
    const list = vi.spyOn(ctx.src, 'list').mockRejectedValue(new Error('away'));
    await update();
    list.mockRestore();
    expect(await begin()).toBe(true);
    expect(await get<Card[]>('/api/titles')).toHaveLength(7);
  });
  it('serves pictures', async () => {
    const t = await titled('Anora');
    const res = await app.request(`/img/${t.poster}/240`, at);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(t.color).toMatch(/^#[0-9a-f]{6}$/);
    expect((await app.request(`/img/${t.poster}/333`, at)).status).toBe(404);
    expect((await app.request(`/img/${t.poster}/square`, at)).status).toBe(200);
    expect((await app.request(`/img/${t.poster}/hexagon`, at)).status).toBe(404);
    // Nobody has a poster of this one: a picture out of the film.
    const none = await titled('Nobody Knows This One');
    expect((await app.request(`/img/${none.backdrop}/480`, at)).status).toBe(200);
  });
});

describe('watching', () => {
  const file = async (n: number) =>
    (await titled('Alien: Earth')).seasons[0]?.episodes[n]?.files[0]?.id ?? 0;
  it('goes on where you were, then with the next episode', async () => {
    const one = await file(0);
    await post('/api/progress', { file: one, position: 40, duration: 90 });
    let home = await get<Home>('/api/home');
    expect(home.resume).toMatchObject([{ file: one, label: 'S1 E1', position: 40 }]);
    expect(home.next).toEqual([]);
    await post('/api/progress', { file: one, position: 88, duration: 90 });
    home = await get<Home>('/api/home');
    expect(home.resume).toEqual([]);
    expect(home.next).toMatchObject([{ file: await file(1), label: 'S1 E2', position: 0 }]);
    expect((await titled('Alien: Earth')).watched).toBe(1);
  });
  it('stops suggesting a show that is finished', async () => {
    const files = [await file(0), await file(1), await file(2)];
    await post('/api/watched', { files, watched: true });
    expect((await get<Home>('/api/home')).next).toEqual([]);
    await post('/api/watched', { files, watched: false });
    expect((await titled('Alien: Earth')).watched).toBe(0);
  });
  it('sends the video in pieces, and subtitles as WebVTT', async () => {
    const id = (await titled('Anora')).files[0]?.id;
    const range = { headers: { ...at.headers, range: 'bytes=10-19' } };
    const res = await app.request(`/api/video/${id}`, range);
    expect(res.status).toBe(206);
    expect((await res.arrayBuffer()).byteLength).toBe(10);
    const w = await get<Watch>(`/api/watch/${id}`);
    expect(w.subtitles).toMatchObject([{ label: 'English', lang: 'en' }]);
    const vtt = await (await app.request(w.subtitles[0]?.url ?? '', at)).text();
    expect(vtt).toContain('00:00:01.000 --> 00:00:30.000\nGood evening.');
  });
  it('says so when no player can be opened here', async () => {
    const id = (await titled('Anora')).files[0]?.id;
    expect(await (await post('/api/play', { file: id })).json()).toEqual({
      player: null,
      tracked: false,
    });
  });
});

describe('what the user decides', () => {
  it('looks a title up by another name, and keeps the choice', async () => {
    const t = await titled('Nobody Knows This One');
    const { hits } = await get<{ hits: { id: string; source: string }[] }>(
      '/api/search-sources?q=tampopo',
    );
    expect(hits).toMatchObject([{ source: 'tmdb', id: '5', title: 'Tampopo' }]);
    await post(`/api/titles/${t.id}/match`, { source: 'tmdb', id: '5', series: false });
    await updater.idle();
    await update();
    expect(await titled('Tampopo')).toMatchObject({ id: t.id, state: 'fixed', year: 1985 });
    // Also when a newer version reads the name of its file differently.
    ctx.db.prepare("UPDATE aliases SET key = 'film:old' WHERE title_id = ?").run(t.id);
    await update();
    expect(await titled('Tampopo')).toMatchObject({ id: t.id, state: 'fixed', year: 1985 });
  });
  it('looks up what was left at the name of its file, once that is read better', async () => {
    const { db } = ctx;
    const t = await titled('Anora');
    const was = db.prepare('SELECT * FROM titles WHERE id = ?').get(t.id) as { names: string };
    const leave = (title: string) =>
      db
        .prepare(
          `UPDATE titles SET state = 'fixed', source = NULL, source_id = NULL, title = ?,
             names = '["02 Anora - Drama"]' WHERE id = ?`,
        )
        .run(title, t.id);
    leave('My own name');
    await update();
    expect(await titled('My own name')).toMatchObject({ id: t.id, state: 'fixed' });
    leave('02 Anora - Drama');
    await update();
    expect(await titled('Anora')).toMatchObject({ id: t.id, state: 'matched' });
    db.prepare('UPDATE titles SET names = ? WHERE id = ?').run(was.names, t.id);
  });
  it('reads the folders again after an update, though it did so not long ago', async () => {
    const { db } = ctx;
    await update();
    const files = () => db.prepare('SELECT count(*) FROM files WHERE label = ?').pluck();
    // As an older version read it: an episode that became a film.
    const [show] = [await titled('Alien: Earth')];
    const row = db
      .prepare(
        "INSERT INTO titles (kind, series, names, title, state) VALUES ('movie', 0, '[]', 'S01E01', 'none')",
      )
      .run();
    db.prepare("UPDATE files SET title_id = ?, label = 'old' WHERE rel LIKE '%S01E01.mkv'").run(
      row.lastInsertRowid,
    );
    updater.begin();
    await updater.idle();
    expect(files().get('old')).toBe(1);
    db.prepare('DELETE FROM looked').run();
    updater.begin();
    await updater.idle();
    expect(files().get('old')).toBe(0);
    expect((await titled('Alien: Earth')).files).toHaveLength(show.files.length);
  });
  it('makes one title of two that are the same', async () => {
    const [a, b] = [await titled('Anora'), await titled('Tampopo')];
    const res = await post(`/api/titles/${b.id}/match`, { source: 'tmdb', id: '2', series: false });
    expect(await res.json()).toEqual({ id: a.id });
    await updater.idle();
    expect((await titled('Anora')).files).toHaveLength(2);
    await update();
    expect((await titled('Anora')).files).toHaveLength(2);
  });
  it('keeps a category, a list and hidden titles', async () => {
    const t = await titled('Your Name.');
    await post(`/api/titles/${t.id}/kind`, { kind: 'movie' });
    await post(`/api/titles/${t.id}/watchlist`, { on: true });
    expect(await titled('Your Name.')).toMatchObject({ kind: 'movie', watchlist: true });
    await post(`/api/titles/${t.id}/hidden`, { on: true });
    expect((await get<Card[]>('/api/titles')).some((c) => c.id === t.id)).toBe(false);
    expect((await get<SettingsState>('/api/settings')).hidden).toEqual([
      { id: t.id, title: 'Your Name.' },
    ]);
    await post(`/api/titles/${t.id}/hidden`, { on: false });
  });
  it('tries a key before saving it, and never shows it', async () => {
    expect((await post('/api/settings/tmdb', { key: '0'.repeat(32) })).status).toBe(400);
    expect((await post('/api/settings/tmdb', { key: 'nonsense' })).status).toBe(400);
    expect(ctx.cfg.tmdbKey).toBe(KEY);
    const text = await (await app.request('/api/settings', at)).text();
    expect(text).not.toContain(KEY);
    expect(text).not.toContain(ctx.cfg.remote.secret);
  });
});

describe('other sites and other devices', () => {
  it('only answers to this PC by its own name', async () => {
    const evil = { headers: { host: 'evil.example' } };
    expect((await app.request('/api/titles', evil)).status).toBe(403);
    const res = await app.request('/api/update', { method: 'POST', ...at });
    expect(res.status).toBe(403);
    expect((await app.request('/api/titles', at)).headers.get('content-security-policy')).toContain(
      "default-src 'self'",
    );
  });

  it('lets a phone in with the PIN only, and only to look and watch', async () => {
    let from = '192.168.1.30';
    const codes = new Codes();
    ctx.store.save({ remote: { ...ctx.cfg.remote, enabled: true } });
    const phone = createRemoteApp(ctx, codes, undefined, () => from);
    const host = { host: '192.168.1.20:8741', 'x-trio': '1' };
    const send = (url: string, body: object, cookie = '') =>
      phone.request(url, {
        method: 'POST',
        headers: { ...host, cookie },
        body: JSON.stringify(body),
      });
    const look = (url: string, cookie = '') => phone.request(url, { headers: { ...host, cookie } });
    const id = (await titled('Anora')).files[0]?.id;
    for (const url of ['/api/titles', '/img/1/240', `/api/video/${id}`, '/api/status']) {
      expect((await look(url)).status).toBe(401);
    }
    expect((await send('/api/session', { pin: 'wrong' })).status).toBe(401);
    const ok = await send('/api/session', { pin: ctx.cfg.remote.pin });
    const cookie = ok.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect((await look('/api/titles', cookie)).status).toBe(200);
    for (const url of ['/api/settings', '/api/folders/list']) {
      expect((await look(url, cookie)).status).toBe(404);
    }
    for (const url of ['/api/play', '/api/reveal', '/api/settings/remote', '/api/folders/remove']) {
      expect((await send(url, { file: id }, cookie)).status).toBe(404);
    }
    // No paths, and a link for a player app that isn't signed in.
    const card = await titled('Anora');
    const text = await (await look(`/api/titles/${card.id}`, cookie)).text();
    expect(text).not.toContain(JSON.stringify(lib).slice(1, -1));
    const w = (await (await look(`/api/watch/${id}`, cookie)).json()) as Watch;
    const link = w.link ?? '';
    expect((await look(link)).status).toBe(200);
    expect((await look(link.replace(`/${id}/`, `/${Number(id) + 1}/`))).status).toBe(401);
    // The code of the QR picture works once.
    const code = codes.current();
    expect((await send('/api/session', { code })).status).toBe(200);
    expect((await send('/api/session', { code })).status).toBe(401);
    // Signed out is signed out, also for a copy of the cookie.
    await send('/api/session/end', {}, cookie);
    expect((await look('/api/titles', cookie)).status).toBe(401);
    from = '8.8.8.8';
    expect((await look('/api/session')).status).toBe(403);
  });

  it('makes guessing PINs slow', () => {
    const g = new PinGuard();
    for (let i = 0; i < 4; i++) expect(g.check('a', '1', '2', 0)).toBe(-1);
    expect(g.check('a', '1', '2', 0)).toBe(5 * 60_000);
    expect(g.check('a', '2', '2', 1000)).toBeGreaterThan(0);
    expect(g.check('b', '2', '2', 1000)).toBe(0);
    expect(['10.1.1.1', '::ffff:192.168.0.4', 'fe80::1'].every(isHomeAddress)).toBe(true);
    expect(['172.32.0.1', '11.0.0.1', '2001:db8::1', undefined].some(isHomeAddress)).toBe(false);
  });
});

it('forgets files that are gone, but not that they were watched', async () => {
  const t = await titled('My Wife is a Witch');
  const f = t.seasons[0]?.episodes[0]?.files[0]?.id;
  await post('/api/watched', { files: [f], watched: true });
  const [folder] = ctx.cfg.folders;
  if (!folder) throw new Error('No folder');
  expect((await post('/api/folders/remove', { path: folder.path })).status).toBe(200);
  await updater.idle();
  expect(await get<Card[]>('/api/titles')).toEqual([]);
  ctx.setFolders([folder]);
  await update();
  expect((await titled('My Wife is a Witch')).watched).toBe(1);
});

it('never touched the library', () => {
  expect(snapshot(lib)).toBe(before);
});

it('leaves out a file with only sound, also when looking again', async () => {
  const known = () =>
    ctx.db.prepare("SELECT count(*) FROM files WHERE rel LIKE '%Some Book%'").pluck().get();
  expect(ctx.db.prepare('SELECT count(*) FROM sound_only').pluck().get()).toBe(1);
  expect(known()).toBe(0);
  await update();
  expect(known()).toBe(0);
  expect((await get<Card[]>('/api/titles')).some((c) => c.title === 'Some Book')).toBe(false);
});

it('puts a film with the specials of a show, also after looking again', async () => {
  const film = await titled('Civil War');
  const show = await titled('Alien: Earth');
  const make = (id: number, to: number) => post(`/api/titles/${id}/special`, { show: to });
  expect((await make(film.id, film.id)).status).toBe(400);
  expect((await make(show.id, film.id)).status).toBe(400);
  expect((await make(film.id, show.id)).status).toBe(200);
  const specials = async () =>
    (await titled('Alien: Earth')).seasons
      .find((s) => s.season === 0)
      ?.episodes.map((e) => [e.episode, e.name]);
  expect(await specials()).toEqual([[null, 'Civil War']]);
  await update();
  expect(await specials()).toEqual([[null, 'Civil War']]);
  expect((await get<Card[]>('/api/titles')).some((c) => c.id === film.id)).toBe(false);
});
