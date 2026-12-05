import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// One self-contained index.html: the built site runs from the file system (file://) or any static host.
export default defineConfig({
  base: './',
  plugins: [react(), viteSingleFile()],
  build: { target: 'es2022', assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 5000 },
  worker: { format: 'iife' },
  server: { port: 5183, strictPort: true },
  preview: { port: 5184, strictPort: true },
});
