/** Asks a web service: spaced out, and again after a hiccup. */
import { type FetchLike, SourceError } from './types.js';

class Busy extends Error {}

export class Http {
  private readonly gapMs: number;
  /** Everybody who waits, in a row, and when the next one can go. */
  private queue: Promise<void> = Promise.resolve();
  private freeAt = 0;
  private restUntil = 0;

  constructor(
    private readonly source: string,
    minIntervalMs: number,
    private readonly fetchImpl: FetchLike = fetch,
    private readonly sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
  ) {
    // Made-up answers don't have to be asked for politely.
    this.gapMs = fetchImpl === fetch ? minIntervalMs : 0;
  }

  private turn(): Promise<void> {
    this.queue = this.queue.then(async () => {
      const early = this.freeAt - Date.now();
      if (early > 0) await this.sleep(early);
      this.freeAt = Math.max(this.freeAt, Date.now()) + this.gapMs;
    });
    return this.queue;
  }

  /** It asked for some patience: what isn't really needed can be left out until then. */
  get resting(): boolean {
    return Date.now() < this.restUntil;
  }

  /** Null when there is no such thing. */
  json<T>(url: string, init: RequestInit = {}): Promise<T | null> {
    return this.ask(url, init, 'application/json', (res) => res.json() as Promise<T>);
  }

  /** A page. Null when there is no such thing. */
  text(url: string): Promise<string | null> {
    return this.ask(url, {}, 'text/html', (res) => res.text());
  }

  private async ask<T>(
    url: string,
    init: RequestInit,
    accept: string,
    read: (res: Response) => Promise<T>,
  ): Promise<T | null> {
    for (let tries = 1; ; tries++) {
      try {
        await this.turn();
        return await this.once(url, init, accept, read);
      } catch (err) {
        if (err instanceof SourceError) throw err;
        if (tries === 4) {
          const why = (err as Error).message || 'busy';
          throw new SourceError(this.source, `${this.source} can’t be reached (${why}).`);
        }
        await this.sleep(500 * 2 ** tries);
      }
    }
  }

  private async once<T>(
    url: string,
    init: RequestInit,
    accept: string,
    read: (res: Response) => Promise<T>,
  ): Promise<T | null> {
    const res = await this.fetchImpl(url, {
      ...init,
      headers: { 'User-Agent': 'Trio/1.0', Accept: accept, ...init.headers },
      signal: AbortSignal.timeout(20_000),
    });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      throw new SourceError(this.source, `${this.source} doesn’t accept the key.`, true);
    }
    if (res.status === 429) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 10, 90);
      this.restUntil = Date.now() + wait * 1000;
      await this.sleep(wait * 1000);
      throw new Busy();
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return read(res);
  }
}
