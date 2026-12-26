import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { expect, it } from 'vitest';
import { openDb } from '../src/db/db.js';
import type { DataFolder } from '../src/fs/data-folder.js';
import { adultWords, pinkFilm } from '../src/meta/adult.js';

it.each([
  ['Oryu’s Passion: Bondage Skin', null, true],
  ['TheJapaneseWifeNextDoor', null, true],
  ['Some Film', 'The amorous adventures of a diver. Pinku from 1977.', true],
  ['The Naked Gun', 'A detective tries to stop a plot against the Queen.', false],
  ['The Mole Song: Undercover Agent Reiji', 'Reiji joins the yakuza.', false],
  ['Sister Emanuelle', null, true],
  ['Some Film', 'A woman is sexually tortured by her husband.', true],
  ['Twelve Years', 'A free man is sold into bondage.', false],
])('%s', (title, overview, adult) => expect(adultWords([title], overview)).toBe(adult));

const film = { countries: ['JP'], year: 1981, runtime: 63, genres: ['Drama'], directors: [] };
it.each([
  ['a short film from the years of Roman Porno', {}, true],
  ['a longer one by a maker of them', { runtime: 82, directors: ['Kawasaki Yoshihiro'] }, true],
  ['a later one, with an accent', { year: 2016, directors: ['Yoshikazu Katô'] }, true],
  ['a short film from later', { year: 1998, runtime: 67 }, false],
  ['a film for children', { genres: ['Family'] }, false],
  ['a film of normal length', { runtime: 112 }, false],
  ['one from elsewhere', { countries: ['FR'] }, false],
  ['one of unknown length', { runtime: null }, false],
])('pink film: %s', (_, more, pink) => expect(pinkFilm({ ...film, ...more })).toBe(pink));

it('looks films from before once more, and leaves what the user chose', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'trio-'));
  const file = path.join(dir, 'library.db');
  const storage = { database: () => file } as unknown as DataFolder;
  openDb(storage).close();
  // Back to how it was.
  const old = new Database(file);
  old.exec('ALTER TABLE titles DROP COLUMN adult; ALTER TABLE titles DROP COLUMN adult_own');
  old.exec('ALTER TABLE aliases DROP COLUMN special; ALTER TABLE titles DROP COLUMN labelled');
  const add = old.prepare(
    "INSERT INTO titles (kind, series, names, title, state, source) VALUES (?, ?, '[]', ?, ?, ?)",
  );
  add.run('movie', 0, 'Film', 'matched', 'cinemeta');
  add.run('movie', 0, 'Chosen', 'fixed', 'cinemeta');
  add.run('tv', 1, 'Show', 'matched', 'tvmaze');
  // A show without artwork, with a picture from its largest video: the last one.
  old.exec(
    `INSERT INTO images (url) VALUES ('frame:2'); UPDATE titles SET backdrop = 1 WHERE id = 3`,
  );
  const video = old.prepare(
    `INSERT INTO files (id, title_id, path, rel, size, season, episode, added, mtime) VALUES (?, 3, ?, ?, ?, ?, ?, 0, 0)`,
  );
  for (const [i, season, episode] of [
    [1, 0, 1],
    [2, 1, 12],
    [3, 1, 1],
  ] as const) {
    video.run(i, `/${i}`, `${i}`, i === 2 ? 9 : 1, season, episode);
  }
  old.exec('INSERT INTO looked VALUES (1)');
  old.pragma('user_version = 2');
  old.close();
  const db = openDb(storage);
  expect(db.prepare('SELECT title, state, adult, adult_own FROM titles').raw().all()).toEqual([
    ['Film', 'pending', 0, null],
    ['Chosen', 'fixed', 0, null],
    ['Show', 'matched', 0, null],
  ]);
  // The next start reads the folders, however short ago that was.
  expect(db.prepare('SELECT count(*) FROM looked').pluck().get()).toBe(0);
  const picture = 'SELECT i.url FROM titles t JOIN images i ON i.id = t.backdrop WHERE t.id = 3';
  expect(db.prepare(picture).pluck().get()).toBe('frame:3');
  db.close();
  openDb(storage).close();
  rmSync(dir, { recursive: true, force: true });
});
