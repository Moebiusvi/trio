/** Choosing a library folder: walking through the drives, and whether one will do. Only looks. */
import { opendir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { type AppConfig, BadSetting, type LibraryFolder } from './config.js';
import { LibraryReader } from './library-reader.js';
import {
  closest,
  contains,
  driveOf,
  entangled,
  holds,
  leadsHere,
  onNetwork,
  sameDisk,
  settle,
} from './places.js';

const WINDOWS = process.platform === 'win32';
const SAMPLE = WINDOWS ? 'D:\\Videos' : '/media/videos';

function insist(ok: unknown, message: string): asserts ok {
  if (!ok) throw new BadSetting(message);
}

const insistElsewhere = (p: string) =>
  insist(!leadsHere(p), 'That folder is on this PC. Use its drive letter, like D:\\Videos.');

/** The real folder behind what somebody typed, or pasted with the quotes Explorer puts around it. */
async function understood(input: unknown): Promise<string> {
  let typed = typeof input === 'string' ? input.trim() : '';
  if (typed.length > 1 && typed.startsWith('"') && typed.endsWith('"')) {
    typed = typed.slice(1, -1).trim();
  }
  insist(typed, `Type a folder, like ${SAMPLE}.`);
  if (onNetwork(typed)) {
    insistElsewhere(typed);
    const [machine, share] = typed.split(/[\\/]+/).filter(Boolean);
    insist(machine && share, 'Add the name of the shared folder, like \\\\NAS\\Videos.');
  } else {
    insist(
      WINDOWS ? /^[a-z]:(?:$|[\\/])/i.test(typed) : typed.startsWith('/'),
      `Type all of the path, from the ${WINDOWS ? 'drive' : 'first /'} on, like ${SAMPLE}.`,
    );
  }
  // "D:" alone would be the folder a program happens to be in on that drive.
  const whole = /^[a-z]:$/i.test(typed) ? `${typed}\\` : typed;
  // A NAS that is off takes half a minute to say nothing. This waits for that without holding up
  // the rest, and Windows remembers the answer for what comes next.
  await stat(whole).catch(() => null);
  let real: string;
  try {
    real = settle(whole);
  } catch {
    throw new BadSetting('That is a link, and what it leads to is gone.');
  }
  insistElsewhere(real);
  return real;
}

/** Also when the drive goes by two names. */
export const sameDrive = (a: string, b: string): boolean =>
  driveOf(a) === driveOf(b) || sameDisk(closest(a), closest(b)) === true;

export interface FolderCheck {
  path: string;
  /** How many were found before it stopped counting. */
  videos: number;
  /** It stopped before the end. */
  more: boolean;
  /** Trio keeps its own data on this drive. That is fine, once the user says so. */
  sameDrive: boolean;
  /** Trio itself is on this drive, and with it the settings. Goes for this too. */
  appOnDrive: boolean;
}

/** Counts videos until there are enough, or it takes too long. */
async function count(dir: string, endings: string[], limits: { videos: number; ms: number }) {
  const library = new LibraryReader([{ path: dir }]);
  const [root = dir] = library.roots;
  const deadline = Date.now() + limits.ms;
  const ahead = [root];
  let videos = 0;
  while (ahead.length) {
    const here = ahead.pop() ?? root;
    const { dirs, files } = await library
      .list(root, here)
      // Not every folder on a drive lets itself be opened.
      .catch(() => ({ dirs: [], files: [] }));
    for (const f of files) if (endings.includes(path.extname(f).toLowerCase())) videos++;
    for (const d of dirs) ahead.push(path.join(here, d));
    if (videos >= limits.videos || Date.now() > deadline) break;
  }
  return { videos, more: ahead.length > 0 };
}

function insistNew(dir: string, folders: readonly LibraryFolder[]): void {
  const other = folders.find((f) => entangled(dir, f.path))?.path;
  if (!other) return;
  const [inIt, aroundIt] = [holds(other, dir), holds(dir, other)];
  if (inIt === aroundIt) throw new BadSetting('This folder is already in the list.');
  throw new BadSetting(
    inIt
      ? `This folder is part of ${other}, which is already in the list.`
      : `${other} is part of this folder. Take that one off the list first.`,
  );
}

/** Whether this can be a library folder, and what is in it. Throws BadSetting when it can't be. */
export async function checkFolder(
  input: unknown,
  cfg: Pick<AppConfig, 'folders' | 'videoExtensions' | 'dataDir'>,
  appDir: string,
  limits = { videos: 5000, ms: 5000 },
): Promise<FolderCheck> {
  const dir = await understood(input);
  const found = await stat(dir).catch(() => null);
  insist(
    found?.isDirectory(),
    onNetwork(dir)
      ? 'Trio can’t get to this folder. Is the other device on, and can File Explorer open it?'
      : 'There is no such folder.',
  );
  const opened = await opendir(dir).catch(() => null);
  insist(opened, 'Trio isn’t allowed to open this folder.');
  await opened.close();
  insistNew(dir, cfg.folders);
  insist(!contains(cfg.dataDir, dir), 'Trio keeps its own data in this folder.');
  insist(
    !contains(dir, cfg.dataDir),
    'Trio’s own data is somewhere in this folder. Move the data first.',
  );
  insist(!entangled(dir, appDir), 'Trio itself is in this folder. Choose one without it.');
  return {
    path: dir,
    ...(await count(dir, cfg.videoExtensions, limits)),
    sameDrive: sameDrive(dir, cfg.dataDir),
    appOnDrive: sameDrive(dir, appDir),
  };
}

export interface FolderList {
  /** Null at the very top, where the drives are. */
  path: string | null;
  /** Where "up" goes. Null is the drives again. */
  parent: string | null;
  folders: { name: string; path: string }[];
}

/** Whether a drive answers in time. A card reader without a card may never do. */
const answers = (drive: string) =>
  Promise.race([
    stat(drive).then(
      () => true,
      () => false,
    ),
    pause(2000, false, { ref: false }),
  ]);

async function drives(): Promise<FolderList> {
  const letters = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:`);
  const there = await Promise.all(letters.map((l) => answers(`${l}\\`)));
  const folders = letters.filter((_, i) => there[i]).map((name) => ({ name, path: `${name}\\` }));
  return { path: null, parent: null, folders };
}

/** Not for people: hidden folders, and those Linux makes up. */
const skipped = (name: string, p: string) =>
  /^[$.]/.test(name) ||
  name.toLowerCase() === 'system volume information' ||
  ['/dev', '/proc', '/run', '/sys'].includes(p);

/** What is in a folder; for nothing, the drives. With `nearest`, a folder that is gone will do. */
export async function listFolders(input: unknown, nearest = false): Promise<FolderList> {
  const nothing = input === '' || input === null || input === undefined;
  if (nothing && WINDOWS) return drives();
  let dir = await understood(nothing ? '/' : input);
  if (nearest) dir = closest(dir);
  const inside = await readdir(dir, { withFileTypes: true }).catch(() => null);
  insist(inside, 'Trio can’t open that folder.');
  const order = new Intl.Collator('en', { numeric: true });
  const parent = path.dirname(dir);
  return {
    path: dir,
    parent: parent === dir ? null : parent,
    folders: inside
      .filter((e) => e.isDirectory())
      .map(({ name }) => ({ name, path: path.join(dir, name) }))
      .filter((f) => !skipped(f.name, f.path))
      .sort((a, b) => order.compare(a.name, b.name)),
  };
}
