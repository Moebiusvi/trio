/** Updating the library: look for videos, find out what they are, read what is in them. */
import type { Kind } from '../fs/config.js';
import { factsOf } from '../media/ffmpeg.js';
import { adultWords } from '../meta/adult.js';
import { findMatch, type Wanted } from '../meta/match.js';
import { SourceError } from '../meta/types.js';
import { type Hints, isDrama, spokenByName } from '../scan/group.js';
import { scan } from '../scan/scanner.js';
import type { Context } from './context.js';

export interface UpdateState {
  running: boolean;
  step: 'scan' | 'match' | 'probe' | null;
  done: number;
  total: number;
  /** What it is busy with. */
  current: string | null;
  stopping: boolean;
  /** When it last looked for new videos. */
  finishedAt: number | null;
  summary: string | null;
  /** Things to know about, like a folder that couldn't be read. */
  problems: string[];
}

/** Starting again within this time doesn't read all the folders again. */
const RECENT = 12 * 60 * 60 * 1000;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Runs `work` for every item, several at a time, until told to stop. */
async function each<T>(
  items: T[],
  atOnce: number,
  stop: () => boolean,
  work: (item: T) => Promise<void>,
): Promise<void> {
  const todo = [...items];
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      for (let item = todo.shift(); item !== undefined && !stop(); item = todo.shift()) {
        await work(item);
      }
    }),
  );
}

export class Updater {
  private state: UpdateState = {
    running: false,
    step: null,
    done: 0,
    total: 0,
    current: null,
    stopping: false,
    finishedAt: null,
    summary: null,
    problems: [],
  };
  private work: Promise<void> = Promise.resolve();
  /** Asked for while it was running: once more when it is done. */
  private again: boolean | null = null;

  constructor(
    private readonly ctx: Context,
    private readonly minBytes?: number,
  ) {
    this.state.finishedAt = this.lookedAt();
  }

  private lookedAt(): number | null {
    return (this.ctx.db.prepare('SELECT max(at) FROM looked').pluck().get() as number) ?? null;
  }

  /** When the app starts: looks for new videos, unless it did so not long ago. */
  begin(): void {
    const ago = Date.now() - (this.lookedAt() ?? 0);
    this.start(ago < 0 || ago > RECENT);
  }

  get(): UpdateState {
    const { current } = this.state;
    // The name of what it is busy with is on every page.
    const quiet = current && this.ctx.cfg.adult !== 'shown' && adultWords([current], null);
    return { ...this.state, current: quiet ? null : current };
  }

  idle(): Promise<void> {
    return this.work;
  }

  stop(): void {
    this.again = null;
    if (this.state.running) this.state.stopping = true;
  }

  /** `look`: also look for new videos; otherwise only finish what is waiting. */
  start(look = true): void {
    if (this.state.running) {
      this.again = look || this.again === true;
      return;
    }
    this.state = { ...this.state, running: true, stopping: false, problems: [], summary: null };
    this.work = this.run(look)
      .catch((err: Error) => {
        console.error(err);
        this.state.problems.push(err.message);
      })
      .finally(() => {
        const stopped = this.state.stopping;
        Object.assign(this.state, {
          running: false,
          stopping: false,
          step: null,
          current: null,
          ...(look ? { finishedAt: Date.now() } : {}),
        });
        this.ctx.library.changed();
        const { again } = this;
        this.again = null;
        if (again !== null && !stopped) this.start(again);
      });
  }

  private readonly stopped = () => this.state.stopping;

  private step(step: UpdateState['step'], total = 0): void {
    Object.assign(this.state, { step, total, done: 0, current: null });
  }

  private async run(look: boolean): Promise<void> {
    const { cfg, db, src, library } = this.ctx;
    let summary = '';
    if (look) {
      this.step('scan');
      // Until it is through: stopped halfway, the next start has to look again.
      db.prepare('DELETE FROM looked').run();
      const r = await scan(db, cfg, src, {
        ...(this.minBytes === undefined ? {} : { minBytes: this.minBytes }),
        shouldStop: this.stopped,
        onProgress: (videos, folder) =>
          Object.assign(this.state, { done: videos, current: folder }),
      });
      library.changed();
      this.state.problems.push(...r.errors.slice(0, 5));
      if (r.stopped) return;
      if (!r.away) db.prepare('INSERT INTO looked VALUES (?)').run(Date.now());
      summary = [
        r.newTitles ? plural(r.newTitles, 'new title') : '',
        r.newFiles ? plural(r.newFiles, 'new video') : '',
        r.gone ? `${plural(r.gone, 'video')} gone` : '',
      ]
        .filter(Boolean)
        .join(', ');
    }
    await this.match();
    // What is spoken in the files can settle what wasn't sure.
    if (await this.probe()) await this.match();
    await this.label();
    this.state.summary = this.state.stopping ? 'Stopped' : summary || 'Everything is up to date';
  }

  private async match(): Promise<void> {
    const { db, library, sources, images } = this.ctx;
    interface Row {
      id: number;
      names: string;
      name_year: number | null;
      series: number;
      kind: Kind;
      kind_fixed: number;
      hints: string;
      title: string;
    }
    // The newest first: those are what the user is waiting for.
    const waiting = db
      .prepare(
        `SELECT t.* FROM titles t JOIN files f ON f.title_id = t.id
         WHERE t.state = 'pending' AND t.hidden = 0 GROUP BY t.id
         ORDER BY (t.kind = 'movie' AND t.source IS NOT NULL) DESC, max(f.added) DESC`,
      )
      .all() as Row[];
    this.step('match', waiting.length);
    const seasonsOf = db.prepare(
      'SELECT DISTINCT name_season FROM files WHERE title_id = ? AND name_season > 0',
    );
    const lastOf = db.prepare(
      'SELECT max(name_episode) FROM files WHERE title_id = ? AND coalesce(name_season, 1) = 1',
    );
    const lastsOf = db
      .prepare(
        `SELECT name_season, max(name_episode) FROM files
         WHERE title_id = ? AND name_season > 0 AND name_episode > 0 GROUP BY 1`,
      )
      .raw();
    const spokenIn = db.prepare(
      `SELECT json_extract(audio, '$[0]') FROM files WHERE title_id = ? AND audio IS NOT NULL
       GROUP BY 1 ORDER BY count(*) DESC LIMIT 1`,
    );
    const relOf = db.prepare('SELECT rel FROM files WHERE title_id = ?').pluck();
    // The one in the middle: a first or last episode is often longer.
    const minutesOf = db
      .prepare(
        'SELECT duration / 60 FROM files WHERE title_id = ? AND duration > 0 AND name_episode > 0 AND episode_end IS NULL ORDER BY 1',
      )
      .pluck();
    const spokenOf = (id: number): string | null => {
      const heard = spokenIn.pluck().get(id) as string | null | undefined;
      return heard && heard !== 'und'
        ? heard
        : spokenByName((relOf.get(id) as string | undefined) ?? '');
    };
    let failures = 0;
    const stop = () => this.stopped() || failures >= 5;
    await each(waiting, 5, stop, async (t) => {
      this.state.current = t.title;
      const minutes = minutesOf.all(t.id) as number[];
      const wanted: Wanted = {
        names: JSON.parse(t.names) as string[],
        year: t.name_year,
        series: t.series === 1,
        kind: t.kind,
        kindFixed: t.kind_fixed === 1,
        hints: JSON.parse(t.hints) as Hints,
        seasons: seasonsOf.pluck().all(t.id) as number[],
        lastEpisode: lastOf.pluck().get(t.id) as number | null,
        lasts: lastsOf.all(t.id) as [number, number][],
        spoken: spokenOf(t.id),
        drama: (relOf.all(t.id) as string[]).some(isDrama),
        minutes: minutes[Math.floor(minutes.length / 2)] ?? null,
      };
      try {
        const found = await findMatch(sources, wanted);
        failures = 0;
        // The user may have chosen something meanwhile.
        const state = db.prepare('SELECT state FROM titles WHERE id = ?').pluck().get(t.id);
        if (state !== 'pending') return;
        if (found) library.apply(t.id, found.details, found.unsure ? 'unsure' : 'matched');
        else library.applyNone(t.id);
      } catch (err) {
        if (!(err instanceof SourceError)) throw err;
        // It stays waiting. A wrong key fails for everything, so there is no use in going on.
        failures += err.key ? 5 : 1;
        if (!this.state.problems.includes(err.message)) this.state.problems.push(err.message);
      }
      this.state.done++;
    });
    if (this.stopped()) return;

    const plainOnes = db
      .prepare(
        `SELECT id, coalesce(poster, backdrop) image FROM titles t WHERE color IS NULL
         AND coalesce(poster, backdrop) IS NOT NULL AND EXISTS (SELECT 1 FROM files WHERE title_id = t.id)`,
      )
      .all() as { id: number; image: number }[];
    const setColor = db.prepare('UPDATE titles SET color = ? WHERE id = ?');
    await each(plainOnes, 6, this.stopped, async ({ id, image }) => {
      const color = await images.color(image).catch(() => null);
      if (color) setColor.run(color, id);
    });
    library.changed();
  }

  /**
   * What sort of film each one is, and its other names. Asked for all of them together: one by one
   * Wikidata soon wants a rest. Without an answer they are asked for again with the next update.
   */
  private async label(): Promise<void> {
    const { db, library, sources } = this.ctx;
    const films = db
      .prepare(
        `SELECT id, source_id imdb FROM titles t WHERE labelled = 0 AND series = 0
         AND source = 'cinemeta' AND EXISTS (SELECT 1 FROM files WHERE title_id = t.id)`,
      )
      .all() as { id: number; imdb: string }[];
    const save = db.prepare(
      `UPDATE titles SET labelled = 1, adult = max(adult, @adult),
         original = coalesce(original, nullif(@original, title)),
         alts = CASE WHEN alts = '[]' THEN @names ELSE alts END
       WHERE id = @id AND source_id = @imdb`,
    );
    while (films.length && !this.stopped()) {
      const some = films.splice(0, 200);
      const known = await sources.wikidata.labelsOf(some.map((f) => f.imdb)).catch((err) => {
        if (err instanceof SourceError) return null;
        throw err;
      });
      if (!known) return;
      db.transaction(() => {
        for (const f of some) {
          const k = known.get(f.imdb);
          save.run({
            ...f,
            adult: k?.adult ? 1 : 0,
            original: k?.original ?? null,
            names: JSON.stringify(k?.names.slice(0, 40) ?? []),
          });
        }
      })();
      library.changed();
    }
  }

  /** Whether there is something to look up again. */
  private async probe(): Promise<boolean> {
    const { db, src, library } = this.ctx;
    const files = db
      .prepare('SELECT id, path FROM files WHERE probed = 0 ORDER BY added DESC')
      .all() as { id: number; path: string }[];
    this.step('probe', files.length);
    const save = db.prepare(
      `UPDATE files SET probed = 1, duration = @durationS, width = @width, height = @height, vcodec = @vcodec,
         acodec = @acodec, channels = @channels, hdr = @hdr, audio = @audio, subs = @subs WHERE id = @id`,
    );
    const soundOnly = db.prepare(
      'INSERT OR REPLACE INTO sound_only SELECT path, size, mtime FROM files WHERE id = ?',
    );
    const remove = db.prepare('DELETE FROM files WHERE id = ?');
    const failed = db.prepare('UPDATE files SET probed = 2 WHERE id = ?');
    let missing = false;
    await each(
      files,
      4,
      () => this.stopped() || missing,
      async (f) => {
        this.state.current = f.path;
        try {
          const p = await factsOf(await this.ctx.packed.input(src.locate(f.path)));
          if (!p.vcodec && p.acodec) {
            db.transaction(() => {
              soundOnly.run(f.id);
              remove.run(f.id);
            })();
            this.state.done++;
            return;
          }
          const { raw: _raw, ...info } = { raw: null, ...p };
          save.run({
            ...info,
            bitrate: undefined,
            fps: undefined,
            audio: JSON.stringify(p.audio),
            subs: JSON.stringify(p.subs),
            id: f.id,
          });
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            missing = true;
            this.state.problems.push(
              'FFmpeg wasn’t found, so lengths and picture sizes are missing.',
            );
          } else failed.run(f.id);
        }
        this.state.done++;
        if (this.state.done % 100 === 0) library.changed();
      },
    );
    if (this.stopped()) return false;
    const unsure = db.prepare(
      `UPDATE titles SET state = 'pending' WHERE state = 'unsure'
       AND id = (SELECT title_id FROM files WHERE id = ? AND probed = 1)`,
    );
    return files.reduce((n, f) => n + unsure.run(f.id).changes, 0) > 0;
  }

  /** Looks up again what wasn't found, or everything that didn't come from TMDB. */
  retry(all: boolean): void {
    this.ctx.db
      .prepare(
        all
          ? "UPDATE titles SET state = 'pending' WHERE state <> 'fixed' AND coalesce(source, '') <> 'tmdb'"
          : "UPDATE titles SET state = 'pending' WHERE state = 'none'",
      )
      .run();
    this.start(false);
  }
}
