/**
 * Morph (spec 4.4, acceptance 9): a state that fits is added with its repairs reported and the morph plays and
 * exports; a state whose chain differs is refused with the reason and nothing changes.
 */
import { expect, test, type Page } from '@playwright/test';

const state = <T,>(page: Page, expr: string) =>
  page.evaluate(`(() => { const fk = window.__flamekeys; const s = fk.store.get(); return ${expr}; })()`) as Promise<T>;

test('a second flame becomes a state; a chain mismatch is refused', async ({ page }) => {
  // The export is caught in the page: nothing is written outside the project folder.
  await page.addInitScript(() => { HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) { const w = window as unknown as { __dl?: string[] }; (w.__dl = w.__dl || []).push(this.download); }; });
  await page.goto('/?fresh');
  await page.waitForFunction(() => !!(window as unknown as { __flamekeys?: unknown }).__flamekeys);
  const source0 = await state<number>(page, 's.project.source.length');

  // The third example has a post chain the first flame lacks: refused, with the reason, and nothing changes.
  await page.getByTestId('morph').click();
  await page.getByTestId('add-example-state').selectOption({ label: 'Tide pool' });
  await expect(page.getByTestId('state-refused')).toContainText('was not added');
  await expect(page.getByTestId('state-refused')).toContainText('post transform chain differs');
  expect(await state<number>(page, 's.project.states.length')).toBe(0);
  expect(await state<number>(page, 's.project.source.length')).toBe(source0);
  expect(await state<number>(page, 's.past.length')).toBe(0);

  // The second example fits after repairs (summed variations added at weight 0), which the report lists.
  await page.getByTestId('add-example-state').selectOption({ label: 'Glass fern' });
  await expect(page.getByTestId('state-report')).toContainText('at weight 0');
  await expect(page.getByTestId('state-report')).toContainText("first flame's palette");
  expect(await state<[number, boolean][]>(page, "s.project.stateKeys.map((k) => [k.t, k.state === 'base'])")).toEqual([[0, true], [8, false]]);

  // The picture is the first flame at the first key and the state at the last: a parameter the two disagree on.
  const at = (t: number) => state<number>(page, `fk.debug.valueAt('iterators[0].pre.x_axis_length', ${t})`);
  const v0 = await at(0);
  const v8 = await at(8);
  expect(v0).not.toBeCloseTo(v8, 3);

  // "Key here" for the first flame at 6 s: the morph goes there and back.
  await page.evaluate(() => (window as unknown as { __flamekeys: { actions: { setPlayhead(t: number): void } } }).__flamekeys.actions.setPlayhead(6));
  await page.getByTestId('state-key-here-base').click();
  expect(await state<number>(page, 's.project.stateKeys.length')).toBe(3);

  // It exports without problems, and one undo per step takes it all back.
  await page.keyboard.press('Escape');
  await page.getByTestId('export').click();
  await expect(page.getByTestId('dlg-exported')).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __dl?: string[] }).__dl)).toEqual(['Ember wheel.chaos']);
  expect(await state<number>(page, 's.problems.length')).toBe(0);
  await page.keyboard.press('Escape');
  await page.getByTestId('undo').click();
  await page.getByTestId('undo').click();
  expect(await state<number>(page, 's.project.states.length')).toBe(0);
  expect(await state<number>(page, 's.project.source.length')).toBe(source0);
});
