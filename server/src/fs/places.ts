/** Where a path really leads, and how two of them relate. Everything that guards a folder asks here. */
import {
  type BigIntStats,
  lstatSync,
  readdirSync,
  realpathSync,
  statfsSync,
  statSync,
} from 'node:fs';
import { hostname, networkInterfaces } from 'node:os';
import path from 'node:path';

const WINDOWS = process.platform === 'win32';

/** What `look` finds, or null when it can't look. */
export function attempt<T>(look: () => T): T | null {
  try {
    return look();
  } catch {
    return null;
  }
}

/** One spelling per path: whole, and in small letters where the disk doesn't tell them apart. */
export const spelled = (p: string): string =>
  WINDOWS ? path.resolve(p).toLowerCase() : path.resolve(p);

/** Going by the names alone: is `p` this folder, or somewhere below it? */
export function holds(folder: string, p: string): boolean {
  const [top, at] = [spelled(folder), spelled(p)];
  return at === top || at.startsWith(top.endsWith(path.sep) ? top : top + path.sep);
}

export const onNetwork = (p: string): boolean => /^[\\/][\\/]/.test(p);

/** A network path back to this very PC, or one that could be. */
export function leadsHere(p: string): boolean {
  if (!onNetwork(p)) return false;
  const [first = ''] = p.slice(2).split(/[\\/]/, 1);
  const machine = first.toLowerCase().replace(/\.$/, '');
  // Nothing, "?" and ".": the ways Windows writes a device of its own.
  if (['', '?', '.', 'localhost'].includes(machine)) return true;
  if (machine.startsWith('127.') || machine.endsWith('.ipv6-literal.net')) return true;
  const own = hostname().toLowerCase();
  if (machine === own || machine.startsWith(`${own}.`)) return true;
  return Object.values(networkInterfaces()).some((all) => all?.some((a) => a.address === machine));
}

export const isLink = (p: string): boolean =>
  attempt(() => lstatSync(p))?.isSymbolicLink() ?? false;

/** A link to nothing. Whatever writes there later would make the file at an unknown place. */
export class BrokenLink extends Error {
  override name = 'BrokenLink';
}

/**
 * Where `p` ends up once every link on the way is followed. What doesn't exist yet is put behind
 * the real place of the folder it would be in, so "data/link/new.txt" can't hide where it goes.
 */
export function settle(p: string): string {
  const at = path.resolve(p);
  const real = attempt(() => realpathSync.native(at));
  if (real !== null) return real;
  if (isLink(at)) throw new BrokenLink(`This link leads nowhere: ${at}`);
  const up = path.dirname(at);
  return up === at ? at : path.join(settle(up), path.basename(at));
}

/** The path and all folders above it, from the inside out. */
function* upwards(p: string): Generator<string> {
  let at = path.resolve(p);
  for (;;) {
    yield at;
    const up = path.dirname(at);
    if (up === at) return;
    at = up;
  }
}

/** The first of the path and the folders above it that is there; else the top. */
export function closest(p: string): string {
  let last = p;
  for (last of upwards(p)) if (attempt(() => statSync(last))) break;
  return last;
}

/** A name for the drive: its letter or network share, or the device number where all is under "/". */
export const driveOf = (p: string): string =>
  WINDOWS ? spelled(path.parse(path.resolve(p)).root) : `device ${statSync(closest(p)).dev}`;

/**
 * The drive of a library folder isn't there. Only a question where drives have no letters: an
 * empty or missing folder is then what is left, and it is on the disk of the system. Writing
 * elsewhere on that one doesn't touch the library.
 */
export function unplugged(root: string): boolean {
  if (WINDOWS) return false;
  try {
    return readdirSync(root).length === 0;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

export const onDriveOf = (root: string, p: string): boolean =>
  driveOf(root) === driveOf(p) && !unplugged(root);

/**
 * One disk under two names, like a drive and a share of it? Null when one can't be asked.
 * Windows doesn't always give a number to go by. Then the kind and size of the disk have to do.
 */
export function sameDisk(a: string, b: string): boolean | null {
  return attempt(() => {
    const numbers = [statSync(a).dev, statSync(b).dev];
    if (!numbers.includes(0)) return numbers[0] === numbers[1];
    const [one, two] = [a, b].map((p) => {
      const { type, bsize, blocks } = statfsSync(p);
      return `${type}/${bsize}/${blocks}`;
    });
    return one === two;
  });
}

const identity = (p: string): BigIntStats | null => attempt(() => statSync(p, { bigint: true }));

/** Is one of the folders above `p`, or `p` itself, this folder under another name? */
function reaches(folder: string, p: string): boolean {
  const it = identity(folder);
  if (!it?.ino) return false;
  for (const at of upwards(closest(p))) {
    const o = identity(at);
    if (o && o.ino === it.ino && o.dev === it.dev && o.birthtimeNs === it.birthtimeNs) return true;
  }
  return false;
}

/** Like holds(), but not fooled by links, mounted folders or drives with a second letter. */
export function contains(folder: string, p: string): boolean {
  if (holds(folder, p)) return true;
  const [top, at] = [settle(folder), settle(p)];
  return holds(top, at) || reaches(top, at);
}

export const entangled = (a: string, b: string): boolean => contains(a, b) || contains(b, a);
