/**
 * Your videos, to look at and nothing more. All access to the library folders is in here, and there
 * is no way in it to write, move or delete. Biome keeps the rest of the program away from the disk.
 */
import { createReadStream, type ReadStream, type Stats } from 'node:fs';
import { opendir, stat } from 'node:fs/promises';
import path from 'node:path';
import { holds, settle } from './places.js';

export class NotInLibrary extends Error {
  override name = 'NotInLibrary';
}

/** First and last byte; without a last one, to the end. */
export interface Bytes {
  start: number;
  end?: number;
}

/** The bin and the restore points at the top of a Windows drive. */
const NOT_YOURS = new Set(['$recycle.bin', 'system volume information']);

export class LibraryReader {
  /** The real place of every library folder, with the name its videos are listed under. */
  private readonly named: ReadonlyMap<string, string>;

  constructor(folders: readonly { path: string; name?: string }[]) {
    this.named = new Map(folders.map((f) => [settle(f.path), f.name ?? '']));
  }

  get roots(): string[] {
    return [...this.named.keys()];
  }

  private rootOf(p: string): string | undefined {
    return this.roots.find((root) => holds(root, p));
  }

  /** The whole path, once it is sure that it leads into the library, also through links. */
  locate(p: string): string {
    if (!this.rootOf(settle(p))) throw new NotInLibrary(`Not in a library folder: ${p}`);
    return path.resolve(p);
  }

  async stat(p: string): Promise<Stats> {
    if (!this.rootOf(p)) return stat(this.locate(p));
    // locate() makes everything wait, half a minute for a NAS that is off. This finds out first.
    const found = await stat(p);
    this.locate(p);
    return found;
  }

  /** For what a listing gave. There are no links in those, so a NAS needn't be asked about them. */
  async statListed(p: string): Promise<Stats> {
    if (!this.rootOf(p)) throw new NotInLibrary(`Not in a library folder: ${p}`);
    return stat(p);
  }

  /** The library folder this belongs in, if that is what can't be reached. */
  async awayFolder(p: string): Promise<string | null> {
    const root = this.rootOf(p);
    if (!root) return null;
    const there = await stat(root).catch(() => null);
    return there ? null : root;
  }

  stream(p: string, bytes: Bytes = { start: 0 }): ReadStream {
    const { start, end } = bytes;
    return createReadStream(this.locate(p), {
      flags: 'r',
      start,
      ...(end === undefined ? {} : { end }),
    });
  }

  /** Can be shorter than asked for, at the end of the file. */
  async piece(p: string, start: number, length: number): Promise<Buffer> {
    const parts: Buffer[] = await this.stream(p, { start, end: start + length - 1 }).toArray();
    return Buffer.concat(parts);
  }

  /** What is right inside a folder. Links aren't mentioned: they could lead anywhere. */
  async list(root: string, dir: string): Promise<{ dirs: string[]; files: string[] }> {
    if (!this.named.has(root) || !holds(root, dir)) {
      throw new NotInLibrary(`Not in a library folder: ${dir}`);
    }
    const found = { dirs: [] as string[], files: [] as string[] };
    for await (const entry of await opendir(dir)) {
      if (entry.isFile()) found.files.push(entry.name);
      else if (entry.isDirectory() && !NOT_YOURS.has(entry.name.toLowerCase())) {
        found.dirs.push(entry.name);
      }
    }
    return found;
  }

  /** How a video is known in the database: "Films/Old/a.mkv", wherever the folder Films is. */
  listedAs(root: string, p: string): string {
    const inside = path.relative(root, p).replaceAll(path.sep, '/');
    const name = this.named.get(root);
    return name ? `${name}/${inside}` : inside;
  }
}
