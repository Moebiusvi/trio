/**
 * Trio on phones and tablets: a second, small server on the home network, off unless
 * turned on in Settings.
 *
 * - Only devices with a private address get in, and only after signing in with the PIN.
 * - They can look, watch and keep track. Settings, folders and starting programs aren't here.
 * - Sessions and links are signed with a key that changes with the PIN, so a new PIN ends them all.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { type ServerType, serve } from '@hono/node-server';
import { Hono, type Context as Request } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { encode } from 'uqr';
import type { WebFiles } from '../fs/web-files.js';
import type { Context } from './context.js';
import {
  body,
  CSP,
  needHeader,
  reportError,
  servePages,
  sharedRoutes,
  videoRoute,
} from './shared.js';

export interface RemoteState {
  enabled: boolean;
  running: boolean;
  /** Why it isn't running although it should be. */
  error: string | null;
  pin: string;
  /** Like http://192.168.1.20:8741 */
  addresses: string[];
  /** A QR code that signs a phone in: dark squares as an SVG path, `size` squares across. */
  code: { path: string; size: number } | null;
}

export interface SignInProblem {
  error: string;
  /** Milliseconds until the next try is allowed. */
  wait?: number;
}

/** Loopback, private and link-local addresses: this PC and the home network. */
export function isHomeAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(ip.replace(/^::ffff:/i, ''));
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    );
  }
  const v6 = ip.toLowerCase();
  return v6 === '::1' || /^fe[89ab][0-9a-f]:/.test(v6) || /^f[cd][0-9a-f]{2}:/.test(v6);
}

export function lanAddresses(): string[] {
  // In Docker the addresses found below are the container's, which no other device can reach.
  const set = process.env.TRIO_LAN_ADDRESS?.trim();
  if (set) return [set];
  const own = Object.values(networkInterfaces())
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal && isHomeAddress(a.address))
    .map((a) => a.address);
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  return [...new Set(own)].sort((a, b) => rank(a) - rank(b));
}

/** Only addresses of this PC: a web page can't reach us through a domain name it controls. */
const LOCAL_HOST =
  /^((\d{1,3}\.){3}\d{1,3}|\[[0-9a-f:.]+\]|localhost|[a-z0-9-]+|[a-z0-9.-]+\.local)(:\d{1,5})?$/i;

const SESSION = 'mc_session';
const LINK_LIFE = 8 * 3600_000;
const CODE_LIFE = 10 * 60_000;

/** How long this takes tells nothing about how much was right: it isn't the texts it compares. */
function agrees(given: string, wanted: string): boolean {
  const key = randomBytes(16);
  const digest = (text: string) => createHmac('sha256', key).update(text).digest();
  return timingSafeEqual(digest(given), digest(wanted));
}

/** Five wrong PINs from one address: five minutes. Twenty from anyone in ten minutes: fifteen. */
export class PinGuard {
  private readonly wrong = new Map<string, { n: number; until: number }>();
  private recent: number[] = [];
  private locked = 0;

  /** 0 when it is right, -1 when it is wrong, else how long to wait. */
  check(ip: string, typed: string, pin: string, now = Date.now()): number {
    const f = this.wrong.get(ip);
    const until = Math.max(this.locked, f?.until ?? 0);
    if (until > now) return until - now;
    if (agrees(typed.trim(), pin)) {
      this.wrong.delete(ip);
      return 0;
    }
    const n = (f?.n ?? 0) + 1;
    this.wrong.set(ip, { n, until: n >= 5 ? now + 5 * 60_000 : 0 });
    this.recent = [...this.recent.filter((t) => t > now - 10 * 60_000), now];
    if (this.recent.length >= 20) {
      this.locked = now + 15 * 60_000;
      this.recent = [];
    }
    const wait = Math.max(this.wrong.get(ip)?.until ?? 0, this.locked) - now;
    return wait > 0 ? wait : -1;
  }
}

/** One-use codes for the QR code. Only in memory, and replaced while they are shown. */
export class Codes {
  private readonly codes = new Map<string, number>();

  current(now = Date.now()): string {
    for (const [old, until] of this.codes) if (until <= now) this.codes.delete(old);
    const last = [...this.codes].at(-1);
    if (last && last[1] - now > CODE_LIFE / 2) return last[0];
    const code = randomBytes(16).toString('base64url');
    this.codes.set(code, now + CODE_LIFE);
    return code;
  }

  take(code: string, now = Date.now()): boolean {
    const until = this.codes.get(code) ?? 0;
    this.codes.delete(code);
    return until > now;
  }
}

const HEAD = `<link rel="manifest" href="/app.webmanifest" />
    <link rel="apple-touch-icon" href="/icon-180.png" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  </head>`;

/** The app shell, marked so the web app knows where it runs before it draws anything. */
const phoneShell = (html: string) =>
  html
    .replace('<html lang="en"', '<html lang="en" data-remote')
    .replace('initial-scale=1"', 'initial-scale=1, viewport-fit=cover"')
    .replace('</head>', HEAD);

const ipOf = (c: Request): string | undefined =>
  (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket
    ?.remoteAddress;

export function createRemoteApp(
  ctx: Context,
  codes: Codes,
  web?: WebFiles,
  addressOf: (c: Request) => string | undefined = ipOf,
): Hono {
  const { cfg, db, library } = ctx;
  const app = new Hono();
  const guard = new PinGuard();
  const mac = (what: string) =>
    createHmac('sha256', cfg.remote.secret).update(what).digest('base64url');

  app.use('*', async (c, next) => {
    if (!cfg.remote.enabled || !isHomeAddress(addressOf(c))) return c.text('Forbidden', 403);
    if (!LOCAL_HOST.test(c.req.header('host') ?? '')) return c.text('Forbidden', 403);
    await next();
    c.header('Content-Security-Policy', CSP);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Cross-Origin-Resource-Policy', 'same-origin');
    return undefined;
  });
  app.use('*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.text('Too big', 413) }));
  app.use('/api/*', needHeader);
  app.onError(reportError);

  const ended = db.prepare('SELECT 1 FROM ended_sessions WHERE id = ?');
  const sessionOf = (c: Request): string | null => {
    const [id, sig] = (getCookie(c, SESSION) ?? '').split('.');
    return id && sig && agrees(sig, mac(`session/${id}`)) && !ended.get(id) ? id : null;
  };

  app.get('/api/session', (c) => c.json({ signedIn: sessionOf(c) !== null }));
  /** { pin } or { code } */
  app.post('/api/session', async (c) => {
    const b = await body(c);
    if (typeof b.code === 'string') {
      if (!codes.take(b.code)) {
        const error =
          'That code was already used or is too old. Scan the new one, or type the PIN.';
        return c.json({ error } satisfies SignInProblem, 401);
      }
    } else {
      const wait = guard.check(addressOf(c) ?? '', String(b.pin ?? ''), cfg.remote.pin);
      if (wait > 0) {
        return c.json({ error: 'Too many wrong PINs.', wait } satisfies SignInProblem, 401);
      }
      if (wait < 0) return c.json({ error: 'That PIN isn’t right.' } satisfies SignInProblem, 401);
    }
    const id = randomBytes(16).toString('base64url');
    setCookie(c, SESSION, `${id}.${mac(`session/${id}`)}`, {
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
      maxAge: 400 * 24 * 3600,
    });
    return c.json({ signedIn: true });
  });
  app.post('/api/session/end', (c) => {
    const id = sessionOf(c);
    if (id) db.prepare('INSERT OR IGNORE INTO ended_sessions (id) VALUES (?)').run(id);
    deleteCookie(c, SESSION, { path: '/' });
    return c.json({ signedIn: false });
  });

  // With the cookie, or with a link made for one video: another app isn't signed in. The name at
  // the end changes nothing: such apps tell by it that this is a video.
  app.on('GET', ['/api/video/:file{[0-9]+}', '/api/video/:file{[0-9]+}/:name'], (c) => {
    const until = Number(c.req.query('e'));
    const signature = c.req.query('s') ?? '';
    const link =
      until > Date.now() && agrees(signature, mac(`watch/${c.req.param('file')}/${until}`));
    if (!link && !sessionOf(c)) return c.json({ error: 'Sign in first' }, 401);
    return videoRoute(c, ctx);
  });

  app.use('*', async (c, next) => {
    if (/^\/(?:api|img)\//.test(c.req.path) && !sessionOf(c)) {
      return c.json({ error: 'Sign in first' }, 401);
    }
    await next();
    return undefined;
  });
  app.get('/api/status', (c) =>
    c.json({ revision: library.revision, setup: false, browserOnly: true }),
  );
  sharedRoutes(app, ctx, {
    remote: true,
    linkFor: (file, name) => {
      const until = Date.now() + LINK_LIFE;
      const ext = /\.[a-z0-9]{2,4}$/i.exec(name)?.[0] ?? '.mkv';
      return `/api/video/${file}/video${ext}?e=${until}&s=${mac(`watch/${file}/${until}`)}`;
    },
  });
  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
  servePages(app, web, phoneShell);
  return app;
}

export class RemoteServer {
  private server: ServerType | null = null;
  private error: string | null = null;
  private readonly codes = new Codes();
  private readonly app: Hono;

  constructor(
    private readonly ctx: Context,
    web?: WebFiles,
  ) {
    this.app = createRemoteApp(ctx, this.codes, web);
  }

  state(): RemoteState {
    const { enabled, pin } = this.ctx.cfg.remote;
    const running = this.server !== null;
    const addresses = lanAddresses().map((ip) => `http://${ip}:${this.ctx.cfg.remotePort}`);
    let code: RemoteState['code'] = null;
    if (running && addresses[0]) {
      // After the #: that part of a link isn't sent by whatever only looks at it.
      const url = `${addresses[0]}/#k=${this.codes.current()}`;
      const { data, size } = encode(url, { border: 0, ecc: 'M' });
      const path = data
        .flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
        .join('');
      code = { path, size };
    }
    return { enabled, running, error: this.error, pin, addresses, code };
  }

  /** Starts or stops it, as Settings say. */
  async apply(): Promise<void> {
    const { enabled } = this.ctx.cfg.remote;
    if (enabled === (this.server !== null)) return;
    if (!enabled) return this.stop();
    this.error = null;
    await new Promise<void>((resolve) => {
      const port = this.ctx.cfg.remotePort;
      const server = serve({ fetch: this.app.fetch, hostname: '0.0.0.0', port }, () => {
        this.server = server;
        resolve();
      });
      server.once('error', (err: NodeJS.ErrnoException) => {
        this.error =
          err.code === 'EADDRINUSE' ? `Port ${port} is used by another program.` : err.message;
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    const { server } = this;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      if ('closeAllConnections' in server) server.closeAllConnections();
    });
  }
}
