/**
 * The main path (acceptance 8): open the example, scrub, change a value (a key appears), move and copy keys, switch
 * to the graph, edit a handle, add an oscillator, undo all, redo all, export, reopen the export and find the same
 * curves. The music half of acceptance 8 is in music.spec.ts.
 */
import { expect, test, type Page } from '@playwright/test';

const state = <T,>(page: Page, expr: string) =>
  page.evaluate(`(() => { const fk = window.__flamekeys; const s = fk.store.get(); return ${expr}; })()`) as Promise<T>;

const CH = 'camera.rotate';
const keysOf = (page: Page) => state<{ id: string; t: number; v: number; interp: string; ho?: number[] }[]>(page, `(s.project.tracks.find((t) => t.channel === '${CH}') || { keys: [] }).keys`);

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 8): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

test('the main path: from the example to an export that reopens with the same curves', async ({ page }) => {
  // The export is caught in the page (nothing is written outside the project folder) and kept for reopening.
  await page.addInitScript(() => {
    const w = window as unknown as { __dl: { name: string; blob: Blob | null }[]; __blob: Blob | null };
    w.__dl = [];
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b: Blob | MediaSource) => { w.__blob = b as Blob; return make(b); };
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { w.__dl.push({ name: this.download, blob: w.__blob }); };
  });
  await page.goto('/?fresh');
  await page.waitForFunction('!!window.__flamekeys && !!window.__flamekeys.preview.engine');
  expect(await state<string>(page, 's.project.name')).toBe('Ember wheel');
  const initial = await state<string>(page, 'JSON.stringify(s.project)');
  const box = (await page.getByTestId('timeline').boundingBox())!;
  const view = await state<{ t0: number; t1: number }>(page, 's.ui.view');
  const xAt = (t: number) => box.x + ((t - view.t0) / (view.t1 - view.t0)) * box.width;

  // `?fresh` shows the example still, with nothing over it; the Basics chapter is started from More > Tips.
  await expect(page.getByTestId('dlg-welcome')).toHaveCount(0);
  await expect(page.getByTestId('coach')).toHaveCount(0);
  await page.getByTestId('more').click();
  await page.getByTestId('menu-tips').click();
  await page.getByTestId('chapter-start-basics').click();

  // Scrub in the ruler: the playhead follows, and the first mark gives way to the second.
  await expect(page.getByTestId('coach')).toContainText('Drag in the ruler');
  await drag(page, { x: xAt(1), y: box.y + 16 }, { x: xAt(4), y: box.y + 16 });
  expect(await state<number>(page, 's.ui.playhead')).toBeCloseTo(4, 1);
  await expect(page.getByTestId('timecode')).toContainText('4.0');
  await expect(page.getByTestId('coach')).toContainText('Drag any number');

  // Change a value by dragging its number: with Auto-key on, a key appears at the playhead.
  expect((await keysOf(page)).length).toBe(0);
  const num = (await page.getByTestId(`num:${CH}`).boundingBox())!;
  const mid = { x: num.x + num.width / 2, y: num.y + num.height / 2 };
  await drag(page, mid, { x: mid.x + 70, y: mid.y });
  let keys = await keysOf(page);
  expect(keys.length).toBe(1);
  expect(keys[0].t).toBeCloseTo(4, 1);
  expect(keys[0].v).not.toBe(0);
  // The third mark has nothing to wait for: Next leads to the last one, which waits for the export.
  await expect(page.getByTestId('coach')).toContainText('The triangles are the iterators');
  await page.getByTestId('coach-next').click();
  await expect(page.getByTestId('coach')).toContainText('Export');
  await expect(page.getByTestId('coach')).toContainText('Basics · 4 of 4');
  // A second key at 6 s, so there is a curve.
  await drag(page, { x: xAt(5), y: box.y + 16 }, { x: xAt(6), y: box.y + 16 });
  await drag(page, mid, { x: mid.x - 120, y: mid.y });
  keys = await keysOf(page);
  expect(keys.length).toBe(2);

  // Move a key in the dope sheet.
  const at = async (t: number) => (await state<{ x: number; y: number }>(page, `fk.timeline.key('${CH}', ${t})`));
  const k6 = await at(keys[1].t);
  await drag(page, k6, { x: k6.x + (xAt(6.5) - xAt(6)), y: k6.y });
  keys = await keysOf(page);
  expect(keys[1].t).toBeCloseTo(6.5, 1);

  // Copy it and paste it at 1 s.
  await page.mouse.click((await at(keys[1].t)).x, k6.y);
  expect(await state<number>(page, 's.ui.selectedKeys.size')).toBe(1);
  await page.keyboard.press('Control+c');
  await page.mouse.click(xAt(1), box.y + 16);
  await page.keyboard.press('Control+v');
  keys = await keysOf(page);
  expect(keys.length).toBe(3);
  expect(keys[0].t).toBeCloseTo(1, 1);
  expect(keys[0].v).toBeCloseTo(keys[2].v, 9);

  // The graph: select the row, select its keys, pull a handle.
  await page.getByTestId('mode-graph').click();
  expect(await state<string>(page, 's.ui.mode')).toBe('graph');
  await page.locator('.panel-left').getByText('Rotation', { exact: true }).click();
  expect(await state<string[]>(page, 's.ui.selectedChannels')).toEqual([CH]);
  await page.getByTestId('timeline').hover();
  await page.keyboard.press('Control+a');
  const handles = await state<{ keyId: string; side: string; x: number; y: number }[]>(page, 'fk.timeline.handles()');
  const h = handles.find((x) => x.keyId === keys[1].id && x.side === 'out')!;
  expect(h).toBeTruthy();
  await drag(page, h, { x: h.x + 25, y: h.y - 40 });
  keys = await keysOf(page);
  expect(keys[1].interp).toBe('bezier');
  expect(keys[1].ho).toBeTruthy();

  // An oscillator on the same parameter.
  await page.getByTestId('add-osc').click();
  expect(await state<string[]>(page, `s.project.tracks.find((t) => t.channel === '${CH}').modifiers.map((m) => m.type)`)).toEqual(['osc']);

  // Undo all, redo all.
  const edited = await state<string>(page, 'JSON.stringify(s.project)');
  const steps = await state<number>(page, 's.past.length');
  expect(steps).toBeGreaterThanOrEqual(6);
  await page.getByTestId('timeline').hover();
  for (let i = 0; i < steps; i++) await page.keyboard.press('Control+z');
  expect(await state<string>(page, 'JSON.stringify(s.project)')).toBe(initial);
  for (let i = 0; i < steps; i++) await page.keyboard.press('Control+y');
  expect(await state<string>(page, 'JSON.stringify(s.project)')).toBe(edited);

  // Export.
  const frames = await state<number>(page, 's.project.settings.length * s.project.settings.fps');
  const wanted = await state<Record<string, number[]>>(page, `Object.fromEntries(s.project.tracks.map((t) => [t.channel, Array.from({ length: ${frames} + 1 }, (_, k) => fk.debug.valueAt(t.channel, k / s.project.settings.fps))]))`);
  await page.getByTestId('export').click();
  await expect(page.getByTestId('dlg-exported')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('export-report')).toContainText(CH);
  // The export compiles for itself; the copy in the store follows in the background.
  await page.waitForFunction('(() => { const s = window.__flamekeys.store.get(); return s.compileInfo?.forProject === s.project; })()');
  const written = await state<Record<string, { mode: string; knots: number[]; values: number[]; comps: number }>>(page, 's.compileInfo.curves');
  const bytes = await page.evaluate(async () => {
    const w = window as unknown as { __dl: { name: string; blob: Blob }[] };
    return { name: w.__dl[0].name, data: Array.from(new Uint8Array(await w.__dl[0].blob.arrayBuffer())) };
  });
  expect(bytes.name).toBe('Ember wheel.chaos');
  await page.getByTestId('exported-close').click();
  // The export was the last mark of the chapter.
  await expect(page.getByTestId('coach')).toHaveCount(0);

  // Reopen the export: every curve Flamekeys wrote comes back as the file's own curve, knot for knot.
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('open').click();
  await (await chooser).setFiles({ name: 'reopened.chaos', mimeType: 'application/octet-stream', buffer: Buffer.from(bytes.data) });
  await expect.poll(() => state<string>(page, 's.project.name')).toBe('reopened');
  const back = await state<{ channel: string; native: { knots: number[]; values: number[] } | null }[]>(page, 's.project.tracks.map((t) => ({ channel: t.channel, native: t.native ? { knots: t.native.knots, values: t.native.values } : null }))');
  const curves = Object.entries(written).filter(([, c]) => c.mode === 'curve');
  expect(curves.length).toBeGreaterThanOrEqual(5);
  for (const [path, c] of curves) {
    for (let j = 0; j < c.comps; j++) {
      const channel = c.comps === 2 ? `${path}.${j ? 'y' : 'x'}` : path;
      const tr = back.find((t) => t.channel === channel);
      expect(tr?.native, channel).toBeTruthy();
      expect(tr!.native!.knots.length, channel).toBe(c.knots.length);
      c.knots.forEach((k, i) => {
        expect(Math.abs(tr!.native!.knots[i] - k)).toBeLessThan(1e-8);
        expect(Math.abs(tr!.native!.values[i] - c.values[i * c.comps + j])).toBeLessThan(1e-9 * Math.max(1, Math.abs(c.values[i * c.comps + j])));
      });
    }
  }
  // And the motion of the reopened file is the motion that was shown, on every frame.
  const got = await state<Record<string, number[]>>(page, `Object.fromEntries(s.project.tracks.map((t) => [t.channel, Array.from({ length: ${frames} + 1 }, (_, k) => fk.debug.valueAt(t.channel, k / s.project.settings.fps))]))`);
  for (const [channel, want] of Object.entries(wanted)) {
    const range = Math.max(...want) - Math.min(...want);
    const worst = Math.max(...want.map((v, k) => Math.abs(v - got[channel][k])));
    expect(worst, channel).toBeLessThanOrEqual(Math.max(0.004 * range, 2e-3));
  }
});
