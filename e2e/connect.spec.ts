/**
 * Connect Chaotica (spec 2, 8.2), with a small library written for this test: a transform Flamekeys does not
 * have is drawn as linear and badged until the folder that defines it is connected.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { synthChaos } from '../src/core/synth';

const def = (name: string, evalSrc: string, extra = '') => `<transform_def name="${name}">
  <node name="input_params"><real name="${name}" notes="How much of it" minval="0" maxval="2">1</real>${extra}</node>
  <node name="internal_params"><real name="w"/><real name="k"/></node>
  <int name="num_unit_randoms">0</int><int name="num_gauss_randoms">0</int>
  <string name="winter_init_function"><![CDATA[${name}_init_result(${name}, ${extra ? `${name}_bend` : '0.0'})]]></string>
  <string name="winter_eval_function"><![CDATA[${evalSrc}]]></string>
</transform_def>`;

const LIBRARY = `<?xml version="1.0" encoding="utf-8"?>
<transform_defs>
${def('fk_test_bend', 'vec2(p_in.x + k * sin(p_in.y), p_in.y) * w', '<real name="fk_test_bend_bend" notes="Sideways push" minval="-1" maxval="1">0.25</real>')}
${def('fk_test_native', 'fk_host_only(p_in) * w')}
</transform_defs>`;

const FLAME = synthChaos({
  name: 'connect test', width: 400, height: 300, camera: { pos: [0, 0], rotate: 0, sensorWidth: 4 },
  iterators: [
    { pre: { xa: 0, xl: 0.6, ya: 90, yl: 0.6, offset: [0.4, 0] }, sum: [{ name: 'fk_test_bend', params: { fk_test_bend: 1, fk_test_bend_bend: 0.5 } }] },
    { pre: { xa: 40, xl: 0.6, ya: 130, yl: 0.6, offset: [-0.4, 0.2] }, sum: [{ name: 'linear' }] },
  ],
});

test('connecting a transform folder makes its transforms preview and gives their notes', async ({ page }) => {
  const dir = join(process.cwd(), 'test-results', 'connect-data');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'standard_transforms.xml'), LIBRARY, 'utf8');

  await page.goto('/?fresh');
  await page.waitForFunction(() => !!(window as unknown as { __flamekeys?: { preview: { engine: unknown } } }).__flamekeys?.preview.engine);
  await page.evaluate((src) => (window as unknown as { __flamekeys: { actions: { openSource(s: string, i: number, n: string): void } } }).__flamekeys.actions.openSource(src, 0, 'connect test.chaos'), FLAME);
  const badge = page.getByTestId('not-previewed');
  await expect(badge).toContainText('1 not previewed');

  await badge.click();
  await expect(page.getByTestId('stock-status')).toContainText('Not connected');
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('connect-stock').click();
  await (await chooser).setFiles(dir);
  await expect(page.getByTestId('stock-status')).toContainText('2 transforms read, 1 preview (50%)');
  await expect(page.getByTestId('connect-failed')).toContainText('fk_test_native');
  await expect(page.getByTestId('connect-failed')).toContainText('fk_host_only');
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(badge).toHaveCount(0);

  // The parameter's note, default and range reach the inspector.
  await page.getByTestId('tree-search').fill('bend');
  await page.locator('[data-channel$="params.fk_test_bend_bend"]').click();
  await expect(page.getByTestId('param-meta')).toContainText('Sideways push');
  await expect(page.getByTestId('param-meta')).toContainText('Default 0.25');

  // The library survives a reload (IndexedDB), and can be disconnected.
  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as { __flamekeys?: { preview: { engine: unknown } } }).__flamekeys?.preview.engine);
  await page.getByTestId('more').click();
  await page.getByTestId('menu-connect').click();
  await expect(page.getByTestId('stock-status')).toContainText('2 transforms read');
  await page.getByTestId('disconnect').click();
  await expect(page.getByTestId('stock-status')).toContainText('Not connected');
});
