/** What the app on the PC and the app on a phone have in common: looking, and keeping track. */
import path from 'node:path';
import type { Hono, Next, Context as Request } from 'hono';
import { type Card, episodeLabel, type Home, type TitleDetail } from '../db/library.js';
import { BadSetting } from '../fs/config.js';
import type { WebFiles } from '../fs/web-files.js';
import type { Context } from './context.js';
import { sendVideo } from './send-video.js';
import { linesOf, readSubtitles, webVtt } from './subtitles.js';

export const CSP = [
  "default-src 'self'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** Another site can't send this header without asking, so it can't act for the user. */
export const HEADER = 'x-trio';

export interface Watch {
  file: number;
  title: { id: number; title: string; backdrop: number | null; color: string | null };
  /** "S2 E5" */
  label: string | null;
  name: string | null;
  position: number;
  duration: number | null;
  url: string;
  /** For another app on the device, which isn't signed in. Null: use `url`. */
  link: string | null;
  vcodec: string | null;
  acodec: string | null;
  container: string;
  subtitles: { url: string; label: string; lang: string }[];
  next: { file: number; label: string } | null;
}

const LANGUAGE: Record<string, string> = {
  en: 'English',
  ja: 'Japanese',
  zh: 'Chinese',
  ko: 'Korean',
};

export async function body(c: Request): Promise<Record<string, unknown>> {
  const b: unknown = await c.req.json().catch(() => null);
  return b && typeof b === 'object' ? (b as Record<string, unknown>) : {};
}

export const numbers = (v: unknown): number[] =>
  Array.isArray(v) ? v.filter((n): n is number => Number.isInteger(n)).slice(0, 2000) : [];

export function reportError(err: Error, c: Request): Response {
  if (err instanceof BadSetting) return c.json({ error: err.message }, 400);
  console.error(err);
  return c.json({ error: err.message }, 500);
}

export const needHeader = async (c: Request, next: Next): Promise<Response | undefined> => {
  if (!['GET', 'HEAD'].includes(c.req.method) && c.req.header(HEADER) !== '1') {
    return c.json({ error: `Missing ${HEADER} header` }, 403);
  }
  await next();
  if (!c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
  return undefined;
};

export function sharedRoutes(
  app: Hono,
  ctx: Context,
  o: { remote: boolean; linkFor?: (file: number, name: string) => string },
): void {
  const { library, db } = ctx;

  app.get('/api/titles', (c) => c.json(library.cards() satisfies Card[]));
  app.get('/api/home', (c) => c.json(library.home() satisfies Home));
  app.get('/api/titles/:id{[0-9]+}', (c) => {
    const t = library.detail(Number(c.req.param('id')), o.remote);
    return t ? c.json(t satisfies TitleDetail) : c.json({ error: 'That title isn’t here.' }, 404);
  });

  app.post('/api/titles/:id{[0-9]+}/watchlist', async (c) => {
    library.setWatchlist(Number(c.req.param('id')), (await body(c)).on === true);
    return c.json({ ok: true });
  });
  /** { files, watched } */
  app.post('/api/watched', async (c) => {
    const b = await body(c);
    library.setWatched(numbers(b.files), b.watched === true);
    return c.json({ ok: true });
  });
  /** { file, position, duration }: from the player in the browser. */
  app.post('/api/progress', async (c) => {
    const { file, position, duration } = await body(c);
    if (typeof position === 'number' && position >= 0 && Number.isInteger(file)) {
      const length = typeof duration === 'number' && duration > 0 ? duration : null;
      library.setProgress(file as number, position, length);
    }
    return c.json({ ok: true });
  });

  app.get('/api/watch/:file{[0-9]+}', (c) => {
    const id = Number(c.req.param('file'));
    const f = library.file(id);
    const t = f && library.detail(f.title, o.remote);
    if (!f || !t) return c.json({ error: 'That video isn’t here.' }, 404);
    const episodes = t.seasons.flatMap((s) => s.episodes);
    const n = episodes.findIndex((e) => e.files.some((x) => x.id === id));
    const info = [...t.files, ...episodes.flatMap((e) => e.files)].find((x) => x.id === id);
    const after = n >= 0 ? episodes[n + 1] : undefined;
    const subs = db
      .prepare('SELECT path, lang FROM subtitles WHERE file_id = ? ORDER BY path')
      .all(id) as { path: string; lang: string | null }[];
    const used = new Map<string, number>();
    // Of a packed video this is the name it has inside.
    const name = path.posix.basename(f.rel);
    return c.json({
      file: id,
      title: { id: t.id, title: t.title, backdrop: t.backdrop, color: t.color },
      label: info ? episodeLabel(info) : null,
      name: episodes[n]?.name ?? null,
      position: info?.position ?? 0,
      duration: info?.duration ?? null,
      url: `/api/video/${id}`,
      link: o.linkFor?.(id, name) ?? null,
      vcodec: info?.vcodec ?? null,
      acodec: info?.acodec ?? null,
      container: path.extname(name).slice(1).toLowerCase(),
      subtitles: subs.map((s, i) => {
        const label = LANGUAGE[s.lang ?? ''] ?? 'Subtitles';
        const nth = (used.get(label) ?? 0) + 1;
        used.set(label, nth);
        return {
          url: `/api/subtitles/${id}/${i}`,
          label: nth > 1 ? `${label} ${nth}` : label,
          lang: s.lang ?? '',
        };
      }),
      next: after?.files[0]
        ? {
            file: after.files[0].id,
            label: episodeLabel({ season: after.season, episode: after.episode }) ?? 'Special',
          }
        : null,
    } satisfies Watch);
  });

  app.get('/api/subtitles/:file{[0-9]+}/:n{[0-9]+}', async (c) => {
    const sub = db
      .prepare('SELECT path FROM subtitles WHERE file_id = ? ORDER BY path LIMIT 1 OFFSET ?')
      .pluck()
      .get(Number(c.req.param('file')), Number(c.req.param('n'))) as string | undefined;
    const text = sub ? await readSubtitles(ctx.src, sub).catch(() => null) : null;
    if (!text) return c.json({ error: 'Those subtitles aren’t here.' }, 404);
    return c.body(webVtt(linesOf(text)), 200, { 'Content-Type': 'text/vtt; charset=utf-8' });
  });

  app.get('/img/:id{[0-9]+}/:size{[0-9a-z]+}', async (c) => {
    const image = await ctx.images.get(Number(c.req.param('id')), c.req.param('size'));
    if (!image) return c.text('No picture', 404, { 'Cache-Control': 'no-store' });
    return c.body(new Uint8Array(image), 200, {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=31536000, immutable',
    });
  });
}

export const videoRoute = async (c: Request, ctx: Context): Promise<Response> => {
  const f = ctx.library.file(Number(c.req.param('file')));
  return f
    ? sendVideo(c, ctx.src, f.path, ctx.cfg.videoExtensions, ctx.awake)
    : c.json({ error: 'Not found' }, 404);
};

export function servePages(
  app: Hono,
  web: WebFiles | undefined,
  shell: (html: string) => string = (html) => html,
): void {
  app.get('*', async (c) => {
    let p: string;
    try {
      p = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      return c.text('Not found', 404);
    }
    const reply = (data: Uint8Array | string, type: string, cache: string) =>
      c.body(typeof data === 'string' ? data : new Uint8Array(data), 200, {
        'Content-Type': type,
        'Cache-Control': cache,
      });
    const hit = p.endsWith('.html') ? null : await web?.(p);
    if (hit) {
      const forever = p.startsWith('/assets/');
      return reply(
        hit.body,
        hit.type,
        forever ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    }
    const index = /\.[a-z0-9]+$/i.test(p) ? null : await web?.('/index.html');
    return index
      ? reply(shell(index.body.toString('utf8')), index.type, 'no-cache')
      : c.text('Not found', 404);
  });
}
