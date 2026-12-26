/** Walks the library folders (read-only) and saves what is in them. */
import path from 'node:path';
import type { DB } from '../db/db.js';
import { type AppConfig, folderOf } from '../fs/config.js';
import type { LibraryReader } from '../fs/library-reader.js';
import { holds } from '../fs/places.js';
import { isFirstVolume, packedVideo } from '../fs/rar.js';
import { groupFiles, isExtra, labelOf, type VideoFile } from './group.js';
import { looksLikeAdultId, looksLikeGame, normTitle, parseName } from './parse-name.js';

const MIN_BYTES = 20 * 1024 * 1024;

export interface ScanOptions {
  minBytes?: number;
  shouldStop?: () => boolean;
  onProgress?: (videos: number, folder: string) => void;
}

export interface ScanReport {
  videos: number;
  newTitles: number;
  newFiles: number;
  gone: number;
  errors: string[];
  /** A whole library folder couldn't be read, like when its drive is off. */
  away: boolean;
  stopped: boolean;
}

const lang = (words: string) => new RegExp(`(?:^|[._\\s[(-])(?:${words})(?:$|[._\\s\\])-])`, 'i');
const LANGS: [RegExp, string][] = [
  [lang('en|eng|english|enus'), 'en'],
  [lang('ja|jp|jpn|japanese'), 'ja'],
  [lang('chs|cht|zh|chi|chinese|sc|tc'), 'zh'],
  [lang('ko|kor|korean'), 'ko'],
];

interface Subtitle {
  path: string;
  dir: string;
  name: string;
}

interface Walked {
  videos: VideoFile[];
  subs: Subtitle[];
  errors: string[];
  /** Folders that couldn't be read: what was in them is kept. */
  unread: string[];
}

async function walk(cfg: AppConfig, src: LibraryReader, o: ScanOptions): Promise<Walked> {
  const out: Walked = { videos: [], subs: [], errors: [], unread: [] };
  const min = o.minBytes ?? MIN_BYTES;
  const video = new Set(cfg.videoExtensions);
  const sub = new Set(cfg.subtitleExtensions);
  const todo = src.roots.map((root) => ({ root, dir: root }));

  /** Known by the name of the video inside, so nothing is forgotten when it gets unpacked. */
  const readPacked = async (root: string, dir: string, files: string[]): Promise<void> => {
    const loose = new Set(files.map((f) => f.toLowerCase()));
    const archives = files.filter(isFirstVolume);
    for (const name of archives) {
      const file = path.join(dir, name);
      const inside = await packedVideo(src, file, cfg.videoExtensions).catch(() => null);
      if (!inside || inside.size < min || loose.has(inside.name.toLowerCase())) continue;
      if (looksLikeAdultId(inside.name)) continue;
      const rel = src.listedAs(root, path.join(dir, inside.name));
      if (isExtra(rel)) continue;
      const st = await src.statListed(file);
      const added = Math.round(st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs);
      // "grp-abc101.mkv" says nothing, but the folder of such a release has its whole name.
      const folder = path.basename(dir);
      const p = dir === root || archives.length > 1 ? null : parseName(folder, false);
      const says = p?.title && (p.year !== null || p.episode !== null);
      out.videos.push({
        ...{ path: file, rel, size: inside.size, mtime: Math.round(st.mtimeMs), added },
        ...(says ? { called: `${folder}${path.extname(inside.name)}` } : {}),
      });
    }
  };

  const read = async ({ root, dir }: { root: string; dir: string }): Promise<void> => {
    const drop = (name: string) => looksLikeAdultId(name) || looksLikeGame(name);
    try {
      const { dirs, files } = await src.list(root, dir);
      // A disc copied as folders holds pieces, not films.
      if (dirs.some((d) => /^(?:BDMV|VIDEO_TS)$/i.test(d))) return;
      for (const d of dirs) if (!drop(d)) todo.push({ root, dir: path.join(dir, d) });
      for (const name of files) {
        const ext = path.extname(name).toLowerCase();
        const file = path.join(dir, name);
        if (sub.has(ext)) out.subs.push({ path: file, dir, name });
        if (!video.has(ext) || drop(name)) continue;
        const rel = src.listedAs(root, file);
        if (isExtra(rel)) continue;
        const st = await src.statListed(file);
        if (st.size < min) continue;
        const added = Math.round(st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs);
        out.videos.push({ path: file, rel, size: st.size, mtime: Math.round(st.mtimeMs), added });
      }
      if (cfg.packed) await readPacked(root, dir, files);
      o.onProgress?.(out.videos.length, src.listedAs(root, dir));
    } catch (err) {
      out.unread.push(dir);
      out.errors.push(`${dir}: ${(err as Error).message}`);
    }
  };

  // Several at a time: a NAS is slow to answer, not slow to work.
  await new Promise<void>((resolve) => {
    let busy = 0;
    const next = () => {
      while (busy < 12 && todo.length && !o.shouldStop?.()) {
        const item = todo.shift();
        if (!item) break;
        busy++;
        void read(item).finally(() => {
          busy--;
          next();
        });
      }
      if (!busy) resolve();
    };
    next();
  });
  out.videos.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  return out;
}

interface OldFile {
  id: number;
  title_id: number;
  size: number;
  mtime: number;
  name_season: number | null;
  name_episode: number | null;
}

export async function scan(
  db: DB,
  cfg: AppConfig,
  src: LibraryReader,
  o: ScanOptions = {},
): Promise<ScanReport> {
  const { videos: found, subs, errors, unread } = await walk(cfg, src, o);
  const soundOnly = db
    .prepare('SELECT 1 FROM sound_only WHERE path = ? AND size = ? AND mtime = ?')
    .pluck();
  const videos = found.filter((v) => !soundOnly.get(v.path, v.size, v.mtime));
  const away = src.roots.some((root) => unread.includes(root));
  const report = { videos: videos.length, newTitles: 0, newFiles: 0, gone: 0, errors, away };
  if (o.shouldStop?.()) return { ...report, stopped: true };
  const alias = db.prepare('SELECT title_id FROM aliases WHERE key = ?').pluck();
  const length = db.prepare('SELECT duration / 60 FROM files WHERE path = ?').pluck();
  for (const v of videos) {
    const known = length.get(v.path) as number | null | undefined;
    if (known) v.minutes = known;
  }
  const groups = groupFiles(
    videos,
    (f) => folderOf(cfg.folders, f.path)?.kind ?? 'auto',
    (key) => alias.get(key) as number | undefined,
  );
  const isSpecial = db.prepare('SELECT special FROM aliases WHERE key = ?').pluck();
  const addAlias = db.prepare('INSERT INTO aliases (key, title_id) VALUES (?, ?)');
  const addTitle = db.prepare(
    `INSERT INTO titles (kind, series, names, name_year, hints, title, year)
     VALUES (@kind, @series, @names, @year, @hints, @title, @year)`,
  );
  const oldFile = db.prepare(
    'SELECT id, title_id, size, mtime, name_season, name_episode FROM files WHERE path = ?',
  );
  const addFile = db.prepare(
    `INSERT INTO files (path, rel, title_id, name_season, name_episode, season, episode, episode_end, label, size, mtime, added)
     VALUES (@path, @rel, @title, @season, @episode, @season, @episode, @episodeEnd, @label, @size, @mtime, @added)`,
  );
  const place = db.prepare(
    `UPDATE files SET title_id = @title, name_season = @season, name_episode = @episode,
       season = @season, episode = @episode, episode_end = @episodeEnd, label = @label WHERE id = @id`,
  );
  const changed = db.prepare('UPDATE files SET size = ?, mtime = ?, probed = 0 WHERE id = ?');
  const namesOf = db
    .prepare(
      // Nothing was found, and the user left it at the name of its file: no choice to keep, once
      // that name is read better.
      `SELECT names FROM titles WHERE id = ? AND (state IN ('pending', 'unsure', 'none')
         OR (state = 'fixed' AND source IS NULL AND title = json_extract(names, '$[0]')))`,
    )
    .pluck();
  const setNames = db.prepare("UPDATE titles SET names = ?, state = 'pending' WHERE id = ?");
  const chosen = db
    .prepare(
      `SELECT t.id FROM files f JOIN titles t ON t.id = f.title_id
       WHERE f.path = ? AND t.state = 'fixed' AND t.series = ?`,
    )
    .pluck();
  /** The title that the user chose for these, or for some of them, when their names were read differently. */
  const chosenFor = (files: VideoFile[], series: boolean): number | undefined => {
    const ids = new Set(
      files.flatMap((f) => (chosen.get(f.path, series ? 1 : 0) as number | undefined) ?? []),
    );
    return ids.size === 1 ? [...ids][0] : undefined;
  };
  const touched = new Set<number>();

  db.transaction(() => {
    const seen = new Set<string>();
    for (const g of groups) {
      let title = alias.get(g.key) as number | undefined;
      if (title === undefined) {
        title = chosenFor(g.files, g.series);
        if (title !== undefined) addAlias.run(g.key, title);
      }
      if (title === undefined) {
        const added = addTitle.run({
          kind: g.kind,
          series: g.series ? 1 : 0,
          names: JSON.stringify(g.names),
          year: g.year,
          hints: JSON.stringify(g.hints),
          title: g.names[0],
        });
        title = Number(added.lastInsertRowid);
        addAlias.run(g.key, title);
        report.newTitles++;
      } else {
        // Another name to find it by, for what wasn't found or not for sure.
        const names = JSON.parse((namesOf.get(title) as string | undefined) ?? '[]') as string[];
        const more = g.names.filter((n) => !names.some((m) => normTitle(m) === normTitle(n)));
        if (names.length && names.length < 6 && more.length) {
          setNames.run(JSON.stringify([...names, ...more].slice(0, 6)), title);
        }
      }
      const special = isSpecial.get(g.key) === 1;
      for (const file of g.files) {
        const label = g.files.length === 1 ? (g.names[0] ?? labelOf(file)) : labelOf(file);
        const f = special ? { ...file, season: 0, episode: null, episodeEnd: null, label } : file;
        seen.add(f.path);
        const old = oldFile.get(f.path) as OldFile | undefined;
        if (!old) {
          addFile.run({ ...f, title });
          touched.add(title);
          report.newFiles++;
          continue;
        }
        const moved =
          old.title_id !== title || old.name_season !== f.season || old.name_episode !== f.episode;
        if (moved) {
          const { season, episode, episodeEnd, label } = f;
          place.run({ id: old.id, title, season, episode, episodeEnd, label });
          touched.add(title);
        }
        if (old.size !== f.size || old.mtime !== f.mtime) changed.run(f.size, f.mtime, old.id);
      }
    }
    // Only what surely is gone: not when its folder couldn't be read, or its drive is away.
    const remove = db.prepare('DELETE FROM files WHERE id = ?');
    const all = db.prepare('SELECT id, path FROM files').all() as { id: number; path: string }[];
    for (const f of all) {
      if (seen.has(f.path)) continue;
      const listed = folderOf(cfg.folders, f.path);
      if (listed && unread.some((d) => holds(d, f.path))) continue;
      remove.run(f.id);
      report.gone++;
    }
    saveSubtitles(db, videos, subs);
  })();
  for (const id of touched) placeEpisodes(db, id);
  return { ...report, stopped: false };
}

function saveSubtitles(db: DB, videos: VideoFile[], subs: Subtitle[]): void {
  db.exec('DELETE FROM subtitles');
  const idOf = db.prepare('SELECT id FROM files WHERE path = ?').pluck();
  const add = db.prepare('INSERT OR IGNORE INTO subtitles (path, file_id, lang) VALUES (?, ?, ?)');
  const byDir = new Map<string, { path: string; stem: string }[]>();
  for (const v of videos) {
    const dir = path.dirname(v.path);
    const stem = path
      .basename(v.path)
      .replace(/\.[^.]+$/, '')
      .toLowerCase();
    byDir.set(dir, [...(byDir.get(dir) ?? []), { path: v.path, stem }]);
  }
  for (const s of subs) {
    // Next to the video, or in a folder like "Subs" beside it.
    const here = byDir.get(s.dir) ?? byDir.get(path.dirname(s.dir)) ?? [];
    const lower = s.name.toLowerCase();
    const named = here
      .filter((v) => lower.startsWith(v.stem))
      .sort((a, b) => b.stem.length - a.stem.length)[0];
    const owner = named ?? (here.length === 1 ? here[0] : undefined);
    if (!owner) continue;
    // The language comes after the video's own name: "Show.E01.mkv", "Show.E01.eng.srt".
    const rest = named ? s.name.slice(named.stem.length) : s.name;
    add.run(s.path, idOf.get(owner.path), LANGS.find(([re]) => re.test(rest))?.[1] ?? null);
  }
}

interface SeasonRow {
  season: number;
  n: number;
  first: number;
  last: number;
}

/**
 * Finds the place of each file in the episode list. Anime groups number straight on through the
 * seasons ("Shangri-La Frontier - 41" is S02E16), which only the list can tell.
 */
export function placeEpisode(
  list: SeasonRow[],
  season: number,
  episode: number,
): { season: number; episode: number } {
  const listed = list.find((l) => l.season === season);
  if (season === 0 || !list.length || !listed || episode <= listed.last) return { season, episode };
  // The list itself may number straight on as well.
  const same = list.find((l) => l.first > 1 && episode >= l.first && episode <= l.last);
  if (same) return { season: same.season, episode };
  let left = episode;
  for (const l of list) {
    if (left <= l.n) return { season: l.season, episode: left };
    left -= l.n;
  }
  return { season, episode };
}

export function placeEpisodes(db: DB, titleId: number): void {
  if (!db.prepare('SELECT series FROM titles WHERE id = ?').pluck().get(titleId)) return;
  const list = db
    .prepare(
      `SELECT season, count(*) n, min(episode) first, max(episode) last FROM episodes
       WHERE title_id = ? AND season > 0 GROUP BY season ORDER BY season`,
    )
    .all(titleId) as SeasonRow[];
  const files = db
    .prepare('SELECT id, name_season s, name_episode e FROM files WHERE title_id = ?')
    .all(titleId) as { id: number; s: number | null; e: number | null }[];
  const set = db.prepare('UPDATE files SET season = ?, episode = ? WHERE id = ?');
  db.transaction(() => {
    for (const f of files) {
      const at = f.e === null ? null : placeEpisode(list, f.s ?? 1, f.e);
      set.run(at?.season ?? f.s ?? 1, at?.episode ?? null, f.id);
    }
  })();
}
