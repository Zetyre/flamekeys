import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

/**
 * Which Chromium to run. Playwright's own build when it is installed (`npx playwright install chromium`);
 * otherwise the newest build an earlier Playwright left on this machine, otherwise the Chrome installed on it, so the
 * tests need no download.
 * FLAMEKEYS_BROWSER overrides both with a path to any Chromium or Chrome.
 */
function browser(): string | undefined {
  if (process.env.FLAMEKEYS_BROWSER) return process.env.FLAMEKEYS_BROWSER;
  try { if (existsSync(chromium.executablePath())) return undefined; } catch { /* look further */ }
  const root = process.env.PLAYWRIGHT_BROWSERS_PATH || (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'ms-playwright') : '');
  const builds = (root && existsSync(root) ? readdirSync(root) : []).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const b of builds) for (const exe of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
    const p = join(root, b, exe);
    if (existsSync(p)) return p;
  }
  const chrome = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean).map((d) => join(d!, 'Google/Chrome/Application/chrome.exe'));
  return [...chrome, '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
}

/** End-to-end tests. `npm run e2e` runs Chromium (WebGL2 in software, the GPU is left alone); add `-- --project=firefox` or `webkit` for the others. */
export default defineConfig({
  testDir: 'e2e',
  // The guide's screenshots are made on request (npm run shots), not on every run.
  grepInvert: /@shots/,
  timeout: 120_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:5199', viewport: { width: 1440, height: 900 } },
  projects: [
    { name: 'chromium', use: { launchOptions: { executablePath: browser(), args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } } },
    // The engines behind Firefox and Safari: npx playwright install firefox webkit
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: { command: 'npx vite --port 5199 --strictPort', url: 'http://localhost:5199', reuseExistingServer: true, timeout: 60_000 },
});
