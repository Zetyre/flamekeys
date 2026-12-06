/**
 * The built site (acceptance 10): dist/index.html opened straight from the file system starts, draws, compiles and
 * exports, and asks the network for nothing. Skipped until `npm run build` has been run.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

const INDEX = join(process.cwd(), 'dist', 'index.html');

test('the built site runs from the file system and makes no network requests', async ({ page }) => {
  test.skip(!existsSync(INDEX), 'run `npm run build` first');
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { const w = window as unknown as { __dl?: string[] }; (w.__dl = w.__dl || []).push(this.download); }; });
  await page.goto(`${pathToFileURL(INDEX).href}?fresh`);
  await page.waitForFunction('!!window.__flamekeys && !!window.__flamekeys.preview.engine');
  // The preview draws (WebGL2) and the compile worker answers.
  await page.waitForFunction('window.__flamekeys.preview.engine.renderer.samples > 200000', undefined, { timeout: 60_000 });
  await page.waitForFunction('!!window.__flamekeys.store.get().compileInfo', undefined, { timeout: 30_000 });
  expect(await page.evaluate('window.__flamekeys.preview.engine.renderer.error || window.__flamekeys.preview.engine.renderer.shaderError || null')).toBeNull();
  await page.getByTestId('export').click();
  await expect(page.getByTestId('dlg-exported')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as { __dl?: string[] }).__dl)).toEqual(['Ember wheel.chaos']);
  expect(errors).toEqual([]);
  expect(requests.filter((u) => !/^(file|blob|data):/.test(u))).toEqual([]);
});
