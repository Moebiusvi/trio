import Database from 'better-sqlite3';
import type { DataFolder } from '../fs/data-folder.js';

export type DB = Database.Database;

/** Audiobooks and the like in a file for video: no part of the library, unless the file changes. */
const SOUND_ONLY = `CREATE TABLE IF NOT EXISTS sound_only (
  path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime INTEGER NOT NULL
) WITHOUT ROWID;`;

/** When the folders were last read to the end; empty while that isn't so. */
const LOOKED = 'CREATE TABLE IF NOT EXISTS looked (at INTEGER NOT NULL);';

const SCHEMA = `
CREATE TABLE titles (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('movie','tv','anime')),
  kind_fixed INTEGER NOT NULL DEFAULT 0,
  series INTEGER NOT NULL,
  -- What the file names say; used to look it up.
  names TEXT NOT NULL,
  name_year INTEGER,
  hints TEXT NOT NULL DEFAULT '{}',
  -- pending: not looked up yet; matched; unsure: probably right; none: not found; fixed: by the user
  state TEXT NOT NULL DEFAULT 'pending',
  source TEXT, source_id TEXT, url TEXT,
  title TEXT NOT NULL, original TEXT, alts TEXT NOT NULL DEFAULT '[]',
  year INTEGER, end_year INTEGER, status TEXT,
  overview TEXT, tagline TEXT, rating REAL, runtime INTEGER,
  genres TEXT NOT NULL DEFAULT '[]', countries TEXT NOT NULL DEFAULT '[]',
  network TEXT, people TEXT NOT NULL DEFAULT '[]',
  poster INTEGER, backdrop INTEGER, color TEXT,
  watchlist INTEGER, hidden INTEGER NOT NULL DEFAULT 0,
  -- adult: what the sources say. adult_own: what the user says; null when they didn't.
  adult INTEGER NOT NULL DEFAULT 0, adult_own INTEGER,
  -- Wikidata was asked what sort of film it is.
  labelled INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE aliases (
  key TEXT PRIMARY KEY, title_id INTEGER NOT NULL REFERENCES titles(id),
  -- The user said that it is a special of that show.
  special INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;
CREATE TABLE files (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE, rel TEXT NOT NULL,
  title_id INTEGER NOT NULL REFERENCES titles(id),
  -- name_*: as in the name. season and episode: its place in the episode list.
  name_season INTEGER, name_episode INTEGER,
  season INTEGER, episode INTEGER, episode_end INTEGER, label TEXT,
  size INTEGER NOT NULL, mtime INTEGER NOT NULL, added INTEGER NOT NULL,
  probed INTEGER NOT NULL DEFAULT 0,
  duration REAL, width INTEGER, height INTEGER, vcodec TEXT, acodec TEXT, channels INTEGER,
  hdr TEXT, audio TEXT, subs TEXT
);
CREATE INDEX files_title ON files(title_id);
CREATE TABLE subtitles (
  path TEXT PRIMARY KEY, file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE, lang TEXT
) WITHOUT ROWID;
CREATE INDEX subtitles_file ON subtitles(file_id);
CREATE TABLE episodes (
  title_id INTEGER NOT NULL REFERENCES titles(id),
  season INTEGER NOT NULL, episode INTEGER NOT NULL,
  name TEXT, overview TEXT, air TEXT, runtime INTEGER, still INTEGER,
  PRIMARY KEY (title_id, season, episode)
) WITHOUT ROWID;
-- By path, so it outlives a file that is away for a while.
CREATE TABLE progress (
  rel TEXT PRIMARY KEY, position REAL NOT NULL DEFAULT 0, duration REAL,
  watched INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE images (id INTEGER PRIMARY KEY, url TEXT NOT NULL UNIQUE);
CREATE TABLE ended_sessions (id TEXT PRIMARY KEY) WITHOUT ROWID;
${SOUND_ONLY}
${LOOKED}`;

export function openDb(storage: DataFolder): DB {
  const db = new Database(storage.database('library.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  const version = db.pragma('user_version', { simple: true }) as number;
  if (version > 14) {
    throw new Error('This data was made by a newer Trio. Update the app first.');
  }
  if (version === 0) {
    db.transaction(() => {
      db.exec(SCHEMA);
      db.pragma('user_version = 14');
    })();
  }
  if (version === 1 || version === 2) {
    // Which films aren't for every moment wasn't looked at before.
    db.transaction(() => {
      db.exec(`ALTER TABLE titles ADD COLUMN adult INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE titles ADD COLUMN adult_own INTEGER;
        UPDATE titles SET state = 'pending' WHERE state = 'matched' AND kind = 'movie'
          AND source IN ('cinemeta', 'mydramalist')`);
      if (version === 2) db.pragma('user_version = 3');
    })();
  }
  if (version === 1) {
    // Since then there is MyDramaList, and matching has got better: once more for what it wasn't
    // sure of, didn't find, or found in Asia with few faces of the cast.
    db.transaction(() => {
      db.exec(`UPDATE titles SET state = 'pending' WHERE state IN ('unsure', 'none')
        OR (state = 'matched' AND kind <> 'anime' AND source IN ('tvmaze', 'cinemeta')
          AND (countries GLOB '*"JP"*' OR countries GLOB '*"KR"*' OR countries GLOB '*"CN"*'
            OR countries GLOB '*"TW"*' OR countries GLOB '*"HK"*' OR countries GLOB '*"TH"*'))`);
      db.pragma('user_version = 3');
    })();
  }
  if (version > 0 && version < 4) {
    // The language and the number of episodes count now: once more for what it wasn't sure of, and
    // for what is from another country than its language.
    db.transaction(() => {
      db.exec(`UPDATE titles SET state = 'pending' WHERE state IN ('unsure', 'none')
        OR (state = 'matched' AND kind <> 'anime' AND countries NOT GLOB '*"JP"*'
          AND (countries GLOB '*"KR"*' OR countries GLOB '*"CN"*' OR countries GLOB '*"TW"*'
            OR countries GLOB '*"HK"*' OR countries GLOB '*"TH"*')
          AND EXISTS (SELECT 1 FROM files WHERE title_id = titles.id
            AND json_extract(audio, '$[0]') = 'jpn'))`);
      db.pragma('user_version = 4');
    })();
  }
  if (version > 0 && version < 5) {
    // Shows without artwork had a picture from their largest video, which could be the last one.
    db.transaction(() => {
      const shows = db
        .prepare(
          `SELECT t.id FROM titles t JOIN images i ON i.id = t.backdrop
           WHERE t.series = 1 AND i.url GLOB 'frame:*'`,
        )
        .pluck()
        .all() as number[];
      const change = db.prepare('UPDATE titles SET backdrop = ? WHERE id = ?');
      for (const id of shows) {
        const file = firstFile(db, id, true);
        if (file) change.run(imageId(db, `frame:${file}`), id);
      }
      db.pragma('user_version = 5');
    })();
  }
  if (version > 0 && version < 6) {
    // The length of the episodes counts now, and years are read better: once more for what it
    // wasn't sure of.
    db.transaction(() => {
      db.exec("UPDATE titles SET state = 'pending' WHERE state = 'unsure'");
      db.pragma('user_version = 6');
    })();
  }
  if (version > 0 && version < 7) {
    db.transaction(() => {
      db.exec(`${SOUND_ONLY}
        INSERT INTO sound_only SELECT path, size, mtime FROM files
          WHERE probed = 1 AND vcodec IS NULL AND acodec IS NOT NULL;
        DELETE FROM files WHERE path IN (SELECT path FROM sound_only)`);
      db.pragma('user_version = 7');
    })();
  }
  if (version > 0 && version < 8) {
    // Dramas could become the anime of the same name: once more for those, and for what looked like
    // anime and wasn't found.
    db.transaction(() => {
      db.exec(`UPDATE titles SET state = 'pending' WHERE kind = 'anime' AND kind_fixed = 0
        AND (state = 'none' OR (state = 'matched' AND id IN (
          SELECT f.title_id FROM files f JOIN titles t ON t.id = f.title_id GROUP BY f.title_id
          HAVING max(f.rel GLOB '*[Dd][Rr][Aa][Mm][Aa]*')
            OR (t.series = 1 AND avg(f.duration) / 60 > t.runtime * 1.6))))`);
      db.pragma('user_version = 8');
    })();
  }
  if (version > 0 && version < 9) {
    db.transaction(() => {
      db.exec('ALTER TABLE aliases ADD COLUMN special INTEGER NOT NULL DEFAULT 0');
      db.pragma('user_version = 9');
    })();
  }
  if (version > 0 && version < 10) {
    db.transaction(() => {
      db.exec(`ALTER TABLE titles ADD COLUMN labelled INTEGER NOT NULL DEFAULT 0;
        UPDATE titles SET people = replace(people, '&apos;', ''''),
          overview = replace(overview, '&apos;', '''')
          WHERE people LIKE '%&apos;%' OR overview LIKE '%&apos;%'`);
      db.pragma('user_version = 10');
    })();
  }
  if (version > 0 && version < 11) {
    db.transaction(() => {
      db.exec(LOOKED);
      db.pragma('user_version = 11');
    })();
  }
  if (version > 0 && version < 12) {
    // More names are understood: read the folders again now, not when the 12 hours are over, and
    // look up again what wasn't found.
    db.transaction(() => {
      db.exec(`DELETE FROM looked;
        UPDATE titles SET state = 'pending' WHERE state IN ('unsure', 'none')`);
      db.pragma('user_version = 12');
    })();
  }
  if (version > 0 && version < 13) {
    // Once more, for what the user had left at the name of its file.
    db.transaction(() => {
      db.exec('DELETE FROM looked');
      db.pragma('user_version = 13');
    })();
  }
  if (version > 0 && version < 14) {
    // Names that are all in brackets are understood: read the folders again now.
    db.transaction(() => {
      db.exec('DELETE FROM looked');
      db.pragma('user_version = 14');
    })();
  }
  return db;
}

/** The video a title's picture is taken from: of a show its first episode, which gives nothing away. */
export function firstFile(db: DB, title: number, series: boolean): number | undefined {
  const order = series
    ? `coalesce(nullif(coalesce(season, name_season, 1), 0), 999),
       coalesce(episode, name_episode, 9999), rel`
    : 'size DESC';
  return db
    .prepare(`SELECT id FROM files WHERE title_id = ? ORDER BY ${order} LIMIT 1`)
    .pluck()
    .get(title) as number | undefined;
}

/** The number a picture is known by in the app; made when it is new. */
export function imageId(db: DB, url: string | null | undefined): number | null {
  if (!url) return null;
  db.prepare('INSERT OR IGNORE INTO images (url) VALUES (?)').run(url);
  return db.prepare('SELECT id FROM images WHERE url = ?').pluck().get(url) as number;
}
