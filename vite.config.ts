import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const { version } = JSON.parse(read('./package.json')) as { version: string };
/** What ends up inside the built file besides our own code. tests/repo.test.ts compares this with package.json. */
const BUNDLED = ['react', 'react-dom', 'scheduler'];
const thirdParty = BUNDLED.map((name) => ({ name, text: read(`./node_modules/${name}/LICENSE`) }));
const notice = `<!--
  Flamekeys ${version}. Copyright (C) 2026 Cristian Marrero and contributors.
  Licensed under the GNU Affero General Public License, version 3 or later. Source: https://github.com/Zetyre/flamekeys
  The flames Iris, Borehole, Faultline and Allflame inside this file: (C) 2026 Cristian Marrero, CC BY-NC 4.0.
  The licence texts are in the app: More, About.
-->`;

// One self-contained index.html: the built site runs from the file system (file://) or any static host.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version), __THIRD_PARTY__: JSON.stringify(thirdParty) },
  plugins: [react(), viteSingleFile(), { name: 'licence-notice', transformIndexHtml: (html) => html.replace('<head>', `<head>\n    ${notice}`) }],
  build: { target: 'es2022', assetsInlineLimit: 100_000_000, chunkSizeWarningLimit: 5000 },
  worker: { format: 'iife' },
  server: { port: 5183, strictPort: true },
  preview: { port: 5184, strictPort: true },
});
