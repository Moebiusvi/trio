/**
 * Pictures, fetched when they are first looked at and then kept in the data folder. The browser
 * never talks to another site. `images.url` is a web address, or "frame:12" for a picture out of
 * video 12, for what no source has a picture of.
 */
import sharp from 'sharp';
import { type DB, firstFile } from '../db/db.js';
import type { DataFolder } from '../fs/data-folder.js';
import type { LibraryReader } from '../fs/library-reader.js';
import { pictureAt } from '../media/ffmpeg.js';
import { isShape, shaped } from './framing.js';
import type { FetchLike } from './types.js';

const HOSTS =
  /^(?:image\.tmdb\.org|s\d\.anilist\.co|static\.tvmaze\.com|i\.mydramalist\.com|cdn\.myanimelist\.net|(?:images|live|episodes)\.metahub\.space)$/;
const MAX_BYTES = 25 * 1024 * 1024;
export const WIDTHS = [240, 480, 1920] as const;

const allowed = (url: string) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && HOSTS.test(u.hostname);
  } catch {
    return false;
  }
};

/** At most `n` at the same time; the last one asked for goes first, as that is on screen now. */
class Line {
  private busy = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly n: number) {}

  async run<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy >= this.n) await new Promise<void>((r) => this.waiting.push(r));
    this.busy++;
    try {
      return await work();
    } finally {
      this.busy--;
      this.waiting.pop()?.();
    }
  }
}

export class Images {
  private readonly web = new Line(8);
  private readonly frames = new Line(2);
  private readonly making = new Map<string, Promise<Buffer | null>>();
  /** Don't keep asking for one that isn't there. */
  private readonly failed = new Map<number, number>();

  constructor(
    private readonly db: DB,
    private readonly storage: () => DataFolder,
    private readonly src: () => LibraryReader,
    private readonly fetchImpl: FetchLike = fetch,
    /** What to give FFmpeg to open a video. */
    private readonly input: (file: string) => Promise<string | URL> = async (f) => f,
  ) {}

  async get(id: number, size: number | string): Promise<Buffer | null> {
    const width = isShape(String(size)) ? 1920 : Number(size);
    if (!(WIDTHS as readonly number[]).includes(width)) return null;
    const rel = `images/${id}-${size}.webp`;
    const cached = await this.storage().picture(rel);
    if (cached) return cached;
    const busy = this.making.get(rel);
    if (busy) return busy;
    const work = this.make(id, String(size), width, rel).finally(() => this.making.delete(rel));
    this.making.set(rel, work);
    return work;
  }

  private async make(id: number, size: string, width: number, rel: string): Promise<Buffer | null> {
    if ((this.failed.get(id) ?? 0) > Date.now()) return null;
    const url = this.db.prepare('SELECT url FROM images WHERE id = ?').pluck().get(id);
    if (typeof url !== 'string') return null;
    try {
      const grab = (file: number) => this.frames.run(() => this.frame(file));
      let original = url.startsWith('frame:')
        ? await grab(Number(url.slice(6)))
        : await this.web.run(() => this.download(url, width));
      if (!original) {
        const own = this.ownVideo(id);
        if (own) original = await grab(own);
      }
      if (!original) throw new Error('nothing there');
      const out = isShape(size)
        ? await shaped(original, size)
        : await sharp(original)
            .resize({ width, withoutEnlargement: true })
            .webp({ quality: width > 1000 ? 80 : 82 })
            .toBuffer();
      await this.storage().save(rel, out);
      return out;
    } catch {
      this.failed.set(id, Date.now() + 10 * 60_000);
      return null;
    }
  }

  /** The video to take a picture from when a source's episode or backdrop picture isn't there. */
  private ownVideo(image: number): number | undefined {
    const episode = this.db
      .prepare(
        `SELECT f.id FROM episodes e JOIN files f ON f.title_id = e.title_id
           AND coalesce(f.season, 1) = e.season AND f.episode = e.episode WHERE e.still = @image
         LIMIT 1`,
      )
      .pluck()
      .get({ image }) as number | undefined;
    if (episode) return episode;
    const t = this.db.prepare('SELECT id, series FROM titles WHERE backdrop = ?').get(image) as
      | { id: number; series: number }
      | undefined;
    return t && firstFile(this.db, t.id, t.series === 1);
  }

  private async frame(file: number): Promise<Buffer | null> {
    const f = this.db.prepare('SELECT path, duration FROM files WHERE id = ?').get(file) as
      | { path: string; duration: number | null }
      | undefined;
    if (!f) return null;
    const input = await this.input(this.src().locate(f.path));
    // Past the opening, before anything important.
    const at = f.duration ? Math.min(f.duration * 0.22, 1200) : 240;
    const grab = (t: number) => pictureAt(input, t);
    return grab(at).catch(() => grab(5));
  }

  private async download(url: string, width: number): Promise<Buffer | null> {
    if (!allowed(url)) return null;
    // TMDB has smaller copies.
    const small = width <= 240 ? url.replace(/\/t\/p\/w780\//, '/t/p/w342/') : url;
    const res = await this.fetchImpl(small, {
      headers: { 'User-Agent': 'Trio/1.0' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return null;
    if (res.url && !allowed(res.url)) return null;
    if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length <= MAX_BYTES ? buf : null;
  }

  /** The strongest colour in a picture, for the light a title's page is shown in. */
  async color(id: number): Promise<string | null> {
    const small = await this.get(id, 240);
    if (!small) return null;
    const { data } = await sharp(small)
      .resize(24, 24, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    // Hues weighed by how vivid they are, so a grey wall doesn't win from a red coat.
    const bins = Array.from({ length: 18 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    for (let i = 0; i + 2 < data.length; i += 3) {
      const [r = 0, g = 0, b = 0] = [data[i], data[i + 1], data[i + 2]];
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (d < 12) continue;
      const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      const w = (d / 255) * (d / Math.max(max, 1));
      const bin = bins[Math.floor(h * 3) % 18];
      if (!bin) continue;
      bin.w += w;
      bin.r += r * w;
      bin.g += g * w;
      bin.b += b * w;
    }
    const top = bins.reduce((a, b) => (b.w > a.w ? b : a));
    if (top.w < 0.5) return '#6f7680';
    const hex = (n: number) =>
      Math.round(n / top.w)
        .toString(16)
        .padStart(2, '0');
    return `#${hex(top.r)}${hex(top.g)}${hex(top.b)}`;
  }
}
