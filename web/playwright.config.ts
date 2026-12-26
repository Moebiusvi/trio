import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const PORT = 8760;
/** A second one where no folder was chosen yet. */
export const FIRST = 8762;

const server = (port: number, name: string, args = '') => ({
  command: `corepack pnpm --filter @trio/server exec tsx test/demo-server.ts "${path.join(os.tmpdir(), name)}" --fake ${args}`,
  url: `http://127.0.0.1:${port}/api/status`,
  env: { TRIO_PORT: String(port), TRIO_REMOTE_PORT: String(port + 1) },
  reuseExistingServer: false,
  timeout: 120_000,
});

/** Runs against a made-up library (server/test/demo-server.ts), never the real one. */
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    channel: 'msedge', // already on every Windows PC, so nothing to download
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: [server(PORT, 'trio-e2e'), server(FIRST, 'trio-e2e-first', '--first')],
});
