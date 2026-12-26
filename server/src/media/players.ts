/**
 * The players Trio knows, which of them are on this PC, and which one Windows uses. The last is
 * read from the registry, as Windows can open a video but not say where in it to start.
 */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { isFile } from '../fs/config.js';
import { hidden, REG } from './surroundings.js';

export type PlayerFamily = 'mpc' | 'vlc' | 'mpv' | null;

export interface Player {
  name: string;
  path: string;
  /** How it is told to start later in the video. Only the file when that isn't known. */
  startArgs: string[];
}

interface Known {
  name: string;
  family: PlayerFamily;
  exe: RegExp;
  startArgs: string[];
  /** Below Program Files. */
  places: string[];
}

const KNOWN: Known[] = [
  {
    name: 'MPC-BE',
    family: 'mpc',
    exe: /^mpc-be(?:64)?\.exe$/i,
    startArgs: ['{file}', '/start', '{ms}'],
    places: ['MPC-BE/mpc-be64.exe', 'MPC-BE x64/mpc-be64.exe'],
  },
  {
    name: 'MPC-HC',
    family: 'mpc',
    exe: /^mpc-hc(?:64)?\.exe$/i,
    startArgs: ['{file}', '/start', '{ms}'],
    places: ['MPC-HC/mpc-hc64.exe', 'K-Lite Codec Pack/MPC-HC64/mpc-hc64.exe'],
  },
  {
    name: 'VLC',
    family: 'vlc',
    exe: /^vlc\.exe$/i,
    startArgs: ['--start-time={s}', '{file}'],
    places: ['VideoLAN/VLC/vlc.exe'],
  },
  {
    name: 'mpv',
    family: 'mpv',
    exe: /^mpv\.exe$/i,
    startArgs: ['--start={s}', '{file}'],
    places: ['mpv/mpv.exe'],
  },
];

const known = (exe: string) => KNOWN.find((k) => k.exe.test(path.win32.basename(exe)));

export const familyOf = (exe: string | null): PlayerFamily => known(exe ?? '')?.family ?? null;

export function installedPlayers(): Player[] {
  const { ProgramFiles, 'ProgramFiles(x86)': older } = process.env;
  return KNOWN.flatMap(({ name, places, startArgs }) => {
    const spots = places.flatMap((p) =>
      [ProgramFiles, older].flatMap((base) => (base ? [path.join(base, p)] : [])),
    );
    const found = spots.find(isFile);
    return found ? [{ name, path: found, startArgs }] : [];
  });
}

/** The program in a command like `"C:\Program Files\VideoLAN\VLC\vlc.exe" --started "%1"`. */
export function playerIn(command: string): Player | null {
  const filled = command
    .trim()
    .replace(/%([^\s%"\\]+)%/g, (all, name: string) => process.env[name] ?? all);
  const [, quoted, bare] = /^(?:"([^"]+)"|([^"]+?\.exe)(?:\s|$))/i.exec(filled) ?? [];
  const exe = quoted ?? bare;
  // Apps from the Store have no program of their own to start.
  if (!exe || !/^[a-z]:\\.+\.exe$/i.test(exe)) return null;
  const { name, startArgs } = known(exe) ?? {
    name: path.win32.parse(exe).name,
    startArgs: ['{file}'],
  };
  return { name, path: exe, startArgs };
}

/** Looks something up in the registry; without a name, the value of the key itself. */
type Registry = (key: string, name?: string) => Promise<string | null>;

const registry: Registry = (key, name) =>
  new Promise((done) => {
    const args = ['query', key, ...(name ? ['/v', name] : ['/ve'])];
    execFile(REG, args, { ...hidden(), timeout: 3000 }, (failed, out) => {
      const value = failed ? undefined : out.split(/\sREG_(?:SZ|EXPAND_SZ)\s/)[1];
      done(value?.split(/\r?\n/, 1)[0]?.trim() || null);
    });
  });

/** What Windows opens a video like this one with. */
export async function windowsPlayer(file: string, look = registry): Promise<Player | null> {
  const ending = path.extname(file).toLowerCase();
  if (!/^\.[0-9a-z]+$/.test(ending)) return null;
  const chosen = `HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\${ending}`;
  // Newest first: what the user chose, in Windows 11 and before it, and what a program set up.
  const type =
    (await look(`${chosen}\\UserChoiceLatest\\ProgId`, 'ProgId')) ??
    (await look(`${chosen}\\UserChoice`, 'ProgId')) ??
    (await look(`HKCR\\${ending}`));
  if (!type || /[^\w.\- ]/.test(type)) return null;
  const command = await look(`HKCR\\${type}\\shell\\open\\command`);
  return command ? playerIn(command) : null;
}
