/** More > About: the licence, the source link the AGPL asks for, and no serious accessibility problem. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('About names the version, the licence and the source', async ({ page }) => {
  await page.goto('/?fresh');
  await page.waitForFunction(() => !!window.__flamekeys);
  await page.getByTestId('more').click();
  await page.getByTestId('menu-about').click();
  const dlg = page.getByTestId('dlg-about');
  await expect(dlg).toContainText(/Flamekeys \d+\.\d+\.\d+/);
  await expect(page.getByTestId('about-source')).toHaveAttribute('href', 'https://github.com/Zetyre/flamekeys');
  await dlg.getByText('Licence of Flamekeys').click();
  await expect(dlg.getByText('GNU AFFERO GENERAL PUBLIC LICENSE').first()).toBeVisible();
  const r = await new AxeBuilder({ page }).include('[data-testid="dlg-about"]').analyze();
  expect(r.violations.filter((v) => /serious|critical/.test(v.impact ?? '')).map((v) => `${v.id}: ${v.nodes[0].target.join(' ')}`)).toEqual([]);
  await page.screenshot({ path: 'test-results/about.png' });
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
});
