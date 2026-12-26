/**
 * The real app over the made-up library.
 *
 *   tsx test/demo-server.ts <folder>          looks titles up on the real sources
 *   tsx test/demo-server.ts <folder> --fake   answers from fake-sources.ts, for the browser tests
 *
 * Programs are never started: TRIO_DEMO_DESKTOP=1 only makes the app look like it does on Windows.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { ConfigStore, TRIO_DIR } from '../src/fs/config.js';
import { webFiles } from '../src/fs/web-files.js';
import { createApp } from '../src/server/app.js';
import { Context } from '../src/server/context.js';
import { RemoteServer } from '../src/server/remote.js';
import { Updater } from '../src/server/updater.js';
import { demoLibrary } from './demo-library.js';
import { fakeSources } from './fake-sources.js';

const home = path.resolve(process.argv[2] ?? 'demo');
const fake = process.argv.includes('--fake');
const first = process.argv.includes('--first');
const library = path.join(home, 'library');
const config = path.join(home, 'config');
if (fake) rmSync(config, { recursive: true, force: true });
if (fake) rmSync(path.join(home, 'data'), { recursive: true, force: true });
mkdirSync(config, { recursive: true });
demoLibrary(library);
process.env.TRIO_CONFIG_DIR = config;
process.env.TRIO_DATA_DIR = path.join(home, 'data');
process.env.TRIO_PORT ??= '8750';
process.env.TRIO_REMOTE_PORT ??= '8751';
const file = path.join(config, 'trio.config.json');
if (!existsSync(file) && !first) {
  const folders = ['Movies', 'TV', 'Anime'].map((name) => ({
    path: path.join(library, name),
    name,
    kind: { Movies: 'movie', TV: 'tv', Anime: 'anime' }[name],
    sameDrive: true,
  }));
  writeFileSync(file, JSON.stringify({ folders }));
}

const store = new ConfigStore();
const ctx = new Context(store, {
  separateDrive: false,
  ...(fake ? { fetchImpl: fakeSources } : {}),
});
const web = webFiles(path.join(TRIO_DIR, 'web', 'dist'));
const updater = new Updater(ctx, 0);
const remote = new RemoteServer(ctx, web);
const app = createApp({
  ctx,
  updater,
  remote,
  web,
  desktop: process.env.TRIO_DEMO_DESKTOP === '1',
});
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: store.value.port }, () => {
  console.log(`Demo library on http://127.0.0.1:${store.value.port}`);
  void remote.apply();
  if (ctx.cfg.folders.length) updater.start();
});
