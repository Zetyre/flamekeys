/**
 * The welcome screen and the tips: the first run shows the welcome screen over the moving example (never under
 * `?fresh`), each of its choices works, a chapter is offered once when its feature is first opened, and More > Tips
 * replays the welcome screen, starts any chapter and turns the tips off. Seen chapters and the switch are kept.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const SHOTS = join(process.cwd(), 'test-results', 'tips');
const state = <T,>(page: Page, expr: string) =>
  page.evaluate(`(() => { const fk = window.__flamekeys; const s = fk.store.get(); return ${expr}; })()`) as Promise<T>;
const ready = (page: Page) => page.waitForFunction('!!window.__flamekeys && !!window.__flamekeys.preview.engine');
const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.testid ?? document.activeElement?.tagName ?? '');
const openTips = async (page: Page) => { await page.getByTestId('more').click(); await page.getByTestId('menu-tips').click(); };

test('the first run shows the welcome screen; ?fresh does not', async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.goto('/');
  await ready(page);
  const welcome = page.getByTestId('dlg-welcome');
  await expect(welcome).toBeVisible();
  await expect(welcome).toContainText('Flamekeys animates a Chaotica flame');
  // The example is moving behind it, and no tip is shown over a dialog.
  expect(await state<boolean>(page, 's.ui.playing')).toBe(true);
  await expect(page.getByTestId('coach')).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, 'welcome.png') });

  // The keyboard stays inside: the safe choice has the focus, and Tab never leaves the window.
  expect(await focused(page)).toBe('welcome-explore');
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('[data-testid="dlg-welcome"]'))).toBe(true);
  }
  // Space belongs to the window while it is open: the example keeps playing.
  await page.keyboard.press('Escape');
  await expect(welcome).toHaveCount(0);
  await expect(page.getByTestId('coach')).toHaveCount(0);

  // Replayed from More > Tips, and Esc gives the focus back to the More button.
  await openTips(page);
  await page.getByTestId('tips-welcome').click();
  await expect(welcome).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(welcome).toHaveCount(0);
  expect(await focused(page)).toBe('more');

  // The tests' entry: the example still, nothing over it.
  await page.goto('/?fresh');
  await ready(page);
  await expect(page.getByTestId('dlg-welcome')).toHaveCount(0);
  await expect(page.getByTestId('coach')).toHaveCount(0);
  expect(await state<boolean>(page, 's.ui.playing')).toBe(false);
});

test('the three choices of the welcome screen', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const welcome = page.getByTestId('dlg-welcome');
  const coach = page.getByTestId('coach');

  // Explore the example: the window closes and nothing else happens.
  await page.getByTestId('welcome-explore').click();
  await expect(welcome).toHaveCount(0);
  await expect(coach).toHaveCount(0);
  expect(await state<string>(page, 's.project.name')).toBe('Ember wheel');

  // Take the tour: the first chapter starts, and the chapters follow one another.
  await openTips(page);
  await page.getByTestId('tips-welcome').click();
  await page.getByTestId('welcome-tour').click();
  await expect(welcome).toHaveCount(0);
  await expect(coach).toHaveCount(1);
  await expect(coach).toContainText('Drag in the ruler');
  await expect(coach).toHaveAttribute('data-chapter', 'basics');
  await page.getByTestId('coach-skip').click();
  await expect(coach).toHaveAttribute('data-chapter', 'keys');
  await expect(coach).toContainText('Keys · 1 of 3');
  await page.getByTestId('coach-stop').click();
  await expect(coach).toHaveCount(0);

  // Open a .chaos file: the file dialog opens, and the chosen file becomes the project.
  const source = await page.evaluate(() => {
    const fk = (window as unknown as { __flamekeys: { store: { get(): { project: { source: string } } } } }).__flamekeys;
    return Array.from(fk.store.get().project.source, (c) => c.charCodeAt(0));
  });
  await openTips(page);
  await page.getByTestId('tips-welcome').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('welcome-open').click();
  await (await chooser).setFiles({ name: 'mine.chaos', mimeType: 'application/octet-stream', buffer: Buffer.from(source) });
  await expect.poll(() => state<string>(page, 's.project.name')).toBe('mine');
  await expect(welcome).toHaveCount(0);
});

test('a chapter is offered once; More > Tips starts chapters and turns the tips off', async ({ page }) => {
  mkdirSync(SHOTS, { recursive: true });
  await page.goto('/');
  await ready(page);
  await page.getByTestId('welcome-explore').click();
  const coach = page.getByTestId('coach');
  await expect(coach).toHaveCount(0);

  // The curve editor, opened for the first time: its chapter, after the mark that asks to open it.
  await page.keyboard.press('g');
  await expect(coach).toHaveCount(1);
  await expect(coach).toHaveAttribute('data-chapter', 'curves');
  await expect(coach).toContainText('Select a key and drag a handle');
  await page.screenshot({ path: join(SHOTS, 'tip-curves.png') });
  await page.getByTestId('coach-next').click();
  await expect(coach).toContainText('To next key');
  // Clicks pass through the mark: the control under its text still gets them.
  const box = (await coach.boundingBox())!;
  const under = await page.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest('[data-testid="coach"]'), [box.x + 12, box.y + 8]);
  expect(under).toBe(true);
  await page.getByTestId('coach-stop').click();
  await expect(coach).toHaveCount(0);
  // Once: the second time nothing is offered.
  await page.keyboard.press('g');
  await page.keyboard.press('g');
  expect(await state<string>(page, 's.ui.mode')).toBe('graph');
  await expect(coach).toHaveCount(0);

  // The Music panel: the mark points into the panel, and its Next button does not close the panel.
  await page.getByTestId('music').click();
  await expect(coach).toHaveAttribute('data-chapter', 'music');
  await expect(coach).toContainText('Load a track in Music');
  await page.getByTestId('coach-next').click();
  await expect(coach).toContainText('Set the tempo');
  await expect(page.getByTestId('music-panel')).toBeVisible();
  await page.getByTestId('coach-stop').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('music-panel')).toHaveCount(0);

  // More > Tips: what was seen, and the switch.
  await openTips(page);
  await expect(page.getByTestId('chapter-curves')).toContainText('seen');
  await expect(page.getByTestId('chapter-music')).toContainText('seen');
  await expect(page.getByTestId('chapter-morph')).not.toContainText('seen');
  const sw = page.getByTestId('dlg-tips').getByRole('checkbox');
  await expect(sw).toBeChecked();
  await sw.uncheck();
  await page.keyboard.press('Escape');
  // Off: the Morph panel opens without its chapter.
  await page.getByTestId('morph').click();
  await expect(page.getByTestId('morph-panel')).toBeVisible();
  await expect(coach).toHaveCount(0);
  await page.keyboard.press('Escape');

  // Both are remembered in this browser.
  await page.reload();
  await ready(page);
  await expect(page.getByTestId('dlg-welcome')).toHaveCount(0);
  await openTips(page);
  await expect(page.getByTestId('dlg-tips').getByRole('checkbox')).not.toBeChecked();
  await expect(page.getByTestId('chapter-curves')).toContainText('seen');
  await expect(page.getByTestId('chapter-morph')).not.toContainText('seen');

  // A chapter started by hand runs even with the tips off. Its marks give way to a dialog and come back after it.
  await page.getByTestId('chapter-start-chaotica').click();
  await expect(coach).toContainText('More › Connect Chaotica');
  await page.getByTestId('more').click();
  await page.getByTestId('menu-connect').click();
  await expect(page.getByTestId('dlg-connect')).toBeVisible();
  await expect(coach).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(coach).toContainText('More › Calibrate');
  await page.getByTestId('coach-next').click();
  await expect(coach).toContainText('More › Update base from Chaotica');
  await expect(page.getByTestId('coach-next')).toHaveText('Done');
  await page.getByTestId('coach-next').click();
  await expect(coach).toHaveCount(0);
});
