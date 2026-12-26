/**
 * A PC that nobody touches goes to sleep, also in the middle of a video it sends to a phone. While
 * something is held here it doesn't. Its screen can still go dark.
 */
import { spawn } from 'node:child_process';
import { hidden, POWERSHELL } from './surroundings.js';

/** ES_CONTINUOUS and ES_SYSTEM_REQUIRED. Windows forgets it when the program that asked is gone. */
const ASK = `
Add-Type -Namespace Trio -Name Sleep -MemberDefinition '[DllImport("kernel32")] public static extern uint SetThreadExecutionState(uint what);'
[Trio.Sleep]::SetThreadExecutionState(2147483648 + 1) > $null
[Console]::In.ReadToEnd() > $null
`;

/** Starts asking, and gives what ends it. */
function askWindows(): () => void {
  if (process.platform !== 'win32') return () => undefined;
  const asking = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-Command', ASK], {
    ...hidden(),
    // Its input closes with Trio, however that ends, and then it is done as well.
    stdio: ['pipe', 'ignore', 'ignore'],
  });
  // Without it the PC sleeps as it always did.
  asking.on('error', () => undefined);
  asking.stdin.on('error', () => undefined);
  asking.unref();
  (asking.stdin as unknown as { unref(): void }).unref();
  return () => void asking.kill();
}

export class StayAwake {
  private readonly holders = new Set<symbol>();
  private end: (() => void) | null = null;
  private last: NodeJS.Timeout | undefined;

  constructor(
    private readonly ask = askWindows,
    /** A player gets a video in pieces, and can be quiet for a while in between. */
    private readonly after = 180_000,
  ) {}

  /** Until what this gives is called. */
  hold(): () => void {
    const me = Symbol();
    this.holders.add(me);
    clearTimeout(this.last);
    this.end ??= this.ask();
    return () => {
      if (!this.holders.delete(me) || this.holders.size) return;
      this.last = setTimeout(() => this.stop(), this.after).unref();
    };
  }

  stop(): void {
    clearTimeout(this.last);
    this.end?.();
    this.end = null;
  }
}
