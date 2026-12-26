/**
 * pnpm start [--open] [--tray]
 *
 * Serves Trio at http://127.0.0.1:8740, for this PC only (in Docker, TRIO_HOST opens it to the
 * container's network and docker-compose.yml publishes it to this PC only). When turned on in
 * Settings, a second server on port 8741 lets phones and tablets at home in.
 */
import path from 'node:path';
import { serve } from '@hono/node-server';
import { ConfigStore, TRIO_DIR } from '../fs/config.js';
import { webFiles } from '../fs/web-files.js';
import { start } from '../media/programs.js';
import { createApp } from '../server/app.js';
import { Context } from '../server/context.js';
import { RemoteServer } from '../server/remote.js';
import { Updater } from '../server/updater.js';

const flag = (name: string) => process.argv.includes(name);

const store = new ConfigStore();
const { port } = store.value;
const url = `http://127.0.0.1:${port}`;

const openBrowser = () =>
  start({
    exe: process.platform === 'win32' ? 'explorer.exe' : 'xdg-open',
    args: [url],
  }).catch(() => undefined);

/** Is that what answers on our port? */
async function isOurs(): Promise<boolean> {
  try {
    const res = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(10_000) });
    return typeof ((await res.json()) as { revision?: unknown }).revision === 'number';
  } catch (err) {
    return (err as Error).name === 'TimeoutError';
  }
}

if (await isOurs()) {
  console.log(`Open already: ${url}`);
  if (flag('--open')) await openBrowser();
  process.exit(0);
}

const web = webFiles(path.join(TRIO_DIR, 'web', 'dist'));
const ctx = new Context(store);
const updater = new Updater(ctx);
const remote = new RemoteServer(ctx, web);
const app = createApp({ ctx, updater, remote, web });

const server = serve(
  { fetch: app.fetch, hostname: process.env.TRIO_HOST || '127.0.0.1', port },
  () => {
    // Trio.exe waits for this line.
    console.log(`Trio is ready: ${url}`);
    console.log('Keep this window open while you use it. Ctrl+C to quit.');
    void remote.apply().then(() => {
      const s = remote.state();
      if (s.running) console.log(`Phones and tablets: ${s.addresses[0] ?? 'on'}`);
      else if (s.error) console.log(`Phones and tablets can’t connect: ${s.error}`);
    });
    if (ctx.cfg.folders.length) updater.begin();
    if (flag('--open')) void openBrowser();
  },
);
server.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code !== 'EADDRINUSE') throw err;
  console.log(
    `Port ${port} is used by another program. Close it, or set another "port" in trio.config.json.`,
  );
  process.exit(1);
});

let quitting = false;
const quit = () => {
  if (quitting) process.exit(130);
  quitting = true;
  updater.stop();
  void Promise.all([updater.idle(), remote.stop()]).finally(() => {
    ctx.close();
    process.exit(0);
  });
};
// SIGHUP: the window is closed. SIGTERM: `docker stop`.
for (const signal of ['SIGINT', 'SIGHUP', 'SIGBREAK', 'SIGTERM'] as const) process.on(signal, quit);
// Opened by Trio.exe, without a window to press Ctrl+C in: it closes our input to stop us.
if (flag('--tray')) {
  const ended = () => {
    if (!quitting) quit();
  };
  process.stdin.on('end', ended).on('close', ended).on('error', ended).resume();
}
