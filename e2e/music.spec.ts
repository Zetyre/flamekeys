/**
 * Music (spec 7; the audio part of acceptance 8): load a WAV made for this test, set the tempo, snap a key to a
 * beat, play with the sound locked to the playhead, import MIDI notes as markers.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { encodeWav } from '../src/core/audio';

const SR = 22050;
const BPM = 128;
const FIRST = 0.2;

function clickTrack(seconds: number): Uint8Array {
  const x = new Float32Array(SR * seconds);
  for (let t = FIRST; t < seconds - 0.1; t += 60 / BPM) {
    const i0 = Math.round(t * SR);
    for (let i = 0; i < SR * 0.08 && i0 + i < x.length; i++) x[i0 + i] += 0.8 * Math.exp(-i / (SR * 0.015)) * Math.sin((2 * Math.PI * 90 * i) / SR);
  }
  return encodeWav(x, SR);
}

/** A one-track MIDI file: four quarter notes at 120 BPM. */
function midiFile(): Uint8Array {
  const chunk = (id: string, body: number[]) => [...id].map((c) => c.charCodeAt(0)).concat([0, 0, (body.length >> 8) & 255, body.length & 255], body);
  const notes: number[] = [];
  for (let i = 0; i < 4; i++) notes.push(i ? 48 : 0, 0x90, 36, 100, 48, 0x80, 36, 0);
  return new Uint8Array([...chunk('MThd', [0, 0, 0, 1, 0, 96]), ...chunk('MTrk', [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, ...notes, 0, 0xff, 0x2f, 0])]);
}

const state = <T>(page: Page, f: string): Promise<T> => page.evaluate(`(() => { const fk = window.__flamekeys; const s = fk.store.get(); return ${f}; })()`) as Promise<T>;

test('music: load a WAV, set the tempo, snap a key to a beat, play in sync', async ({ page }) => {
  const dir = join(process.cwd(), 'test-results', 'music-data');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'click128.wav'), clickTrack(10));
  writeFileSync(join(dir, 'kick.mid'), midiFile());

  await page.goto('/?fresh');
  await page.waitForFunction('!!window.__flamekeys && !!window.__flamekeys.sound');

  // Load the music through the panel.
  await page.getByTestId('music').click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('load-music').click();
  await (await chooser).setFiles(join(dir, 'click128.wav'));
  await expect(page.getByTestId('music-file')).toContainText('click128.wav');
  expect(await state<number>(page, 's.project.audio.duration')).toBeCloseTo(10, 2);
  expect(await state<boolean>(page, 'fk.sound().linked')).toBe(true);

  // The length follows the music in one click.
  await page.getByTestId('length-from-music').click();
  expect(await state<number>(page, 's.project.settings.length')).toBe(10);

  // Tempo: the estimate is a suggestion until it is used.
  await page.getByTestId('estimate').click();
  await expect(page.getByTestId('tempo-guess')).toContainText('128 BPM');
  expect(await state<number>(page, 's.project.tempo.bpm')).toBe(120);
  // Typed by hand.
  await page.getByTestId('bpm').click();
  await page.keyboard.type('128');
  await page.keyboard.press('Enter');
  expect(await state<number>(page, 's.project.tempo.bpm')).toBe(128);
  await page.getByTestId('use-guess').click();
  const offset = await state<number>(page, 's.project.tempo.offset');
  expect(Math.abs(offset - FIRST)).toBeLessThan(0.03);
  await page.getByText('Snap to beats and show them on the ruler').click();
  await page.keyboard.press('Escape');

  // Drag the key at 4 s towards the beat after it: it lands on the beat exactly.
  const beat = 60 / BPM;
  const target = offset + Math.ceil((4.3 - offset) / beat) * beat;
  const canvas = page.getByTestId('timeline');
  const box = (await canvas.boundingBox())!;
  const row = (await page.locator('[data-row="iterators[0].pre.offset.x"]').boundingBox())!;
  const view = await state<{ t0: number; t1: number }>(page, 's.ui.view');
  const xOf = (t: number) => box.x + ((t - view.t0) / (view.t1 - view.t0)) * box.width;
  const y = row.y + row.height / 2;
  await page.mouse.move(xOf(4), y);
  await page.mouse.down();
  await page.mouse.move(xOf(4.2), y, { steps: 4 });
  await page.mouse.move(xOf(target) + 3, y, { steps: 4 });
  await page.mouse.up();
  const keys = await state<number[]>(page, "s.project.tracks.find((t) => t.channel === 'iterators[0].pre.offset.x').keys.map((k) => k.t)");
  expect(keys.some((t) => Math.abs(t - target) < 1e-9)).toBe(true);
  expect(keys.some((t) => Math.abs(t - 4) < 1e-9)).toBe(false);

  // Playback: the sound runs and the playhead is where the sound is.
  await page.keyboard.press('Home');
  await page.keyboard.press('Space');
  await page.waitForTimeout(1200);
  const live = await state<{ running: boolean; position: number; playhead: number }>(page, '({ ...fk.sound(), playhead: s.ui.playhead })');
  expect(live.running).toBe(true);
  // The playhead is set from the sound's clock on every frame; frames are slow here (WebGL runs in software), so it may be one frame behind.
  expect(live.playhead).toBeGreaterThan(0.8);
  expect(live.playhead).toBeLessThan(1.8);
  expect(Math.abs(live.position - live.playhead)).toBeLessThan(0.2);
  await page.keyboard.press('Space');
  expect(await state<boolean>(page, 'fk.sound().running')).toBe(false);

  // Onsets become markers, and MIDI notes too.
  await page.getByTestId('music').click();
  await page.getByTestId('onset-markers').click();
  const onsets = await state<number[]>(page, "s.project.markers.filter((m) => m.from === 'onsets').map((m) => m.t)");
  expect(onsets.length).toBeGreaterThanOrEqual(19);
  expect(Math.abs(onsets[0] - FIRST)).toBeLessThan(0.03);
  const midi = page.waitForEvent('filechooser');
  await page.getByTestId('import-midi').click();
  await (await midi).setFiles(join(dir, 'kick.mid'));
  await expect(page.getByTestId('dlg-midi')).toContainText('4 notes');
  // A parameter is selected, so keys are offered first: here the notes become markers.
  await page.getByTestId('dlg-midi').getByText('Markers', { exact: true }).click();
  await page.getByTestId('midi-import').click();
  const fromMidi = await state<number[]>(page, "s.project.markers.filter((m) => m.from === 'midi').map((m) => m.t)");
  expect(fromMidi).toEqual([0, 0.5, 1, 1.5]);
});
