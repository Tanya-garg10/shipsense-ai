/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative base so the build also works when served from a Forge Custom UI resource folder.
  base: './',
  // Forge Custom UI resource folder (see manifest.yml).
  build: { outDir: 'static/ui', emptyOutDir: true },
  server: {
    port: 5173,
    // AI explanations go through the FastAPI backend so API keys never reach the browser.
    proxy: { '/api': { target: 'http://127.0.0.1:8000', changeOrigin: true } },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    css: false,
    include: ['tests/**/*.test.{ts,tsx}'],
  },
});
