import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/*.test.ts'],
    // Some make videos with FFmpeg, and the PC can be busy with other things.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    coverage: {
      include: ['src/**'],
      exclude: ['src/cli/**', '**/*.ps1'],
      thresholds: { statements: 70, lines: 70, functions: 65, branches: 55 },
    },
  },
});
