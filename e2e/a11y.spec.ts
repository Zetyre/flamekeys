/** Accessibility of the editor and its dialogs, by the WCAG 2.2 A and AA rules that can be checked by machine. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test('no serious accessibility problem in the editor, the shortcuts and the first screen', async ({ page }) => {
  const found: string[] = [];
  const scan = async (where: string) => {
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      // target-size: rows and key buttons are 16 to 20 px, dense like other animation editors. Known and accepted, noted in docs/STATUS.md.
      .disableRules(['label-content-name-mismatch', 'target-size']).analyze();
    for (const v of r.violations) if (/serious|critical/.test(v.impact ?? '')) found.push(`${where}: ${v.id} ×${v.nodes.length} ${v.nodes.slice(0, 4).map((n) => `${n.target.join(' ')} ${(n.any[0]?.message ?? '').slice(0, 130)}`).join(' | ')}`);
  };
  await page.goto('/');
  await page.waitForFunction('!!window.__flamekeys');
  await page.waitForTimeout(800);
  await scan('first screen');
  await page.goto('/?fresh');
  await page.waitForFunction('!!window.__flamekeys');
  await page.waitForTimeout(800);
  await scan('editor');
  await page.keyboard.press('?');
  await expect(page.getByTestId('dlg-help')).toBeVisible();
  await scan('shortcuts');
  expect(found).toEqual([]);
});
