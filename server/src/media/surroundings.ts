/** What every program started from here gets: where it runs, and what it is told about the PC. */
import { tmpdir } from 'node:os';
import path from 'node:path';

const SYSTEM32 = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
export const POWERSHELL = path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
export const REG = path.join(SYSTEM32, 'reg.exe');

/** All but the settings that make FFmpeg keep a log file in the folder it is started in. */
export const environment = (): NodeJS.ProcessEnv =>
  Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(?:FFREPORT|AV_LOG_FORCE)/i.test(name)),
  );

/**
 * For helpers without a window. Windows looks for a program in the folder it is started from
 * before anywhere else, so that is one where only an administrator can put something.
 */
export const hidden = () => ({
  windowsHide: true,
  cwd: process.platform === 'win32' ? SYSTEM32 : tmpdir(),
  env: environment(),
});
