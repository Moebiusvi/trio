/** What the app shows. The shapes here are the API contract: web/src/api/types.ts re-exports them. */
import path from 'node:path';
import type { AdultMode, Kind } from '../fs/config.js';
import { adultWords, pinkFilm } from '../meta/adult.js';
import type { Details, Person } from '../meta/types.js';
import { labelOf } from '../scan/group.js';
import { placeEpisodes } from '../scan/scanner.js';
import { type DB, firstFile, imageId } from './db.js';

export type MatchState = 'pending' | 'matched' | 'unsure' | 'none' | 'fixed';

export interface Card {
  id: number;
  kind: Kind;
  series: boolean;
  state: MatchState;
  title: string;
  original: string | null;
  /** Other names, for searching. */
  alts: string[];
  year: number | null;
  endYear: number | null;
  rating: number | null;
  /** Minutes; of one episode for a series. */
  runtime: number | null;
  genres: string[];
  countries: string[];
  network: string | null;
  /** Names of cast and makers, for searching. */
  people: string[];
  poster: number | null;
  backdrop: number | null;
  color: string | null;
  /** When its newest file came in. */
  added: number;
  /** Widest video, in pixels. */
  width: number;
  hdr: string | null;
  /** Of a film: 1. */
  episodes: number;
  watched: number;
  /** 0 to 1 of what was started and not finished. */
  progress: number | null;
  watchlist: boolean;
  /** Not for every moment: only shown when asked for. */
  veiled: boolean;
}

export interface FileInfo {
  id: number;
  season: number | null;
  episode: number | null;
  episodeEnd: number | null;
  label: string | null;
  name: string;
  /** Null for other devices. */
  folder: string | null;
  size: number;
  added: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  vcodec: string | null;
  acodec: string | null;
  channels: number | null;
  hdr: string | null;
  audio: string[];
  subs: string[];
  position: number;
  watched: boolean;
  /** When it was last watched. */
  at: number | null;
}

export interface EpisodeInfo {
  season: number;
  episode: number | null;
  name: string | null;
  overview: string | null;
  air: string | null;
  runtime: number | null;
  still: number | null;
  /** The best copy first. */
  files: FileInfo[];
}

export interface SeasonInfo {
  season: number;
  episodes: EpisodeInfo[];
  /** Episodes that were shown on TV but aren't in the library. */
  missing: number[];
}

export interface PersonInfo {
  name: string;
  role: string | null;
  img: number | null;
  crew: boolean;
}

export interface TitleDetail extends Omit<Card, 'people' | 'veiled'> {
  /** An 18+ title, by its sources or by what the user said. */
  adult: boolean;
  overview: string | null;
  tagline: string | null;
  status: string | null;
  source: string | null;
  url: string | null;
  names: string[];
  cast: PersonInfo[];
  /** Films: the copies of it. */
  files: FileInfo[];
  seasons: SeasonInfo[];
  /** What Play does. */
  next: { file: number; label: string; position: number; duration: number | null } | null;
}

export interface UpNext {
  title: Card;
  file: number;
  /** "S2 E5", or null for a film. */
  label: string | null;
  name: string | null;
  still: number | null;
  position: number;
  duration: number | null;
}

export interface Home {
  /** Started and not finished. */
  resume: UpNext[];
  /** The episode after the last one watched. */
  next: UpNext[];
}

interface TitleRow {
  id: number;
  kind: Kind;
  series: number;
  state: MatchState;
  names: string;
  title: string;
  original: string | null;
  alts: string;
  year: number | null;
  end_year: number | null;
  status: string | null;
  overview: string | null;
  tagline: string | null;
  rating: number | null;
  runtime: number | null;
  genres: string;
  countries: string;
  network: string | null;
  people: string;
  poster: number | null;
  backdrop: number | null;
  color: string | null;
  watchlist: number | null;
  adult: number;
  adult_own: number | null;
  source: string | null;
  url: string | null;
}

interface FileRow {
  id: number;
  path: string;
  rel: string;
  title_id: number;
  season: number | null;
  episode: number | null;
  episode_end: number | null;
  label: string | null;
  size: number;
  added: number;
  duration: number | null;
  width: number | null;
  height: number | null;
  vcodec: string | null;
  acodec: string | null;
  channels: number | null;
  hdr: string | null;
  audio: string | null;
  subs: string | null;
  position: number | null;
  known: number | null;
  watched: number | null;
  at: number | null;
}

const FILES = `SELECT f.*, p.position, p.duration known, p.watched, p.at
  FROM files f LEFT JOIN progress p ON p.rel = f.rel`;

const list = <T>(json: string | null): T[] => (json ? (JSON.parse(json) as T[]) : []);
const lengthOf = (f: FileRow) => f.duration ?? f.known;

/** Watched far enough to count as started. */
const started = (f: FileRow) => !f.watched && (f.position ?? 0) > 30;

/** In the order of watching: specials last, best copy of an episode first. */
const inOrder = (a: FileRow, b: FileRow) =>
  (a.season || 999) - (b.season || 999) ||
  (a.episode ?? 9999) - (b.episode ?? 9999) ||
  (a.label ?? '').localeCompare(b.label ?? '', 'en', { numeric: true }) ||
  // Without a number, by name: they are no copies of each other.
  (a.episode === null && b.episode === null
    ? a.rel.localeCompare(b.rel, 'en', { numeric: true })
    : 0) ||
  (b.width ?? 0) - (a.width ?? 0) ||
  b.size - a.size;

/** One entry per episode, though there may be more copies of it. */
const episodeKey = (f: FileRow) =>
  f.episode === null ? `file:${f.id}` : `${f.season}:${f.episode}`;

export const episodeLabel = (f: {
  season: number | null;
  episode: number | null;
  episode_end?: number | null;
}): string | null =>
  f.episode === null
    ? null
    : f.season === 0
      ? `Special ${f.episode}`
      : `S${f.season ?? 1} E${f.episode}${f.episode_end ? `–${f.episode_end}` : ''}`;

/** Series are only that when the user says so: a grown-up drama is still just a drama. */
const isAdult = (t: TitleRow): boolean =>
  t.adult_own !== null
    ? t.adult_own === 1
    : !t.series &&
      t.kind !== 'anime' &&
      (t.adult === 1 ||
        adultWords([t.title, ...list<string>(t.names), ...list<string>(t.alts)], t.overview) ||
        pinkFilm({
          ...{ year: t.year, runtime: t.runtime },
          countries: list<string>(t.countries),
          genres: list<string>(t.genres),
          directors: list<Person>(t.people).flatMap((p) => (p.role === 'Director' ? [p.name] : [])),
        }));

function toCard(t: TitleRow, files: FileRow[], veiled = false): Card {
  const regular = files.filter((f) => f.season !== 0);
  const counted = regular.length ? regular : files;
  const all = new Set(counted.map(episodeKey));
  const seen = new Set(counted.filter((f) => f.watched).map(episodeKey));
  const open = files.filter(started).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  const length = open && lengthOf(open);
  const widest = files.reduce((w, f) => ((f.width ?? 0) > (w?.width ?? 0) ? f : w), files[0]);
  return {
    id: t.id,
    kind: t.kind,
    series: t.series === 1,
    state: t.state,
    title: t.title,
    original: t.original,
    alts: list(t.alts),
    year: t.year,
    endYear: t.end_year,
    rating: t.rating,
    runtime: t.runtime ?? (files[0]?.duration ? Math.round((files[0].duration ?? 0) / 60) : null),
    genres: list(t.genres),
    countries: list(t.countries),
    network: t.network,
    people: list<Person>(t.people).map((p) => p.name),
    poster: t.poster,
    backdrop: t.backdrop,
    color: t.color,
    added: Math.max(...files.map((f) => f.added)),
    width: widest?.width ?? 0,
    hdr: files.find((f) => f.hdr)?.hdr ?? null,
    episodes: t.series ? all.size : 1,
    watched: t.series ? seen.size : files.some((f) => f.watched) ? 1 : 0,
    progress: open && length ? Math.min(1, (open.position ?? 0) / length) : null,
    watchlist: t.watchlist !== null,
    veiled,
  };
}

/** The file Play should start, given all files of a title. */
function upNext(files: FileRow[], series: boolean): FileRow | undefined {
  const sorted = [...files].sort(inOrder);
  const last = [...files].filter((f) => f.at).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
  if (last && started(last)) return last;
  if (!series) return sorted[0];
  const seen = new Set(files.filter((f) => f.watched).map(episodeKey));
  const from = last ? sorted.findIndex((f) => f.id === last.id) + 1 : 0;
  const unseen = (f: FileRow) => !seen.has(episodeKey(f)) && f.season !== 0;
  return sorted.slice(from).find(unseen) ?? sorted.find(unseen) ?? sorted[0];
}

const toFile = (f: FileRow, remote: boolean): FileInfo => ({
  id: f.id,
  season: f.season,
  episode: f.episode,
  episodeEnd: f.episode_end,
  label: f.label,
  name: path.posix.basename(f.rel),
  folder: remote ? null : path.dirname(f.path),
  size: f.size,
  added: f.added,
  duration: lengthOf(f),
  width: f.width,
  height: f.height,
  vcodec: f.vcodec,
  acodec: f.acodec,
  channels: f.channels,
  hdr: f.hdr,
  audio: list(f.audio),
  subs: list(f.subs),
  position: f.position ?? 0,
  watched: f.watched === 1,
  at: f.at,
});

export class Library {
  /** Changes whenever something the app shows did. */
  revision = Date.now();

  constructor(
    readonly db: DB,
    private readonly adult: () => AdultMode = () => 'shown',
  ) {}

  changed(): void {
    this.revision++;
  }

  private byTitle(): Map<number, FileRow[]> {
    const out = new Map<number, FileRow[]>();
    for (const f of this.db.prepare(FILES).all() as FileRow[]) {
      const files = out.get(f.title_id);
      if (files) files.push(f);
      else out.set(f.title_id, [f]);
    }
    return out;
  }

  private rows(): { t: TitleRow; files: FileRow[] }[] {
    const files = this.byTitle();
    return (this.db.prepare('SELECT * FROM titles WHERE hidden = 0').all() as TitleRow[]).flatMap(
      (t) => {
        const own = files.get(t.id);
        return own ? [{ t, files: own }] : [];
      },
    );
  }

  cards(): Card[] {
    const mode = this.adult();
    return this.rows().flatMap(({ t, files }) => {
      const veiled = mode !== 'shown' && isAdult(t);
      return veiled && mode === 'hidden' ? [] : [toCard(t, files, veiled)];
    });
  }

  private checked = { revision: 0, mode: '', n: 0 };
  /** How many weren't found, or not for sure. Asked for every second, so it is remembered. */
  toCheck(): number {
    const { revision } = this;
    const mode = this.adult();
    if (this.checked.revision !== revision || this.checked.mode !== mode) {
      const n = this.rows().filter(
        ({ t }) =>
          (t.state === 'unsure' || t.state === 'none') && (mode === 'shown' || !isAdult(t)),
      ).length;
      this.checked = { revision, mode, n };
    }
    return this.checked.n;
  }

  hidden(): { id: number; title: string }[] {
    return this.db
      .prepare(
        `SELECT id, title FROM titles t WHERE hidden = 1
         AND EXISTS (SELECT 1 FROM files WHERE title_id = t.id) ORDER BY title`,
      )
      .all() as { id: number; title: string }[];
  }

  home(): Home {
    const episode = this.db.prepare(
      'SELECT name, still FROM episodes WHERE title_id = ? AND season = ? AND episode = ?',
    );
    const all = this.adult() === 'shown';
    const items = this.rows().flatMap(({ t, files }) => {
      // The first page is seen by everyone who walks past.
      if (!all && isAdult(t)) return [];
      const at = Math.max(0, ...files.map((f) => f.at ?? 0));
      const file = at ? upNext(files, t.series === 1) : undefined;
      if (!file) return [];
      const open = started(file);
      const card = toCard(t, files);
      // Everything seen: nothing to go on with.
      if (!open && (!t.series || card.watched >= card.episodes || !card.watched)) return [];
      const e = episode.get(t.id, file.season, file.episode) as
        | { name: string | null; still: number | null }
        | undefined;
      const item: UpNext = {
        title: card,
        file: file.id,
        label: episodeLabel(file),
        name: e?.name ?? null,
        still: t.series ? (e?.still ?? this.frame(file.id)) : (t.backdrop ?? this.frame(file.id)),
        position: open ? (file.position ?? 0) : 0,
        duration: lengthOf(file),
      };
      return [{ at, open, item }];
    });
    items.sort((a, b) => b.at - a.at);
    return {
      resume: items.filter((i) => i.open).map((i) => i.item),
      next: items.filter((i) => !i.open).map((i) => i.item),
    };
  }

  /** The number of a picture out of the video itself. */
  frame(file: number): number | null {
    return imageId(this.db, `frame:${file}`);
  }

  detail(id: number, remote = false): TitleDetail | null {
    const t = this.db.prepare('SELECT * FROM titles WHERE id = ?').get(id) as TitleRow | undefined;
    const files = this.db.prepare(`${FILES} WHERE f.title_id = ?`).all(id) as FileRow[];
    if (!t || !files.length) return null;
    files.sort(inOrder);
    const { people: _names, veiled: _veiled, ...card } = toCard(t, files);
    const next = upNext(files, card.series);
    return {
      ...card,
      adult: isAdult(t),
      overview: t.overview,
      tagline: t.tagline,
      status: t.status,
      source: t.source,
      url: t.url,
      names: list(t.names),
      cast: list<Person>(t.people).map((p) => ({
        name: p.name,
        role: p.role,
        img: imageId(this.db, p.img),
        crew: p.crew === true,
      })),
      files: card.series ? [] : files.map((f) => toFile(f, remote)),
      seasons: card.series ? this.seasons(id, files, remote) : [],
      next: next
        ? {
            file: next.id,
            label: episodeLabel(next) ?? '',
            position: started(next) ? (next.position ?? 0) : 0,
            duration: lengthOf(next),
          }
        : null,
    };
  }

  private seasons(id: number, files: FileRow[], remote: boolean): SeasonInfo[] {
    interface MetaRow {
      season: number;
      episode: number;
      name: string | null;
      overview: string | null;
      air: string | null;
      runtime: number | null;
      still: number | null;
    }
    const meta = this.db.prepare('SELECT * FROM episodes WHERE title_id = ?').all(id) as MetaRow[];
    const known = new Map(meta.map((m) => [`${m.season}:${m.episode}`, m]));
    const seasons = new Map<number, Map<string, EpisodeInfo>>();
    for (const f of files) {
      const season = f.season ?? 1;
      const episodes = seasons.get(season) ?? new Map<string, EpisodeInfo>();
      seasons.set(season, episodes);
      const key = episodeKey(f);
      const same = episodes.get(key);
      if (same) {
        same.files.push(toFile(f, remote));
        continue;
      }
      const m = known.get(key);
      episodes.set(key, {
        season,
        episode: f.episode,
        name: m?.name ?? f.label,
        overview: m?.overview ?? null,
        air: m?.air ?? null,
        runtime: m?.runtime ?? null,
        still: m?.still ?? this.frame(f.id),
        files: [toFile(f, remote)],
      });
    }
    const today = new Date().toISOString().slice(0, 10);
    return [...seasons]
      .sort(([a], [b]) => (a || 999) - (b || 999))
      .map(([season, episodes]) => {
        const own = new Set<number>();
        for (const f of files) {
          if ((f.season ?? 1) !== season || f.episode === null) continue;
          for (let e = f.episode; e <= (f.episode_end ?? f.episode); e++) own.add(e);
        }
        return {
          season,
          episodes: [...episodes.values()],
          missing: season
            ? meta
                .filter(
                  (m) => m.season === season && m.air && m.air <= today && !own.has(m.episode),
                )
                .map((m) => m.episode)
            : [],
        };
      });
  }

  file(id: number): { id: number; path: string; rel: string; title: number } | null {
    const f = this.db
      .prepare('SELECT id, path, rel, title_id title FROM files WHERE id = ?')
      .get(id) as { id: number; path: string; rel: string; title: number } | undefined;
    return f ?? null;
  }

  /** By its path, as a player says it. */
  fileAt(path: string): { id: number; title: number } | null {
    const f = this.db
      .prepare('SELECT id, title_id title FROM files WHERE path = ? COLLATE NOCASE')
      .get(path) as { id: number; title: number } | undefined;
    return f ?? null;
  }

  // ── What the user did ────────────────────────────────────────────────────────────────────

  /** Where they are in a video. Near the end it counts as watched. */
  setProgress(file: number, position: number, duration: number | null): void {
    const f = this.file(file);
    if (!f) return;
    const known = this.db.prepare('SELECT duration FROM files WHERE id = ?').pluck().get(file) as
      | number
      | null;
    const length = duration || known;
    // Credits take a few minutes of a film, and one or two of an episode.
    const left = length ? length - position : Number.POSITIVE_INFINITY;
    const done = !!length && (position / length >= 0.95 || (left < 300 && position / length > 0.9));
    this.db
      .prepare(
        `INSERT INTO progress (rel, position, duration, watched, at) VALUES (@rel, @position, @length, @done, @now)
         ON CONFLICT (rel) DO UPDATE SET position = @position, duration = coalesce(@length, duration),
           watched = CASE WHEN @done = 1 THEN 1 WHEN @position > 120 THEN 0 ELSE watched END, at = @now`,
      )
      .run({
        rel: f.rel,
        position: done ? 0 : position,
        length: length ?? null,
        done: done ? 1 : 0,
        now: Date.now(),
      });
    this.changed();
  }

  setWatched(files: number[], watched: boolean): void {
    const set = this.db.prepare(
      `INSERT INTO progress (rel, position, watched, at) VALUES (@rel, 0, @watched, @at)
       ON CONFLICT (rel) DO UPDATE SET position = 0, watched = @watched, at = @at`,
    );
    const forget = this.db.prepare('DELETE FROM progress WHERE rel = ?');
    this.db.transaction(() => {
      files.forEach((id, i) => {
        const f = this.file(id);
        if (!f) return;
        // One after the other, so the last of a whole season is the latest.
        if (watched) set.run({ rel: f.rel, watched: 1, at: Date.now() - files.length + i });
        else forget.run(f.rel);
      });
    })();
    this.changed();
  }

  setWatchlist(id: number, on: boolean): void {
    this.db.prepare('UPDATE titles SET watchlist = ? WHERE id = ?').run(on ? Date.now() : null, id);
    this.changed();
  }

  setHidden(id: number, hidden: boolean): void {
    this.db.prepare('UPDATE titles SET hidden = ? WHERE id = ?').run(hidden ? 1 : 0, id);
    this.changed();
  }

  setAdult(id: number, adult: boolean): void {
    this.db.prepare('UPDATE titles SET adult_own = ? WHERE id = ?').run(adult ? 1 : 0, id);
    this.changed();
  }

  setKind(id: number, kind: Kind): void {
    this.db.prepare('UPDATE titles SET kind = ?, kind_fixed = 1 WHERE id = ?').run(kind, id);
    this.changed();
  }

  /** It is no title of its own, but a special of a show that is there. False when it can't be. */
  makeSpecial(id: number, show: number): boolean {
    const { db } = this;
    const series = db
      .prepare('SELECT 1 FROM titles t WHERE id = ? AND series = 1 AND hidden = 0')
      .get(show);
    const t = db.prepare('SELECT names FROM titles WHERE id = ?').get(id) as
      | { names: string }
      | undefined;
    if (!series || !t || id === show) return false;
    db.transaction(() => {
      const files = db.prepare('SELECT id, rel FROM files WHERE title_id = ?').all(id) as {
        id: number;
        rel: string;
      }[];
      const move = db.prepare(
        `UPDATE files SET title_id = ?, name_season = 0, name_episode = NULL, season = 0,
           episode = NULL, episode_end = NULL, label = ? WHERE id = ?`,
      );
      const name = files.length === 1 ? list<string>(t.names)[0] : undefined;
      for (const f of files) move.run(show, name ?? labelOf(f), f.id);
      db.prepare('UPDATE aliases SET title_id = ?, special = 1 WHERE title_id = ?').run(show, id);
    })();
    this.changed();
    return true;
  }

  /** Nothing knows it: the user says what it is called. */
  rename(id: number, title: string, year: number | null): void {
    this.db
      .prepare(
        "UPDATE titles SET title = ?, year = ?, state = 'fixed' WHERE id = ? AND source IS NULL",
      )
      .run(title, year, id);
    this.changed();
  }

  // ── What the sources say ─────────────────────────────────────────────────────────────────

  /**
   * Saves what was found. When another title turns out to be the same one ("Andor S01" and a folder
   * called something else), they become one. Returns the id it goes by from now on.
   */
  apply(id: number, d: Details, state: 'matched' | 'unsure' | 'fixed'): number {
    const { db } = this;
    const run = db.transaction(() => {
      const twin = db
        .prepare(
          'SELECT id FROM titles WHERE source = ? AND source_id = ? AND series = ? AND id <> ? AND hidden = 0',
        )
        .pluck()
        .get(d.source, d.id, d.series ? 1 : 0, id) as number | undefined;
      const into = twin ?? id;
      if (twin !== undefined) {
        db.prepare('UPDATE files SET title_id = ? WHERE title_id = ?').run(twin, id);
        db.prepare('UPDATE aliases SET title_id = ? WHERE title_id = ?').run(twin, id);
      }
      const own = firstFile(db, into, d.series);
      db.prepare(
        `UPDATE titles SET state = @state, source = @source, source_id = @sourceId, url = @url,
           series = @series, title = @title, original = @original, alts = @alts, year = @year, end_year = @endYear,
           status = @status, overview = @overview, tagline = @tagline, rating = @rating, runtime = @runtime,
           genres = @genres, countries = @countries, network = @network, people = @people,
           poster = @poster, backdrop = @backdrop, color = NULL, adult = @adult, labelled = 0,
           kind = CASE WHEN kind_fixed = 1 THEN kind ELSE @kind END
         WHERE id = @into`,
      ).run({
        into,
        state,
        adult: d.adult ? 1 : 0,
        source: d.source,
        sourceId: d.id,
        url: d.url,
        series: d.series ? 1 : 0,
        title: d.title,
        original: d.original && d.original !== d.title ? d.original : null,
        alts: JSON.stringify([...new Set(d.alts)].slice(0, 40)),
        year: d.year,
        endYear: d.endYear,
        status: d.status,
        overview: d.overview,
        tagline: d.tagline,
        rating: d.rating,
        runtime: d.runtime,
        genres: JSON.stringify([...new Set(d.genres)]),
        countries: JSON.stringify(d.countries),
        network: d.network,
        people: JSON.stringify(d.people),
        poster: imageId(db, d.poster),
        backdrop: imageId(db, d.backdrop) ?? (own ? this.frame(own) : null),
        kind: d.anime ? 'anime' : d.series ? 'tv' : 'movie',
      });
      db.prepare('DELETE FROM episodes WHERE title_id = ?').run(into);
      const add = db.prepare(
        `INSERT OR REPLACE INTO episodes (title_id, season, episode, name, overview, air, runtime, still)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const e of d.episodes) {
        const still = imageId(db, e.still);
        add.run(into, e.season, e.episode, e.name, e.overview, e.air, e.runtime, still);
      }
      return into;
    });
    const into = run();
    placeEpisodes(db, into);
    this.changed();
    return into;
  }

  /** Nothing was found: it is shown by the name of its files. */
  applyNone(id: number): void {
    const series = this.db.prepare('SELECT series FROM titles WHERE id = ?').pluck().get(id) === 1;
    const own = firstFile(this.db, id, series);
    this.db
      .prepare("UPDATE titles SET state = 'none', backdrop = coalesce(backdrop, ?) WHERE id = ?")
      .run(own ? this.frame(own) : null, id);
    this.changed();
  }
}
