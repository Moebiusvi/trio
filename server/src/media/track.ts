/**
 * Starts a video in the user's own player and follows how far they get.
 *
 * - MPC-BE and MPC-HC tell a "host" window (their /slave option). A small PowerShell script is that
 *   window. Their web interface is not used: it can be open to the whole network.
 * - VLC gets its web interface on 127.0.0.1 only, with a password made for this one time.
 * - mpv gets a named pipe.
 * Anything else is only started.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createConnection, createServer } from 'node:net';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { PlayerChoice } from '../fs/config.js';
import { familyOf } from './players.js';
import { start, withPlayer } from './programs.js';
import { environment, hidden, POWERSHELL } from './surroundings.js';

export interface Tick {
  position: number;
  duration: number | null;
}

export interface Following {
  /** The player reports back; false when it was only started. */
  tracked: boolean;
  startApplied: boolean;
}

export interface PlayRequest {
  player: PlayerChoice;
  file: string;
  /** In seconds. */
  start: number;
  onTick: (t: Tick) => void;
  /** The player went on to another file by itself, or the user did in there. Ticks are of that now. */
  onFile: (file: string) => void;
  onEnd: () => void;
}

/** The host window. */
const HOST = fileURLToPath(new URL('./mpc-host.ps1', import.meta.url));

const quote = (s: string) => `"${s.replaceAll('"', '')}"`;

/** Understands what the host window prints once MPC has started. */
export function mpcReports(r: Pick<PlayRequest, 'file' | 'onTick' | 'onFile'>) {
  let duration: number | null = null;
  let file = r.file;
  /** What MPC calls the file it was started with: that can be spelled differently. */
  let first: string | null = null;
  /** Between two files it isn't clear which one a position is of. */
  let between = false;
  return (line: string): void => {
    const [kind, text = ''] = line.split('\t');
    if (kind === 'state') {
      // 0: closed, 1: loading, 2: loaded, 3: closing. Which file it is comes after "loaded".
      if (text !== '2') between = true;
    } else if (kind === 'playing') {
      // title|author|description|file|seconds, with "|" in a text written as "\|".
      const parts = text.split(/(?<!\\)\|/);
      const name = parts.at(-2) ?? '';
      first ??= name;
      const now = !name || name === first ? r.file : path.resolve(path.dirname(r.file), name);
      if (now !== file) {
        file = now;
        duration = null;
        r.onFile(file);
      }
      duration = Number(parts.at(-1)) || duration;
      between = false;
    } else if (between) {
      return;
    } else if (kind === 'at' && Number.isFinite(Number(text))) {
      r.onTick({ position: Number(text), duration });
    } else if (kind === 'finished' && duration) {
      r.onTick({ position: duration, duration });
    }
  };
}

function withMpc(r: PlayRequest): Promise<Following> {
  // MPC can remember where a file was left, and goes there when it is told nothing, or 0.
  const args = [quote(r.file), '/start', String(Math.max(1, Math.round(r.start * 1000)))];
  return new Promise((resolve, reject) => {
    const host = spawn(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-STA', '-File', HOST],
      {
        ...hidden(),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...environment(), TRIO_PLAYER: r.player.path ?? '', TRIO_ARGS: args.join(' ') },
      },
    );
    const report = mpcReports(r);
    let started = false;
    let errors = '';
    host.stderr.on('data', (d: Buffer) => {
      errors += d.toString();
    });
    createInterface({ input: host.stdout }).on('line', (line) => {
      if (line.startsWith('started')) {
        started = true;
        resolve({ tracked: true, startApplied: r.start > 0 });
      } else report(line);
    });
    host.once('error', reject);
    host.once('close', () => {
      if (started) r.onEnd();
      else reject(new Error(errors.trim().split('\n')[0] || 'The player didn’t start'));
    });
  });
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const at = s.address();
      s.close(() =>
        at && typeof at === 'object' ? resolve(at.port) : reject(new Error('No port')),
      );
    });
  });

/** Asks again and again until the player stops answering. */
function poll(ask: () => Promise<Tick | null>, r: PlayRequest, everyMs = 2000): void {
  let answered = false;
  let silent = 0;
  const next = async () => {
    try {
      const tick = await ask();
      answered = true;
      silent = 0;
      if (tick) r.onTick(tick);
    } catch {
      silent++;
      // Starting can take a while, being gone doesn't.
      if (silent > (answered ? 2 : 15)) {
        r.onEnd();
        return;
      }
    }
    setTimeout(() => void next(), everyMs).unref();
  };
  setTimeout(() => void next(), everyMs).unref();
}

async function withVlc(r: PlayRequest): Promise<Following> {
  const port = await freePort();
  const password = randomBytes(12).toString('hex');
  await start({
    exe: r.player.path ?? '',
    args: [
      '--no-one-instance',
      '--extraintf=http',
      '--http-host=127.0.0.1',
      `--http-port=${port}`,
      `--http-password=${password}`,
      // Where to go on is known here: it needn't ask, or remember it.
      '--qt-continue=0',
      ...(r.start > 0 ? [`--start-time=${Math.floor(r.start)}`] : []),
      '--play-and-exit',
      r.file,
    ],
  });
  const headers = { Authorization: `Basic ${Buffer.from(`:${password}`).toString('base64')}` };
  poll(async () => {
    const res = await fetch(`http://127.0.0.1:${port}/requests/status.json`, {
      headers,
      signal: AbortSignal.timeout(3000),
    });
    const s = (await res.json()) as { time?: number; length?: number; state?: string };
    return s.state === 'stopped' || !s.length
      ? null
      : { position: s.time ?? 0, duration: s.length };
  }, r);
  return { tracked: true, startApplied: r.start > 0 };
}

async function withMpv(r: PlayRequest): Promise<Following> {
  const pipe = `\\\\.\\pipe\\trio-${randomBytes(8).toString('hex')}`;
  await start({
    exe: r.player.path ?? '',
    args: [
      `--input-ipc-server=${pipe}`,
      '--no-resume-playback',
      ...(r.start > 0 ? [`--start=${Math.floor(r.start)}`] : []),
      '--',
      r.file,
    ],
  });
  const property = (name: string) =>
    new Promise<number | null>((resolve, reject) => {
      const c = createConnection(pipe);
      c.setTimeout(3000, () => c.destroy(new Error('No answer')));
      c.once('error', reject);
      c.once('connect', () => c.write(`${JSON.stringify({ command: ['get_property', name] })}\n`));
      createInterface({ input: c }).on('line', (line) => {
        const m = JSON.parse(line) as { error?: string; data?: number; event?: string };
        if (m.event) return;
        resolve(m.error === 'success' ? (m.data ?? null) : null);
        c.destroy();
      });
    });
  poll(async () => {
    const position = await property('time-pos');
    return position === null ? null : { position, duration: await property('duration') };
  }, r);
  return { tracked: true, startApplied: r.start > 0 };
}

export async function playAndFollow(r: PlayRequest): Promise<Following> {
  switch (process.platform === 'win32' ? familyOf(r.player.path) : null) {
    case 'mpc':
      return withMpc(r);
    case 'vlc':
      return withVlc(r);
    case 'mpv':
      return withMpv(r);
    default: {
      const player = withPlayer(r.player, r.file, r.start);
      await start(player);
      return { tracked: false, startApplied: player.seeks };
    }
  }
}
