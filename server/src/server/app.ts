/**
 * The app on this PC. Bound to 127.0.0.1. Because any website the user visits can send requests to
 * localhost, every request must be addressed to localhost (stops DNS rebinding) and every action
 * needs a custom header (which other sites can't send without CORS).
 */
import path from 'node:path';
import { Hono, type Next, type Context as Request } from 'hono';
import { checkFolder, listFolders, sameDrive } from '../fs/choose-folder.js';
import {
  ADULT_MODES,
  type AdultMode,
  BadSetting,
  checkPlayer,
  type FolderKind,
  folderName,
  isFile,
  type Kind,
  type LibraryFolder,
  newPin,
  newSecret,
  type PlayerChoice,
  TRIO_DIR,
} from '../fs/config.js';
import { spelled } from '../fs/places.js';
import { isPacked } from '../fs/rar.js';
import type { WebFiles } from '../fs/web-files.js';
import { familyOf, installedPlayers, type Player, windowsPlayer } from '../media/players.js';
import { inItsFolder, inWindows, start as startProgram } from '../media/programs.js';
import { playAndFollow } from '../media/track.js';
import { candidates, withAniList, withMyDramaList } from '../meta/match.js';
import { type Hit, SourceError, type SourceName } from '../meta/types.js';
import type { Context } from './context.js';
import type { RemoteServer, RemoteState } from './remote.js';
import {
  body,
  CSP,
  needHeader,
  reportError,
  servePages,
  sharedRoutes,
  videoRoute,
} from './shared.js';
import type { Updater, UpdateState } from './updater.js';

export interface Status {
  revision: number;
  update: UpdateState;
  /** No library folder yet: the first start. */
  setup: boolean;
  /** Films and large pictures need it. */
  hasTmdb: boolean;
  /** Videos play in the browser: no player can be started here (Docker, Linux). */
  browserOnly: boolean;
  /** Titles that weren't found, or not for sure. */
  unsure: number;
  /** What is playing in the user's own player. */
  playing: { file: number; title: number; position: number; duration: number | null } | null;
}

export interface FolderState extends LibraryFolder {
  videos: number;
  titles: number;
}

export interface SettingsState {
  folders: FolderState[];
  dataDir: string;
  player: PlayerChoice;
  players: (Player & { tracked: boolean })[];
  /** What Windows opens videos with. */
  defaultPlayer: { name: string; tracked: boolean } | null;
  tmdb: { set: boolean; fromEnvironment: boolean };
  remote: RemoteState;
  hidden: { id: number; title: string }[];
  adult: AdultMode;
  packed: boolean;
}

export interface PlayResult {
  /** What it opened in; null: play it in the browser. */
  player: string | null;
  tracked: boolean;
}

const KINDS: FolderKind[] = ['auto', 'movie', 'tv', 'anime'];
const isKind = (v: unknown): v is Kind => v === 'movie' || v === 'tv' || v === 'anime';

/** In Docker the port on the computer can be reached by another name for this machine. */
const LOCAL = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

export async function localOnly(c: Request, next: Next): Promise<Response | undefined> {
  if (!LOCAL.test(c.req.header('host') ?? '')) return c.text('Forbidden', 403);
  await next();
  c.header('Content-Security-Policy', CSP);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('Cross-Origin-Resource-Policy', 'same-origin');
  return undefined;
}

export interface AppDeps {
  ctx: Context;
  updater: Updater;
  remote: RemoteServer;
  web?: WebFiles;
  /** Can programs be started here? */
  desktop?: boolean;
}

export function createApp({ ctx, updater, remote, web, desktop }: AppDeps): Hono {
  const { cfg, db, library, store, sources } = ctx;
  const canStart = desktop ?? process.platform === 'win32';
  const app = new Hono();
  let playing: Status['playing'] = null;

  app.use('*', localOnly);
  app.use('/api/*', needHeader);
  app.onError(reportError);

  app.get('/api/status', (c) =>
    c.json({
      revision: library.revision,
      update: updater.get(),
      setup: cfg.folders.length === 0,
      hasTmdb: cfg.tmdbKey !== '',
      browserOnly: !canStart,
      unsure: library.toCheck(),
      playing,
    } satisfies Status),
  );

  sharedRoutes(app, ctx, { remote: false });
  app.get('/api/video/:file{[0-9]+}', (c) => videoRoute(c, ctx));

  // ── Playing ──────────────────────────────────────────────────────────────────────────────

  const playerFor = async (file: string): Promise<{ name: string; config: PlayerChoice }> => {
    if (cfg.player.path && isFile(cfg.player.path)) {
      const known = installedPlayers().find((p) => p.path === cfg.player.path);
      const name = known?.name ?? path.basename(cfg.player.path).replace(/\.exe$/i, '');
      return { name, config: cfg.player };
    }
    // Known by its own path it can start at a time and report back, which Windows can't pass on.
    const own = await windowsPlayer(file);
    if (own && isFile(own.path)) {
      const { startArgs } = own;
      return { name: own.name, config: { path: own.path, args: ['{file}'], startArgs } };
    }
    return { name: 'your player', config: { ...cfg.player, path: null } };
  };

  /** { file, start } */
  app.post('/api/play', async (c) => {
    const b = await body(c);
    const f = library.file(Number(b.file));
    if (!f) return c.json({ error: 'That video isn’t here.' }, 404);
    if (!canStart) return c.json({ player: null, tracked: false } satisfies PlayResult);
    const abs = ctx.src.locate(f.path);
    try {
      await ctx.src.stat(abs);
    } catch {
      const away = await ctx.src.awayFolder(abs);
      const error = away
        ? `${away} can’t be reached. Is it turned on?`
        : 'That file isn’t there any more. Update the library.';
      return c.json({ error }, 410);
    }
    const inside = path.posix.basename(f.rel);
    // Of a packed video: what opens the video, not what opens RAR files.
    const packed = isPacked(abs);
    const { name, config } = await playerFor(packed ? inside : abs);
    // Windows would open it in the program for RAR files. Here it plays too.
    if (packed && !config.path) {
      return c.json({ player: null, tracked: false } satisfies PlayResult);
    }
    // MPC looks into RAR files itself; the others get it from here.
    const input =
      familyOf(config.path) === 'mpc' ? abs : String(await ctx.packed.input(abs, inside));
    const start = Math.max(0, Number(b.start) || 0);
    /** Changes when the player goes on to the next episode; null for what isn't in the library. */
    let current: { id: number; title: number } | null = f;
    let saved = 0;
    let last: { position: number; duration: number | null } | null = null;
    const save = () => {
      // Opened by mistake and closed again: that isn't watching.
      if (current && last && last.position > 20) {
        library.setProgress(current.id, last.position, last.duration);
      }
    };
    const release = ctx.awake.hold();
    const { tracked } = await playAndFollow({
      player: config,
      file: input,
      start,
      onTick: (t) => {
        if (!current) return;
        last = t;
        playing = { file: current.id, title: current.title, ...t };
        if (Date.now() - saved > 15_000) {
          saved = Date.now();
          save();
        }
      },
      onFile: (next) => {
        save();
        if (playing?.file === current?.id) playing = null;
        current = library.fileAt(next);
        last = null;
        saved = 0;
      },
      onEnd: () => {
        release();
        save();
        if (playing?.file === current?.id) playing = null;
      },
    });
    if (!tracked) release();
    return c.json({ player: name, tracked } satisfies PlayResult);
  });

  /** { file }: shows it in Explorer. */
  app.post('/api/reveal', async (c) => {
    const f = library.file(Number((await body(c)).file));
    if (!f || !canStart) return c.json({ error: 'That can’t be opened here.' }, 404);
    const abs = ctx.src.locate(f.path);
    const there = await ctx.src.stat(abs).catch(() => null);
    await startProgram(there ? inItsFolder(abs) : inWindows(path.dirname(abs)));
    return c.json({ ok: true });
  });

  // ── What a title is ──────────────────────────────────────────────────────────────────────

  app.post('/api/titles/:id{[0-9]+}/kind', async (c) => {
    const { kind } = await body(c);
    if (!isKind(kind)) throw new BadSetting('Movie, TV or anime?');
    library.setKind(Number(c.req.param('id')), kind);
    return c.json({ ok: true });
  });
  app.post('/api/titles/:id{[0-9]+}/hidden', async (c) => {
    library.setHidden(Number(c.req.param('id')), (await body(c)).on === true);
    return c.json({ ok: true });
  });
  app.post('/api/titles/:id{[0-9]+}/adult', async (c) => {
    library.setAdult(Number(c.req.param('id')), (await body(c)).on === true);
    return c.json({ ok: true });
  });
  /** "Yes, that is right." */
  app.post('/api/titles/:id{[0-9]+}/confirm', (c) => {
    db.prepare("UPDATE titles SET state = 'fixed' WHERE id = ? AND state IN ('unsure','none')").run(
      Number(c.req.param('id')),
    );
    library.changed();
    return c.json({ ok: true });
  });

  /** { title, year } */
  app.post('/api/titles/:id{[0-9]+}/name', async (c) => {
    const b = await body(c);
    const title = String(b.title ?? '').trim();
    const year = Number(b.year) || null;
    if (!title || title.length > 200) throw new BadSetting('Type a title.');
    if (year && (year < 1880 || year > 2100)) throw new BadSetting('Type a year like 2004.');
    library.rename(Number(c.req.param('id')), title, year);
    return c.json({ ok: true });
  });

  /** { show }: it is a special of that show. */
  app.post('/api/titles/:id{[0-9]+}/special', async (c) => {
    const show = Number((await body(c)).show);
    if (!library.makeSpecial(Number(c.req.param('id')), show)) {
      throw new BadSetting('Choose a show.');
    }
    return c.json({ ok: true });
  });

  app.get('/api/search-sources', async (c) => {
    const query = (c.req.query('q') ?? '').trim().slice(0, 200);
    if (!query) return c.json({ hits: [], failed: [] });
    const year = Number(c.req.query('year')) || null;
    const found = await candidates(sources, query, c.req.query('series') === '1', year);
    // The browser gets pictures only from here.
    const picture = db.prepare('INSERT OR IGNORE INTO images (url) VALUES (?)');
    const idOf = db.prepare('SELECT id FROM images WHERE url = ?').pluck();
    const hits = found.hits.map((h) => {
      if (h.poster) picture.run(h.poster);
      return { ...h, alts: [], poster: h.poster ? (idOf.get(h.poster) as number) : null };
    });
    return c.json({ hits, failed: found.failed });
  });

  /** { source, id, series } */
  app.post('/api/titles/:id{[0-9]+}/match', async (c) => {
    const id = Number(c.req.param('id'));
    const b = await body(c);
    const source = sources[b.source as SourceName];
    if (!source || typeof b.id !== 'string' || !/^(?:(?:tt)?\d+|\d+-[^/?#\s]+)$/.test(b.id)) {
      throw new BadSetting('Which one?');
    }
    const series = b.series === true;
    const seasons = db
      .prepare('SELECT DISTINCT name_season FROM files WHERE title_id = ? AND name_season > 0')
      .pluck()
      .all(id) as number[];
    try {
      const d = await source.details(b.id, series, seasons);
      if (!d) return c.json({ error: 'It isn’t there any more.' }, 404);
      const names = [d.title];
      const full =
        d.anime && d.source !== 'anilist'
          ? await withAniList(sources, { names, series }, d)
          : await withMyDramaList(sources, { names, series }, d);
      const into = library.apply(id, full, 'fixed');
      updater.start(false);
      return c.json({ id: into });
    } catch (err) {
      if (err instanceof SourceError) return c.json({ error: err.message }, 502);
      throw err;
    }
  });

  // ── Updating ─────────────────────────────────────────────────────────────────────────────

  app.post('/api/update', (c) => {
    updater.start();
    return c.json({ ok: true });
  });
  app.post('/api/update/stop', (c) => {
    updater.stop();
    return c.json({ ok: true });
  });
  app.post('/api/update/retry', (c) => {
    updater.retry(false);
    return c.json({ ok: true });
  });

  // ── Settings ─────────────────────────────────────────────────────────────────────────────

  const settings = async (): Promise<SettingsState> => {
    const count = (sql: string, f: LibraryFolder) =>
      db
        .prepare(`SELECT ${sql} FROM files WHERE rel LIKE ? ESCAPE '\\'`)
        .pluck()
        .get(`${f.name.replace(/[\\%_]/g, '\\$&')}/%`) as number;
    const own = canStart ? await windowsPlayer('x.mkv').catch(() => null) : null;
    const tracked = (exe: string) => familyOf(exe) !== null;
    return {
      folders: cfg.folders.map((f) => ({
        ...f,
        videos: count('count(*)', f),
        titles: count('count(DISTINCT title_id)', f),
      })),
      dataDir: cfg.dataDir,
      player: cfg.player,
      players: canStart ? installedPlayers().map((p) => ({ ...p, tracked: tracked(p.path) })) : [],
      defaultPlayer: own ? { name: own.name, tracked: tracked(own.path) } : null,
      tmdb: { set: cfg.tmdbKey !== '', fromEnvironment: !!process.env.TRIO_TMDB_KEY },
      remote: remote.state(),
      hidden: library.hidden(),
      adult: cfg.adult,
      packed: cfg.packed,
    };
  };
  app.get('/api/settings', async (c) => c.json(await settings()));

  app.post('/api/folders/list', async (c) => {
    const b = await body(c);
    return c.json(await listFolders(b.path, b.nearest === true));
  });
  app.post('/api/folders/check', async (c) =>
    c.json(await checkFolder((await body(c)).path, cfg, TRIO_DIR)),
  );
  /** { path, kind, sameDrive } */
  app.post('/api/folders', async (c) => {
    const b = await body(c);
    const { path: dir } = await checkFolder(b.path, cfg, TRIO_DIR, { videos: 0, ms: 0 });
    const shares = sameDrive(dir, cfg.dataDir);
    if (shares && b.sameDrive !== true) {
      throw new BadSetting('Trio keeps its own data on that drive. Allow that first.');
    }
    const kind = KINDS.includes(b.kind as FolderKind) ? (b.kind as FolderKind) : 'auto';
    const name = folderName(
      dir,
      cfg.folders.map((f) => f.name),
    );
    const folder = { path: dir, name, kind, sameDrive: shares };
    ctx.setFolders([...cfg.folders, folder]);
    updater.start();
    return c.json(await settings());
  });
  const findFolder = (v: unknown) => {
    const f = cfg.folders.find((x) => typeof v === 'string' && spelled(x.path) === spelled(v));
    if (!f) throw new BadSetting('That folder isn’t in the list.');
    return f;
  };
  app.post('/api/folders/change', async (c) => {
    const b = await body(c);
    const f = findFolder(b.path);
    const next = {
      ...f,
      ...(KINDS.includes(b.kind as FolderKind) ? { kind: b.kind as FolderKind } : {}),
    };
    ctx.setFolders(cfg.folders.map((x) => (x === f ? next : x)));
    updater.start();
    return c.json(await settings());
  });
  /** Nothing on the drive changes; what was watched is remembered. */
  app.post('/api/folders/remove', async (c) => {
    const f = findFolder((await body(c)).path);
    updater.stop();
    await updater.idle();
    ctx.setFolders(cfg.folders.filter((x) => x !== f));
    updater.start();
    return c.json(await settings());
  });

  /** { path, startArgs } */
  app.post('/api/settings/player', async (c) => {
    store.save({ player: checkPlayer(await body(c)) });
    return c.json(await settings());
  });
  /** { key }: tried out before it is saved. */
  app.post('/api/settings/tmdb', async (c) => {
    const key = String((await body(c)).key ?? '').trim();
    if (key && !/^(?:[0-9a-f]{32}|eyJ[\w-]+\.[\w-]+\.[\w-]+)$/i.test(key)) {
      throw new BadSetting(
        'That doesn’t look like a TMDB key. Copy the API Key or the API Read Access Token.',
      );
    }
    const before = cfg.tmdbKey;
    cfg.tmdbKey = key;
    try {
      if (key) await sources.tmdb.test();
      cfg.tmdbKey = before;
    } catch (err) {
      cfg.tmdbKey = before;
      throw new BadSetting((err as Error).message);
    }
    store.save({ tmdbKey: key });
    if (key) updater.retry(true);
    return c.json(await settings());
  });

  /** { on } */
  app.post('/api/settings/packed', async (c) => {
    store.save({ packed: (await body(c)).on === true });
    updater.start();
    return c.json(await settings());
  });

  /** { mode } */
  app.post('/api/settings/adult', async (c) => {
    const { mode } = await body(c);
    const adult = ADULT_MODES.find((m) => m === mode);
    if (!adult) throw new BadSetting('Hidden, on request or shown?');
    store.save({ adult });
    library.changed();
    return c.json(await settings());
  });

  /** { enabled, newPin } */
  app.post('/api/settings/remote', async (c) => {
    const b = await body(c);
    const fresh = b.newPin === true ? { pin: newPin(), secret: newSecret() } : {};
    const enabled = typeof b.enabled === 'boolean' ? b.enabled : cfg.remote.enabled;
    store.save({ remote: { ...cfg.remote, ...fresh, enabled } });
    await remote.apply();
    return c.json(await settings());
  });

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
  servePages(app, web);
  return app;
}

export type SourceHit = Omit<Hit, 'poster' | 'alts'> & { poster: number | null };
