/**
 * The screenshots of the user guide (docs/img). Not part of the test run: `npm run shots` makes them again.
 * Everything shown is the built-in example; the pictures are drawn by Flamekeys' own preview.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, type Page } from '@playwright/test';

const OUT = join(process.cwd(), 'docs', 'img');
const run = (page: Page, code: string) => page.evaluate(`(async () => { const fk = window.__flamekeys; const s = fk.store.get(); ${code} })()`);
const settled = (page: Page, samples = 4e6) =>
  page.waitForFunction((n) => { const r = (window as unknown as { __flamekeys: { preview: { engine: { renderer: { samples: number } } } } }).__flamekeys.preview.engine.renderer; return r.samples > n; }, samples, { timeout: 110_000 });
const shot = (page: Page, name: string) => page.screenshot({ path: join(OUT, `${name}.jpg`), type: 'jpeg', quality: 88 });

test('screenshots for the guide @shots', async ({ page }) => {
  test.setTimeout(600_000);
  mkdirSync(OUT, { recursive: true });
  await page.addInitScript(() => { HTMLAnchorElement.prototype.click = () => undefined; });
  await page.goto('/?fresh');
  await page.waitForFunction('!!window.__flamekeys && !!window.__flamekeys.preview.engine');
  // The first, middle and last frame of the example as the preview draws them: what to hold Chaotica's render of
  // examples/ember_wheel_animated.chaos against (docs/check).
  mkdirSync(join(OUT, '..', 'check'), { recursive: true });
  await run(page, 'fk.store.ui({ coach: 0, overlays: { gizmos: false, camera: false, paths: false, guides: false } });');
  for (const [name, frame] of [['first', 0], ['middle', 120], ['last', 239]] as const) {
    await run(page, `fk.actions.setPlayhead(${frame} / 30);`);
    await settled(page, 6e6);
    await page.getByTestId('preview').screenshot({ path: join(OUT, '..', 'check', `preview_${name}_frame${String(frame).padStart(6, '0')}.jpg`), type: 'jpeg', quality: 90 });
  }

  await run(page, 'fk.store.ui({ overlays: { gizmos: true, camera: false, paths: true, guides: false } }); fk.actions.setPlayhead(3);');
  await settled(page);
  await shot(page, 'editor');

  // The graph: one parameter's curve with its handles, and what Chaotica will do drawn over it.
  await run(page, "fk.store.ui({ mode: 'graph', selectedChannels: ['iterators[0].pre.offset.x'] });");
  await page.getByTestId('timeline').hover();
  await page.keyboard.press('Control+a');
  await settled(page);
  await shot(page, 'graph');

  // Morph: a second flame as a state, the report, the state lane.
  await run(page, "fk.store.ui({ mode: 'dope', selectedChannels: [], selectedKeys: new Set() });");
  await page.getByTestId('morph').click();
  await page.getByTestId('add-example-state').selectOption({ label: 'Glass fern' });
  await run(page, 'fk.actions.setPlayhead(5);');
  await settled(page);
  await shot(page, 'morph');
  await page.keyboard.press('Escape');

  // Export: the report.
  await page.getByTestId('export').click();
  await page.getByTestId('dlg-exported').waitFor({ timeout: 60_000 });
  await shot(page, 'export');
  await page.getByTestId('exported-close').click();

  // Calibrate.
  await page.getByTestId('more').click();
  await page.getByTestId('menu-calibrate').click();
  await page.getByTestId('dlg-calibrate').waitFor();
  await shot(page, 'calibrate');
});
