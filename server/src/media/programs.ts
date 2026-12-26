/** Starts players and Explorer. Without a shell in between, so a file name is never a command. */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PlayerChoice } from '../fs/config.js';
import { environment, hidden } from './surroundings.js';

export interface Program {
  exe: string;
  args: string[];
  /** The arguments are in the form Windows wants already. */
  written?: boolean;
}

const unquoted = (p: string) => p.replaceAll('"', '');

const explorer = (what: string): Program => ({ exe: 'explorer.exe', args: [what], written: true });

/** Opens a folder, or a file in the program Windows has for it. */
export const inWindows = (p: string): Program =>
  // A comma would end the path if there were no quotes. After the backslash of "D:\" they don't
  // work, and there is no comma in that.
  explorer(p.endsWith('\\') ? p : `"${unquoted(p)}"`);

/** Opens the folder a file is in, with the file selected. */
export const inItsFolder = (file: string): Program => explorer(`/select,"${unquoted(file)}"`);

/** The player with this video, from `seconds` on. `seeks`: it was told where to start. */
export function withPlayer(
  player: PlayerChoice,
  file: string,
  seconds = 0,
): Program & { seeks: boolean } {
  if (!player.path) return { ...inWindows(file), seeks: false };
  const later = seconds > 0;
  const values: Record<string, string> = {
    file,
    s: `${Math.floor(Math.max(0, seconds))}`,
    ms: `${Math.round(Math.max(0, seconds) * 1000)}`,
  };
  let seeks = false;
  const args = (later ? player.startArgs : player.args).map((arg) =>
    arg.replace(/\{(file|ms|s)\}/g, (_, name: string) => {
      if (name !== 'file') seeks = later;
      return values[name] ?? '';
    }),
  );
  return { exe: player.path, args, seeks };
}

/** Done as soon as it runs. It stays open when Trio stops. */
export async function start({ exe, args, written = false }: Program): Promise<void> {
  const running = spawn(exe, args, {
    env: environment(),
    // Some players save screenshots where they were started: a place where that works.
    cwd: path.isAbsolute(exe) ? tmpdir() : hidden().cwd,
    detached: true,
    stdio: 'ignore',
    windowsVerbatimArguments: written,
  });
  await new Promise((started, failed) => {
    running.once('spawn', started as () => void).once('error', failed);
  });
  running.unref();
}
