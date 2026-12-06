/**
 * The calibration result in this browser (spec 10): read at start, applied to the open project and to every
 * project opened later. Reading the rendered frames happens here too, because it needs the browser's decoder.
 */
import { CAL, Calibration, CalKind, CalResult, Camera, cameraFrom, centroids, compare, tensionConfirmed, wrapConfirmed } from '../core/calibrate';
import type { Project } from '../core/project';
import { idbDelete, idbGet, idbSet } from './persist';
import { store } from './store';

let current: Calibration | null = null;
export const getCalibration = (): Calibration | null => current;

/** A project with the settings the calibration confirmed (the same object when nothing changes). */
export function calibrated(p: Project): Project {
  const tension1 = tensionConfirmed(current);
  const wrapMeasured = wrapConfirmed(current);
  if (p.settings.tension1 === tension1 && p.settings.wrapMeasured === wrapMeasured) return p;
  return { ...p, settings: { ...p.settings, tension1, wrapMeasured } };
}

export async function startCalibration(): Promise<void> {
  const kept = await idbGet<Calibration>('settings', 'calibration');
  if (kept && kept.format === 'flamekeys-calibration') current = kept;
}

/**
 * Make the open project follow this browser's calibration. Not an undo step: undoing an edit must never bring
 * back tension-1 knots that the calibration no longer stands behind (so this also runs after undo and redo).
 */
export function syncCalibration(): void {
  const s = store.get();
  const next = calibrated(s.project);
  if (next !== s.project) store.set({ project: next, saved: s.saved === s.project ? next : s.saved });
}

/** Keep a result (or forget it with null) and switch the open project over. */
export function setCalibration(c: Calibration | null): void {
  current = c;
  if (c) void idbSet('settings', 'calibration', c); else void idbDelete('settings', 'calibration');
  syncCalibration();
}

export function parseCalibration(text: string): Calibration {
  const c = JSON.parse(text) as Calibration;
  const ok = (r: CalResult | null) => r === null || (typeof r === 'object' && Array.isArray(r.quantities) && ['confirmed', 'other', 'unclear'].includes(r.verdict));
  if (!c || c.format !== 'flamekeys-calibration' || c.version !== 1 || !ok(c.A ?? null) || !ok(c.B ?? null)) throw new Error('This is not a Flamekeys calibration result.');
  return { format: 'flamekeys-calibration', version: 1, chaotica: String(c.chaotica ?? ''), date: String(c.date ?? ''), A: c.A ?? null, B: c.B ?? null };
}

const byNumber = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** Read the rendered frames of one calibration file, in the order of their names, and compare with the laws. */
export async function readFrames(kind: CalKind, files: File[], progress?: (done: number, of: number) => void): Promise<CalResult> {
  const want = CAL.length * CAL.fps;
  const frames = files.filter((f) => /\.(png|jpe?g|bmp|webp)$/i.test(f.name)).sort((a, b) => byNumber.compare(a.name, b.name));
  if (frames.length < want) throw new Error(`${frames.length ? `Only ${frames.length} pictures` : 'No pictures'} here: the render of file ${kind} is ${want} frames (PNG or JPEG; EXR cannot be read in the browser).`);
  // A render of 61 frames includes the frame at the very end; the comparison uses the first 60.
  if (frames.length > want + 1) throw new Error(`${frames.length} pictures here: the render of file ${kind} is ${want} frames. Choose the folder that holds only that render.`);
  const cams: Camera[] = [];
  const canvas = document.createElement('canvas');
  const c2d = canvas.getContext('2d', { willReadFrequently: true })!;
  for (let k = 0; k < want; k++) {
    const bmp = await createImageBitmap(frames[k]);
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    c2d.fillStyle = '#000';
    c2d.fillRect(0, 0, bmp.width, bmp.height);
    c2d.drawImage(bmp, 0, 0);
    bmp.close();
    const blobs = centroids(c2d.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
    if (!blobs) throw new Error(`${frames[k].name}: the red and the blue blob were not both found. Is this the render of file ${kind}?`);
    cams.push(cameraFrom(blobs, canvas.width, canvas.height));
    progress?.(k + 1, want);
  }
  return compare(kind, cams);
}
