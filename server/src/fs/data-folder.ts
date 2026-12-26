/**
 * The folder with everything Trio keeps, and the only way to write there. Besides the settings
 * file (config.ts), nothing else in the program writes to a disk.
 *
 * It can't be in a library folder or have one inside it. It can't be on the drive of one either,
 * unless that was agreed to: a mistake elsewhere then still has no way to reach your videos.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  closest,
  entangled,
  holds,
  isLink,
  leadsHere,
  onDriveOf,
  onNetwork,
  sameDisk,
  settle,
  unplugged,
} from './places.js';

export class WriteRefused extends Error {
  override name = 'WriteRefused';
}

export interface Library {
  path: string;
  /** Agreed: Trio may keep its things on this drive too. */
  sameDrive?: boolean;
}

interface Guarded {
  root: string;
  /** The rest of its drive is off limits as well. */
  wholeDrive: boolean;
}

/** Why the data can't be in `dir`, or null. Looks only, so a refusal leaves nothing behind. */
function objection(dir: string, { root, wholeDrive }: Guarded): string | null {
  if (wholeDrive && onDriveOf(root, dir)) return `is on the drive of ${root}. Use another drive`;
  if (entangled(root, dir)) return `and the library folder ${root} are in one another`;
  if (!wholeDrive || unplugged(root)) return null;
  // The letters differ, but it can still be one disk: a share, or a folder it is mounted in.
  const same = sameDisk(closest(dir), root);
  if (same) return `is on the same disk as ${root}`;
  // Another device that is turned off can't be this disk. A share of this PC can.
  return same === null && leadsHere(root)
    ? `can't be told apart from ${root}, which is away`
    : null;
}

export class DataFolder {
  readonly dir: string;
  private readonly guarded: Guarded[];

  constructor(
    dir: string,
    libraries: readonly Library[],
    /** Tests have one drive. All else still counts for them. */
    { separateDrive = true } = {},
  ) {
    this.guarded = libraries.map((l) => ({
      root: settle(l.path),
      wholeDrive: separateDrive && l.sameDrive !== true,
    }));
    const wanted = settle(dir);
    // A network path can be a second name for a library drive.
    if (onNetwork(wanted)) {
      throw new WriteRefused(`The data folder has to be on this PC, and not at ${wanted}`);
    }
    for (const g of this.guarded) {
      const why = objection(wanted, g);
      if (why) throw new WriteRefused(`The data folder ${wanted} ${why}.`);
    }
    mkdirSync(wanted, { recursive: true });
    this.dir = settle(wanted);
    if (this.offLimits(this.dir)) {
      throw new WriteRefused(`The data folder turned out to be with the library: ${this.dir}`);
    }
  }

  private offLimits(real: string): boolean {
    return this.guarded.some(
      (g) => holds(g.root, real) || (g.wholeDrive && onDriveOf(g.root, real)),
    );
  }

  /** The whole path of something in here that may be written. Throws for any other place. */
  place(name: string): string {
    const at = path.resolve(this.dir, name);
    const real = settle(at);
    if (this.offLimits(real)) throw new WriteRefused(`That is with the library: ${name}`);
    if (![at, real].every((p) => holds(this.dir, p))) {
      throw new WriteRefused(`That is not in the data folder: ${name}`);
    }
    return at;
  }

  /** For SQLite, which writes by itself: next to the file too, and through links if there are any. */
  database(name: string): string {
    const file = this.place(name);
    for (const ending of ['', '-journal', '-shm', '-wal']) {
      if (isLink(this.place(file + ending))) {
        throw new WriteRefused(`A database can't be a link: ${file}${ending}`);
      }
    }
    return file;
  }

  /** A picture that was saved before, by a name like "images/12-240.webp". */
  async picture(name: string): Promise<Buffer | null> {
    if (!/^images\/[^\\/]+\.webp$/.test(name)) return null;
    try {
      return await readFile(this.place(name));
    } catch {
      return null;
    }
  }

  /** All of it or nothing: it only gets its name when it is complete. */
  async save(name: string, content: string | Uint8Array): Promise<void> {
    const file = this.place(name);
    const draft = this.place(`${file}.${randomBytes(6).toString('hex')}.tmp`);
    await mkdir(this.place(path.dirname(file)), { recursive: true });
    try {
      await writeFile(draft, content);
      await rename(draft, file);
    } catch (err) {
      await rm(draft, { force: true }).catch(() => undefined);
      throw err;
    }
  }
}
