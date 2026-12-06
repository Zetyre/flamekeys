/**
 * The calibration page (spec 10) from end to end, with frames drawn here in place of Chaotica's render: frames that
 * follow the working tension model switch native tension-1 knots on; frames that show no wrap leave the wrap
 * notice in place. What Chaotica really does is only known after Cristian's renders.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { CAL, CalKind, QUANTITIES, expected, project } from '../src/core/calibrate';

function png(w: number, h: number, rgba: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) Buffer.from(rgba.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** The 60 frames Chaotica would render of a calibration file if it followed `model`. */
function frames(kind: CalKind, model: string, dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  const n = CAL.length * CAL.fps;
  const times = Array.from({ length: n }, (_, k) => k / CAL.fps);
  const s = Object.fromEntries(QUANTITIES.map((q) => [q, expected(kind, model, q, times)]));
  const w = CAL.size;
  const out: string[] = [];
  for (let k = 0; k < n; k++) {
    const cam = { x: s['pos.x'][k], y: s['pos.y'][k], rotate: s.rotate[k], sensor: s.sensor_width[k] };
    const px = new Uint8Array(w * w * 4);
    for (let i = 3; i < px.length; i += 4) px[i] = 255;
    [CAL.red, CAL.blue].forEach((b, which) => {
      const [cx, cy] = project(cam, b, w, w);
      const sigma = (CAL.spread * 0.6 * (w + 8)) / cam.sensor;
      const r = Math.ceil(4 * sigma);
      for (let y = Math.max(0, Math.floor(cy - r)); y < Math.min(w, cy + r); y++) for (let x = Math.max(0, Math.floor(cx - r)); x < Math.min(w, cx + r); x++) {
        const o = (y * w + x) * 4 + (which ? 2 : 0);
        px[o] = Math.min(255, px[o] + 250 * Math.exp(-((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2) / (2 * sigma * sigma)));
      }
    });
    const file = join(dir, `frame_${String(k).padStart(4, '0')}.png`);
    writeFileSync(file, png(w, w, px));
    out.push(file);
  }
  return out;
}

const state = <T,>(page: Page, expr: string) => page.evaluate(`(() => { const s = window.__flamekeys.store.get(); return ${expr}; })()`) as Promise<T>;

test('calibration: frames are read, compared with the candidate laws, and the result switches the compiler', async ({ page }) => {
  const base = join(process.cwd(), 'test-results', 'calibration');
  const a = frames('A', 'working', join(base, 'A'));
  const b = frames('B', 'none', join(base, 'B'));

  await page.goto('/?fresh');
  await page.waitForFunction('!!window.__flamekeys');
  expect(await state<boolean>(page, 's.project.settings.tension1')).toBe(false);
  await page.getByTestId('more').click();
  await page.getByTestId('menu-calibrate').click();
  await expect(page.getByTestId('dlg-calibrate')).toBeVisible();

  // Too few pictures: said plainly, nothing changes.
  let chooser = page.waitForEvent('filechooser');
  await page.getByTestId('cal-frames-A').click();
  await (await chooser).setFiles(a.slice(0, 12));
  await expect(page.getByTestId('cal-error-A')).toContainText('Only 12 pictures');

  chooser = page.waitForEvent('filechooser');
  await page.getByTestId('cal-frames-A').click();
  await (await chooser).setFiles(a);
  await expect(page.getByTestId('cal-verdict-A')).toContainText('Confirmed', { timeout: 30_000 });
  expect(await state<boolean>(page, 's.project.settings.tension1')).toBe(true);
  await expect(page.getByTestId('cal-effect')).toContainText('straight segments (tension 1) with far fewer knots');

  // File B drawn without any wrap: Flamekeys' wrap model is not confirmed and the notice stays.
  chooser = page.waitForEvent('filechooser');
  await page.getByTestId('cal-frames-B').click();
  await (await chooser).setFiles(b);
  await expect(page.getByTestId('cal-verdict-B')).toContainText('Different', { timeout: 30_000 });
  expect(await state<boolean>(page, 's.project.settings.wrapMeasured')).toBe(false);

  // Forgetting the result switches it all back.
  await page.getByRole('button', { name: 'Forget' }).click();
  expect(await state<boolean>(page, 's.project.settings.tension1')).toBe(false);
});
