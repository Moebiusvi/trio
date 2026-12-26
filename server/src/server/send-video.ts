/** Gives a video to a browser or player, whole or the part it asks for. */
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Context as Request } from 'hono';
import type { LibraryReader } from '../fs/library-reader.js';
import { openVideo } from '../fs/rar.js';
import type { StayAwake } from '../media/stay-awake.js';

const KINDS = new Map([
  ['.avi', 'video/x-msvideo'],
  ['.m4v', 'video/mp4'],
  ['.mkv', 'video/x-matroska'],
  ['.mov', 'video/quicktime'],
  ['.mp4', 'video/mp4'],
  ['.ts', 'video/mp2t'],
  ['.webm', 'video/webm'],
  ['.wmv', 'video/x-ms-wmv'],
]);

type Awake = Pick<StayAwake, 'hold'>;

/**
 * The PC stays awake as long as something is sent. When the video is paused the connection stays,
 * all night if need be, so after five looks without a byte more it may sleep.
 */
export function awakeWhileSending(
  sending: { readonly bytesRead: number; once(event: 'close', then: () => void): unknown },
  awake: Awake,
  everyMs = 60_000,
): void {
  let release: (() => void) | undefined = awake.hold();
  let before = 0;
  let quiet = 0;
  const look = setInterval(() => {
    const now = sending.bytesRead;
    quiet = now === before ? quiet + 1 : 0;
    before = now;
    if (quiet === 0) release ??= awake.hold();
    if (quiet < 5) return;
    release?.();
    release = undefined;
  }, everyMs).unref();
  sending.once('close', () => {
    clearInterval(look);
    release?.();
  });
}

/** The bytes asked for in "bytes=0-99", "bytes=100-" or "bytes=-100"; null for all of it. */
export function askedFor(header: string | undefined, size: number): [number, number] | null {
  const [, from = '', to = ''] = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? '') ?? [];
  if (!from) return to ? [Math.max(0, size - Number(to)), size - 1] : null;
  if (!to) return [Number(from), size - 1];
  return Number(to) < Number(from) ? null : [Number(from), Math.min(Number(to), size - 1)];
}

export async function sendVideo(
  c: Request,
  library: LibraryReader,
  file: string,
  extensions: readonly string[],
  awake?: Awake,
): Promise<Response> {
  const video = await openVideo(library, file, extensions).catch(() => null);
  if (!video) return c.text('This video is gone, or a part of it is.', 410);
  const { name, size } = video;
  c.header('Accept-Ranges', 'bytes');
  c.header('Cache-Control', 'private, no-transform');
  c.header(
    'Content-Type',
    KINDS.get(path.extname(name).toLowerCase()) ?? 'application/octet-stream',
  );
  const part = askedFor(c.req.header('range'), size);
  const [start, end] = part ?? [0, size - 1];
  if (part && start >= size) {
    c.header('Content-Range', `bytes */${size}`);
    return c.body(null, 416);
  }
  if (part) c.header('Content-Range', `bytes ${start}-${end}/${size}`);
  c.header('Content-Length', `${end - start + 1}`);
  const status = part ? 206 : 200;
  if (!size || c.req.method === 'HEAD') return c.body(null, status);
  const sending = video.stream({ start, end });
  if (awake) awakeWhileSending(sending, awake);
  return c.body(Readable.toWeb(sending) as ReadableStream<Uint8Array>, status);
}
