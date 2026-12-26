import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const api = `http://127.0.0.1:${process.env.TRIO_PORT ?? 8740}`;

export default defineConfig({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  server: { host: '127.0.0.1', port: 5173, proxy: { '/api': api, '/img': api } },
  // The strict CSP allows no data: fonts/scripts, so never inline assets.
  build: { assetsInlineLimit: 0, chunkSizeWarningLimit: 800 },
  test: {
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['test/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/api/types.ts'],
      thresholds: { lines: 75, statements: 65, functions: 60, branches: 50 },
    },
  },
});
