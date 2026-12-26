/** Every gallery example opens from the menu and draws without a connected library. */
import { expect, test } from '@playwright/test';

test('the animated flames open from the menu and draw', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/?fresh');
  await page.waitForFunction(() => !!window.__flamekeys?.preview.engine);
  for (let i = 0; i < 4; i++) {
    await page.getByTestId('more').click();
    await page.getByTestId(`menu-gallery-${i}`).click();
    await page.evaluate(() => window.__flamekeys.actions.play(false));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
    await page.waitForFunction(() => { const r = window.__flamekeys.preview.engine!.renderer; return !!r.error || !!r.shaderError || r.samples > 8e6; }, undefined, { timeout: 90_000 });
    const r = await page.evaluate(() => ({ err: window.__flamekeys.preview.engine!.renderer.error ?? window.__flamekeys.preview.engine!.renderer.shaderError, cmp: (window.__flamekeys as unknown as { debug: { compareWithWalker(w: number, h: number): { correlation: number } | null } }).debug.compareWithWalker(32, 18) }));
    expect(r.err).toBeNull();
    console.log(`gallery ${i}: correlation ${r.cmp!.correlation.toFixed(4)}`);
    await page.screenshot({ path: `test-results/gallery_${i}.png` });
    expect(r.cmp!.correlation).toBeGreaterThan(0.9);
  }
});
