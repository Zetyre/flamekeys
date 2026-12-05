/**
 * Acceptance 6 (GLSL half) and 7 (first half): the translated transforms compile as GLSL in a real browser, and
 * the GPU preview puts its samples where the CPU walker does.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

type Debug = {
  compareWithWalker(gw: number, gh: number): { correlation: number; gpuSamples: number; cpuSamples: number } | null;
  checkLibraryGlsl(files: { text: string; origin: 'stock' | 'user'; file: string }[]): { total: number; translated: number; compiled: number; failed: { name: string; reason: string }[] };
};
type Fk = { store: { get(): { ui: { playing: boolean } } }; actions: { openExample(i: number): void; play(on: boolean): void }; preview: { engine: { renderer: { samples: number; error: string | null; shaderError: string | null } } | null }; debug: Debug };
declare global { interface Window { __flamekeys: Fk } }

test('the GPU preview and the CPU walker agree on three example flames', async ({ page }) => {
  await page.goto('/?fresh');
  await page.waitForFunction(() => !!window.__flamekeys?.preview.engine);
  for (let i = 0; i < 3; i++) {
    await page.evaluate((n) => { window.__flamekeys.actions.openExample(n); window.__flamekeys.actions.play(false); }, i);
    // Let the preview notice the new flame (it restarts its accumulation) before counting samples.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await page.waitForFunction(() => { const r = window.__flamekeys.preview.engine!.renderer; return !!r.error || !!r.shaderError || r.samples > 8e6; }, undefined, { timeout: 90_000 });
    const r = await page.evaluate(() => ({ err: window.__flamekeys.preview.engine!.renderer.error ?? window.__flamekeys.preview.engine!.renderer.shaderError, cmp: window.__flamekeys.debug.compareWithWalker(32, 18) }));
    expect(r.err).toBeNull();
    console.log(`example ${i + 1}: correlation ${r.cmp!.correlation.toFixed(4)} (${Math.round(r.cmp!.gpuSamples)} GPU samples in frame, ${r.cmp!.cpuSamples} CPU)`);
    expect(r.cmp!.correlation).toBeGreaterThan(0.9);
  }
});

test('the built-in transforms compile as GLSL', async ({ page }) => {
  await page.goto('/?fresh');
  await page.waitForFunction(() => !!window.__flamekeys?.debug);
  const r = await page.evaluate(() => window.__flamekeys.debug.checkLibraryGlsl([]));
  expect(r.failed).toEqual([]);
  expect(r.total).toBeGreaterThanOrEqual(37);
  expect(r.compiled).toBe(r.total);
});

const cfgPath = join(process.cwd(), 'local.config.json');
test('the local Chaotica library compiles as GLSL', async ({ page }) => {
  test.skip(!existsSync(cfgPath), 'needs local.config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8')) as { standardTransforms: string; userTransforms: string };
  const files: { text: string; origin: 'stock' | 'user'; file: string }[] = [{ text: readFileSync(cfg.standardTransforms, 'utf8'), origin: 'stock', file: 'standard_transforms.xml' }];
  for (const f of readdirSync(cfg.userTransforms)) if (/\.xml$/i.test(f)) files.push({ text: readFileSync(join(cfg.userTransforms, f), 'utf8'), origin: 'user', file: f });
  await page.goto('/?fresh');
  await page.waitForFunction(() => !!window.__flamekeys?.debug);
  const r = await page.evaluate((list) => window.__flamekeys.debug.checkLibraryGlsl(list), files);
  console.log(`${r.total} transforms: ${r.translated} translate, ${r.compiled} compile as GLSL`);
  if (r.failed.length) console.log(r.failed.map((f) => `  ${f.name}: ${f.reason}`).join('\n'));
  expect(r.compiled / r.total).toBeGreaterThanOrEqual(0.9);
  // Whatever translates must also be valid GLSL.
  expect(r.failed.filter((f) => f.reason.startsWith('GLSL'))).toEqual([]);
});
