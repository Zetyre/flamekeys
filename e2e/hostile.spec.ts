/** Hostile files in the running editor: names are text, damaged projects are refused, and a bad session never locks the app. */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

const ready = (page: Page) => page.waitForFunction('!!window.__flamekeys');
const drop = (page: Page, name: string, text: string) => page.evaluate(([n, t]) => (window as unknown as { __flamekeys: { actions: { openFile(f: File): Promise<void> } } }).__flamekeys.actions.openFile(new File([t], n)), [name, text]);
const project = () => JSON.parse(readFileSync('examples/iris.flamekeys', 'utf8')) as Record<string, unknown> & { markers: unknown[] };

test('markup in names stays text everywhere', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/?fresh');
  await ready(page);
  const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
  const p = project();
  await drop(page, `${evil}.flamekeys`, JSON.stringify({ ...p, name: evil, markers: [{ id: 'm', t: 1, name: evil, color: 'red;background:url(//evil.example)' }] }));
  await expect(page.locator('body')).toContainText('<img src=x');
  await page.waitForTimeout(500);
  expect(await page.evaluate('window.__pwned')).toBeUndefined();
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  await drop(page, `${evil}.chaos`, 'not xml');
  await expect(page.getByRole('dialog')).toContainText(/Could not open|damaged/);
  expect(await page.evaluate('window.__pwned')).toBeUndefined();
  expect(errors).toEqual([]);
});

test('a damaged project is refused with a message, and the open one stays', async ({ page }) => {
  await page.goto('/?fresh');
  await ready(page);
  await drop(page, 'broken.flamekeys', JSON.stringify({ ...project(), tracks: 'x' }));
  await expect(page.getByRole('dialog')).toContainText('its tracks are not a list');
  expect(await page.evaluate('window.__flamekeys.store.get().project.name')).toBe('Ember wheel');
});

test('a session that cannot be drawn offers a way out', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  // The stored interface state is damaged, not the project: only drawing it fails.
  await page.evaluate((text) => new Promise<void>((resolve, reject) => {
    const r = indexedDB.open('flamekeys', 1);
    r.onsuccess = () => { const tx = r.result.transaction('session', 'readwrite'); tx.objectStore('session').put({ project: text, ui: { selectedChannels: 5, sizes: null, view: null }, savedAt: 1 }, 'current'); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); };
  }), JSON.stringify(project()));
  await page.goto('/?r=1');
  await expect(page.getByTestId('dlg-crash')).toBeVisible();
  await page.getByTestId('crash-clean').click();
  await expect(page.getByTestId('timeline')).toBeVisible();
  await expect(page.getByTestId('dlg-crash')).toHaveCount(0);
});
