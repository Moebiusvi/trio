/** Following a player that goes on to the next episode by itself. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfigStore } from '../src/fs/config.js';
import { mpcReports, type PlayRequest } from '../src/media/track.js';
import { createApp, type Status } from '../src/server/app.js';
import { Context } from '../src/server/context.js';
import { RemoteServer } from '../src/server/remote.js';
import { Updater } from '../src/server/updater.js';

const started = vi.hoisted(() => ({ request: null as PlayRequest | null }));
vi.mock('../src/media/track.js', async (original) => ({
  ...(await original<typeof import('../src/media/track.js')>()),
  playAndFollow: async (request: PlayRequest) => {
    started.request = request;
    return { tracked: true, startApplied: false };
  },
}));

const tmp = mkdtempSync(path.join(os.tmpdir(), 'mc-track-'));
const lib = path.join(tmp, 'library');
const one = path.join(lib, 'Show.S01E01.mkv');
const two = path.join(lib, 'Show.S01E02.mkv');

describe('what MPC reports', () => {
  const heard: unknown[] = [];
  const listen = (file = one) =>
    mpcReports({
      file,
      onTick: (t) => heard.push([t.position, t.duration]),
      onFile: (f) => heard.push(f),
    });
  const say = (report: (line: string) => void, ...lines: string[]) => {
    for (const line of lines) report(line);
  };
  beforeEach(() => {
    heard.length = 0;
  });

  it('follows it to the next file', () => {
    say(listen(), 'state\t1', 'state\t2', `playing\tA \\| B|||${one}|100`, 'at\t50', 'finished\t');
    expect(heard.splice(0)).toEqual([
      [50, 100],
      [100, 100],
    ]);
    const report = listen();
    say(report, `playing\t|||${one}|100`, 'at\t50', 'state\t3', 'at\t0', 'state\t0', 'state\t1');
    say(report, 'state\t2', 'at\t7', `playing\t|||${two}|200`, 'at\t8');
    say(report, 'state\t3', 'state\t2', `playing\t|||${one}|100`, 'at\t9');
    expect(heard).toEqual([[50, 100], two, [8, 200], one, [9, 100]]);
  });
  it('knows the file it started, however MPC spells it', () => {
    const report = listen();
    say(report, 'playing\t|||Some label|100', 'at\t1', 'playing\t|||Some label|100', 'at\t2');
    expect(heard).toEqual([
      [1, 100],
      [2, 100],
    ]);
  });
  it('doesn’t keep the length of the file before', () => {
    const report = listen();
    say(report, `playing\t|||${one}|100`, `playing\t|||${two}|0`, 'at\t3');
    expect(heard).toEqual([two, [3, null]]);
  });
});

describe('the place in every episode', () => {
  mkdirSync(lib);
  const config = path.join(tmp, 'config');
  mkdirSync(config);
  const exe = path.join(tmp, 'mpc-be64.exe');
  for (const f of [one, two, exe]) writeFileSync(f, '');
  const folder = { path: lib, name: 'library', kind: 'auto', sameDrive: true };
  writeFileSync(path.join(config, 'trio.config.json'), JSON.stringify({ folders: [folder] }));
  const ctx = new Context(new ConfigStore(config), { separateDrive: false });
  ctx.store.save({ player: { ...ctx.cfg.player, path: exe } });
  vi.spyOn(ctx.awake, 'hold').mockReturnValue(() => {});
  const app = createApp({
    ctx,
    updater: new Updater(ctx, 0),
    remote: new RemoteServer(ctx),
    desktop: true,
  });
  ctx.db.exec("INSERT INTO titles (id, kind, series, names, title) VALUES (1, 'tv', 1, '[]', 'S')");
  const add = ctx.db.prepare(
    'INSERT INTO files (id, path, rel, title_id, size, mtime, added) VALUES (?, ?, ?, 1, 0, 0, 0)',
  );
  add.run(1, one, 'one');
  add.run(2, two, 'two');
  afterAll(() => {
    ctx.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  const headers = { host: 'localhost:8740', 'x-trio': '1' };
  const playing = async () =>
    ((await (await app.request('/api/status', { headers })).json()) as Status).playing;
  const places = () =>
    ctx.db.prepare('SELECT rel, position, watched FROM progress ORDER BY rel').all();

  it('is saved with the one that plays', async () => {
    const res = await app.request('/api/play', {
      method: 'POST',
      headers,
      body: JSON.stringify({ file: 1 }),
    });
    expect(res.status).toBe(200);
    const r = started.request;
    if (!r) throw new Error('Nothing was started');
    r.onTick({ position: 30, duration: 1000 });
    r.onTick({ position: 1000, duration: 1000 });
    r.onFile(two);
    expect(await playing()).toBeNull();
    r.onTick({ position: 300, duration: 2000 });
    expect(await playing()).toEqual({ file: 2, title: 1, position: 300, duration: 2000 });
    const both = [
      { rel: 'one', position: 0, watched: 1 },
      { rel: 'two', position: 300, watched: 0 },
    ];
    expect(places()).toEqual(both);
    // Not in the library: nothing to keep.
    r.onFile(path.join(tmp, 'else.mkv'));
    r.onTick({ position: 500, duration: 600 });
    expect(await playing()).toBeNull();
    r.onEnd();
    expect(places()).toEqual(both);
  });
});
