/** The pages of Trio itself, as they were built. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { holds, settle } from './places.js';

const text = (kind: string) => `text/${kind}; charset=utf-8`;
/** What isn't one of these isn't given out. */
const KINDS = new Map([
  ['.html', text('html')],
  ['.css', text('css')],
  ['.js', text('javascript')],
  ['.json', 'application/json'],
  ['.webmanifest', 'application/manifest+json'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.woff', 'font/woff'],
  ['.woff2', 'font/woff2'],
]);

/** Gives a file by its address on the site, or null. */
export type WebFiles = (address: string) => Promise<{ body: Buffer; type: string } | null>;

export const webFiles =
  (dir: string): WebFiles =>
  async (address) => {
    // Seen from "/", there is nothing above it for ".." to go to.
    const file = path.join(dir, path.posix.join('/', address));
    const type = KINDS.get(path.extname(file).toLowerCase());
    try {
      return type && holds(settle(dir), settle(file)) ? { body: await readFile(file), type } : null;
    } catch {
      return null;
    }
  };
