import { defineConfig } from 'vite';

export default defineConfig({
  root: 'client',
  publicDir: 'public',
  // Relative paths so the build works from any folder (GitHub Pages, itch.io, the phone apps).
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020' },
  server: { host: true, fs: { allow: ['..'] } },
});
