/**
 * Everything the user chooses, in one file: trio.config.json. It lies outside the data
 * folder because the library folders decide where nothing may ever be written. This is the only
 * module besides data-folder.ts that writes, and it writes only that file.
 */
import { randomBytes, randomInt } from 'node:crypto';
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attempt, contains, holds, isLink } from './places.js';

export type Kind = 'movie' | 'tv' | 'anime';
export type FolderKind = 'auto' | Kind;

export interface PlayerChoice {
  /** The program; null leaves it to Windows. */
  path: string | null;
  /** With {file} where the video goes. */
  args: string[];
  /** The same for going on halfway, with {s} or {ms} for where that is. */
  startArgs: string[];
}

/** A library folder. Only ever read. */
export interface LibraryFolder {
  path: string;
  /** In front of the paths of its videos, so two folders can't be mixed up. Never changes. */
  name: string;
  /** What is in it; 'auto' = decided per title. */
  kind: FolderKind;
  /** It is fine that Trio keeps its things on this drive too. */
  sameDrive: boolean;
}

export interface RemoteSettings {
  enabled: boolean;
  pin: string;
  /** Signs sessions and links; replaced with the PIN. */
  secret: string;
}

/** Films that aren't for every moment: never there, there when asked for, or like the others. */
export const ADULT_MODES = ['hidden', 'ask', 'shown'] as const;
export type AdultMode = (typeof ADULT_MODES)[number];

export interface AppConfig {
  folders: LibraryFolder[];
  player: PlayerChoice;
  /** TMDB: an API key (32 characters) or a read access token. */
  tmdbKey: string;
  remote: RemoteSettings;
  adult: AdultMode;
  /** Also list videos that are packed in RAR files. */
  packed: boolean;
  dataDir: string;
  port: number;
  remotePort: number;
  videoExtensions: string[];
  subtitleExtensions: string[];
}

/** What was asked for can't be. The message is for the user. */
export class BadSetting extends Error {
  override name = 'BadSetting';
}

/** Three folders up: the one with Trio in it. */
export const TRIO_DIR = fileURLToPath(new URL('../../..', import.meta.url));
const NAME = 'trio.config.json';
export const DEFAULT_PLAYER: PlayerChoice = {
  path: null,
  args: ['{file}'],
  startArgs: ['{file}'],
};
const VIDEO = '.mkv .mp4 .avi .m4v .mov .wmv .webm .ts .mpg .mpeg .ogm'.split(' ');
const SUBTITLES = '.srt .ass .ssa .vtt'.split(' ');

/** The first of these that can be a port. */
const port = (...choices: unknown[]) =>
  choices
    .filter((v) => /^\d{1,5}$/.test(String(v)))
    .map(Number)
    .find((n) => n < 65536) ?? 0;

export const isFile = (p: string): boolean => attempt(() => statSync(p).isFile()) ?? false;

export const newPin = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');
export const newSecret = (): string => randomBytes(32).toString('hex');

export function checkPlayer(v: unknown): PlayerChoice {
  const { path: exe, startArgs } = (v ?? {}) as { path?: unknown; startArgs?: unknown };
  if (exe === null) return DEFAULT_PLAYER;
  if (typeof exe !== 'string' || !path.win32.isAbsolute(exe) || !/^\w:.+\.exe$/i.test(exe)) {
    throw new BadSetting('Type all of the path of the player, up to and with .exe');
  }
  if (!isFile(exe)) throw new BadSetting(`${exe} isn’t there.`);
  const { args } = DEFAULT_PLAYER;
  const later = Array.isArray(startArgs) ? startArgs.filter(Boolean).map(String) : args;
  return { path: path.normalize(exe), args, startArgs: later };
}

/** What the videos of a folder are listed under: its own name, with a number if that is taken. */
export function folderName(dir: string, taken: Iterable<string>): string {
  const own = path.basename(dir) || dir.replace(/\W|_/g, '') || 'folder';
  const others = Array.from(taken, (t) => t.toLowerCase());
  let name = own;
  let n = 1;
  while (others.includes(name.toLowerCase())) name = `${own} ${++n}`;
  return name;
}

export type Choices = Pick<
  AppConfig,
  'folders' | 'player' | 'tmdbKey' | 'remote' | 'adult' | 'packed'
>;

export class ConfigStore {
  readonly value: AppConfig;
  private readonly file: string;

  constructor(
    dir = process.env.TRIO_CONFIG_DIR ? path.resolve(process.env.TRIO_CONFIG_DIR) : TRIO_DIR,
  ) {
    this.file = path.join(dir, NAME);
    // A damaged file stops the app: going on without its folders would leave them unprotected.
    const raw = this.read() as Partial<AppConfig>;
    this.value = {
      folders: (raw.folders ?? []).map((f) => ({
        path: path.resolve(f.path),
        name: f.name,
        kind: f.kind ?? 'auto',
        sameDrive: f.sameDrive === true,
      })),
      player: { ...DEFAULT_PLAYER, ...raw.player },
      tmdbKey: process.env.TRIO_TMDB_KEY ?? raw.tmdbKey ?? '',
      remote: raw.remote ?? { enabled: false, pin: newPin(), secret: newSecret() },
      adult: ADULT_MODES.find((m) => m === raw.adult) ?? 'ask',
      packed: raw.packed === true,
      dataDir: path.resolve(process.env.TRIO_DATA_DIR ?? path.join(dir, 'data')),
      port: port(process.env.TRIO_PORT ?? raw.port, 8740),
      remotePort: port(process.env.TRIO_REMOTE_PORT ?? raw.remotePort, 8741),
      videoExtensions: VIDEO,
      subtitleExtensions: SUBTITLES,
    };
  }

  private read(): Record<string, unknown> {
    return existsSync(this.file)
      ? (JSON.parse(readFileSync(this.file, 'utf8')) as Record<string, unknown>)
      : {
          $comment: 'Change these in the app, under Settings. Library folders are only ever read.',
        };
  }

  /** Atomic, with the previous version kept as .bak. */
  save(change: Partial<Choices>): void {
    const next = { ...this.value, ...change };
    for (const p of [this.file, `${this.file}.bak`, `${this.file}.tmp`]) {
      if (isLink(p)) throw new Error(`Refusing to write through a link: ${p}`);
    }
    for (const f of [...this.value.folders, ...next.folders]) {
      if (contains(f.path, path.dirname(this.file))) {
        throw new Error(`Refusing to write ${this.file}: it is inside a library folder`);
      }
    }
    const raw = this.read();
    const { folders, player, remote, adult, packed } = next;
    // A key from the environment stays there.
    const tmdbKey = change.tmdbKey ?? raw.tmdbKey;
    const text = `${JSON.stringify({ ...raw, folders, player, tmdbKey, remote, adult, packed }, null, 2)}\n`;
    if (existsSync(this.file)) copyFileSync(this.file, `${this.file}.bak`);
    const fd = openSync(`${this.file}.tmp`, 'w');
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(`${this.file}.tmp`, this.file);
    Object.assign(this.value, change);
  }
}

/** The library folder with this video. */
export const folderOf = (folders: readonly LibraryFolder[], file: string) =>
  folders.find((f) => holds(f.path, file));
