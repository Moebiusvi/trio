/**
 * Hands packed videos to programs that can't look into RAR files themselves: FFmpeg, VLC, mpv.
 * Only on this PC, and only with an address nobody can guess.
 */
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { type ServerType, serve } from '@hono/node-server';
import { Hono } from 'hono';
import type { LibraryReader } from '../fs/library-reader.js';
import { isPacked } from '../fs/rar.js';
import type { StayAwake } from '../media/stay-awake.js';
import { sendVideo } from './send-video.js';

export class PackedVideos {
  private readonly files = new Map<string, string>();
  private readonly keys = new Map<string, string>();
  private server: Promise<{ port: number; close: () => void }> | null = null;

  constructor(
    private readonly src: () => LibraryReader,
    private readonly extensions: readonly string[],
    private readonly awake: Pick<StayAwake, 'hold'>,
  ) {}

  private start(): Promise<{ port: number; close: () => void }> {
    const app = new Hono();
    app.get('/:key/:name', (c) => {
      const file = this.files.get(c.req.param('key'));
      return file
        ? sendVideo(c, this.src(), file, this.extensions, this.awake)
        : c.text('Not found', 404);
    });
    return new Promise((resolve, reject) => {
      const server: ServerType = serve(
        { fetch: app.fetch, hostname: '127.0.0.1', port: 0 },
        (at: AddressInfo) => resolve({ port: at.port, close: () => server.close() }),
      );
      server.once('error', reject);
    });
  }

  /** What to give a program to open: the file itself, or an address when it is packed. */
  async input(file: string, name = 'video.mkv'): Promise<string | URL> {
    if (!isPacked(file)) return file;
    this.server ??= this.start();
    this.server.catch(() => {
      this.server = null;
    });
    const { port } = await this.server;
    let key = this.keys.get(file);
    if (!key) {
      key = randomBytes(18).toString('base64url');
      this.keys.set(file, key);
      this.files.set(key, file);
    }
    return new URL(`http://127.0.0.1:${port}/${key}/${encodeURIComponent(name)}`);
  }

  close(): void {
    void this.server?.then((s) => s.close()).catch(() => undefined);
  }
}
