/**
 * The calibration kit (spec 10; reference, section 7): two files that the user renders in Chaotica, and the
 * reading of the rendered frames. The world is two Gaussian blobs on black, one red and one blue; their centroids
 * give the camera's position, their distance gives sensor_width, the angle of the line between them gives rotate.
 * Each keyed quantity is then compared with every candidate law.
 *
 * File A: tension 0, 0.5 and 1 on interior and end knots. File B: tension 0 with "Wrap animation" on.
 * File A keys sensor_width with tension 1 on every knot, the pattern the compiler writes once A is confirmed.
 * Both hold every value still for a stretch, which gives the noise of the measurement itself.
 */
import { evalPrepared, prepare } from './law';
import type { SynthCurve, SynthFlame } from './synth';

export type CalKind = 'A' | 'B';
export type Quantity = 'pos.x' | 'pos.y' | 'rotate' | 'sensor_width';
export const QUANTITIES: Quantity[] = ['pos.x', 'pos.y', 'rotate', 'sensor_width'];

export const CAL = {
  length: 6, fps: 10, size: 256,
  /** World positions of the red and the blue blob. */
  red: [-0.9, -0.2] as [number, number], blue: [0.9, 0.2] as [number, number],
  spread: 0.12,
};
/** Chaotica draws sensor_width across (image width + 8) pixels (reference, trap 10). */
const EDGE = 8;

interface Keyed { knots: number[]; values: number[]; back: number[]; forw: number[] }

const KA = [0, 0.8, 1.5, 2.1, 2.7, 3.3, 4.6, 6];
const KB = [0.4, 1.3, 2, 2.6, 3.2, 3.8, 5.2];
const ZEROS = [0, 0, 0, 0, 0, 0, 0];
const ONES = [1, 1, 1, 1, 1, 1, 1, 1];
const POS_T = { back: [0, 0.5, 0, 0, 0, 0, 1, 0.5], forw: [1, 0.5, 0, 0, 0, 1, 0, 0] };

const CURVES: Record<CalKind, Record<Quantity, Keyed>> = {
  A: {
    // Four equal knots in the middle: every candidate law holds still from 2.1 to 2.7 s. The first and the last
    // segment move, so the tension of the two end knots shows. sensor_width carries tension 1 on every knot,
    // which is exactly what the compiler writes once this file is confirmed.
    'pos.x': { knots: KA, values: [0.3, -0.2, 0.1, 0.1, 0.1, 0.1, 0.35, -0.15], ...POS_T },
    'pos.y': { knots: KA, values: [-0.25, 0.2, 0, 0, 0, 0, -0.2, 0.25], ...POS_T },
    rotate: { knots: KA, values: [25, -20, 10, 10, 10, 10, 35, -5], back: [0, 1, 0.5, 0, 0, 0.5, 0.5, 1], forw: [0.5, 0, 0.5, 0, 0, 1, 0.5, 0] },
    sensor_width: { knots: KA, values: [4, 5.5, 4.6, 4.6, 4.6, 4.6, 3.7, 5], back: ONES, forw: ONES },
  },
  B: {
    // Four equal knots in the middle: every candidate law holds still from 2.6 to 3.2 s.
    'pos.x': { knots: KB, values: [0.3, -0.2, 0.1, 0.1, 0.1, 0.1, -0.3], back: ZEROS, forw: ZEROS },
    'pos.y': { knots: KB, values: [-0.2, 0.25, 0, 0, 0, 0, 0.3], back: ZEROS, forw: ZEROS },
    rotate: { knots: KB, values: [30, -15, 10, 10, 10, 10, -30], back: ZEROS, forw: ZEROS },
    sensor_width: { knots: KB, values: [4, 5.5, 4.6, 4.6, 4.6, 4.6, 3.8], back: ZEROS, forw: ZEROS },
  },
};
/** The stretch of each file where nothing moves, in seconds. */
const STILL: Record<CalKind, [number, number]> = { A: [2.1, 2.7], B: [2.6, 3.2] };

export interface CalModel { id: string; name: string; expected: boolean }
/** The candidate laws. The first of each list is the model Flamekeys works with. */
export const MODELS: Record<CalKind, CalModel[]> = {
  A: [
    { id: 'working', name: 'Tension blends the tangent towards the slope of its own segment', expected: true },
    { id: 'ignored', name: 'Tension has no effect', expected: false },
    { id: 'cardinal', name: 'Tension shrinks the tangent towards zero', expected: false },
  ],
  B: [
    { id: 'wrap', name: 'The curve repeats every animation length, smooth across the seam', expected: true },
    { id: 'none', name: 'Wrap has no effect on the curve', expected: false },
  ],
};

/** Hermite with tangents (1 - tension) x smooth: the one candidate the law module does not know. */
function cardinal(c: Keyed, t: number): number {
  const { knots: kn, values: v } = c;
  const n = kn.length;
  const slope = (i: number) => (v[i + 1] - v[i]) / (kn[i + 1] - kn[i]);
  const smooth = (i: number) => (i > 0 && i < n - 1 ? (slope(i - 1) + slope(i)) / 2 : 0);
  let i = 0;
  while (i < n - 2 && t >= kn[i + 1]) i++;
  const h = kn[i + 1] - kn[i];
  const u = Math.min(1, Math.max(0, (t - kn[i]) / h));
  const m0 = (1 - c.forw[i]) * smooth(i);
  const m1 = (1 - c.back[i + 1]) * smooth(i + 1);
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * v[i] + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * v[i + 1] + (u3 - u2) * h * m1;
}

/** What a candidate law says a keyed quantity is at each time. */
export function expected(kind: CalKind, model: string, q: Quantity, times: ArrayLike<number>): number[] {
  const c = CURVES[kind][q];
  const out: number[] = [];
  if (model === 'cardinal') { for (let k = 0; k < times.length; k++) out.push(cardinal(c, times[k])); return out; }
  const base = { knots: c.knots, values: c.values, comps: 1 };
  const zeros = c.knots.map(() => 0);
  const p = prepare(
    model === 'working' ? { ...base, back: c.back, forw: c.forw }
      : model === 'wrap' ? { ...base, back: zeros, forw: zeros, wrapPeriod: CAL.length }
        : { ...base, back: zeros, forw: zeros });
  for (let k = 0; k < times.length; k++) out.push(evalPrepared(p, times[k], 0));
  return out;
}

/** The calibration world, written for Flamekeys: nothing in it comes from Chaotica or from anyone's flames. */
export function calibrationFlame(kind: CalKind): SynthFlame {
  const c = CURVES[kind];
  const curve = (q: Quantity): SynthCurve => ({ knots: c[q].knots, values: c[q].values, back: c[q].back, forw: c[q].forw });
  const blob = (at: [number, number], paletteIndex: number) => ({
    sum: [{ name: 'gaussian_blur', params: { gaussian_blur: CAL.spread } }],
    post: { offset: at }, paletteIndex, blendSpeed: 1,
  });
  return {
    name: `flamekeys_calibration_${kind}`, width: CAL.size, height: CAL.size,
    camera: {
      pos: { knots: c['pos.x'].knots, values: c['pos.x'].knots.flatMap((_, i) => [c['pos.x'].values[i], c['pos.y'].values[i]]), back: c['pos.x'].back, forw: c['pos.x'].forw },
      rotate: curve('rotate'), sensorWidth: curve('sensor_width'),
    },
    iterators: [blob(CAL.red, 0.1), blob(CAL.blue, 0.9)],
    palette: [[0, 1, 0.08, 0.02], [0.45, 1, 0.08, 0.02], [0.55, 0.02, 0.08, 1], [1, 0.02, 0.08, 1]],
    anim: { length: CAL.length, fps: CAL.fps, exposureTime: 0, wrap: kind === 'B' },
  };
}

// ---------------------------------------------------------------- reading a frame

export interface Camera { x: number; y: number; rotate: number; sensor: number }
export interface Blobs { red: [number, number]; blue: [number, number] }

/** Where a world point lands in the picture, in pixels (reference, traps 10 and 11). */
export function project(cam: Camera, pt: [number, number], w: number, h: number): [number, number] {
  const r = (cam.rotate * Math.PI) / 180;
  const qx = pt[0] - cam.x;
  const qy = pt[1] + cam.y;
  const k = (w + EDGE) / cam.sensor;
  return [w / 2 + (qx * Math.cos(r) - qy * Math.sin(r)) * k, h / 2 + (qx * Math.sin(r) + qy * Math.cos(r)) * k];
}

/** The camera that puts the two blobs where they were found. */
export function cameraFrom(b: Blobs, w: number, h: number): Camera {
  const wx = CAL.blue[0] - CAL.red[0];
  const wy = CAL.blue[1] - CAL.red[1];
  const ix = b.blue[0] - b.red[0];
  const iy = b.blue[1] - b.red[1];
  const k = Math.hypot(ix, iy) / Math.hypot(wx, wy);
  const r = Math.atan2(iy, ix) - Math.atan2(wy, wx);
  // The middle of the two blobs, turned back into camera space.
  const mx = ((b.red[0] + b.blue[0]) / 2 - w / 2) / k;
  const my = ((b.red[1] + b.blue[1]) / 2 - h / 2) / k;
  const qx = mx * Math.cos(r) + my * Math.sin(r);
  const qy = -mx * Math.sin(r) + my * Math.cos(r);
  return { x: (CAL.red[0] + CAL.blue[0]) / 2 - qx, y: qy - (CAL.red[1] + CAL.blue[1]) / 2, rotate: (r * 180) / Math.PI, sensor: (w + EDGE) / k };
}

/** The centroids of the red and the blue blob in an RGBA frame; null when one of them is not in the picture. */
export function centroids(rgba: ArrayLike<number>, w: number, h: number): Blobs | null {
  const sum = [0, 0, 0, 0, 0, 0];
  const FLOOR = 12;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const d = rgba[o] - rgba[o + 2];
      if (d > FLOOR) { sum[0] += d; sum[1] += d * (x + 0.5); sum[2] += d * (y + 0.5); }
      else if (d < -FLOOR) { sum[3] -= d; sum[4] -= d * (x + 0.5); sum[5] -= d * (y + 0.5); }
    }
  }
  // Less than a dozen fully lit pixels of either colour is not a blob.
  if (sum[0] < 3000 || sum[3] < 3000) return null;
  return { red: [sum[1] / sum[0], sum[2] / sum[0]], blue: [sum[4] / sum[3], sum[5] / sum[3]] };
}

// ---------------------------------------------------------------- comparing with the candidate laws

export interface ModelFit { model: string; rms: number }
export interface QuantityResult { quantity: Quantity; unit: string; noise: number; limit: number; fits: ModelFit[] }
export interface CalResult {
  kind: CalKind;
  frames: number;
  quantities: QuantityResult[];
  /** The candidate with the smallest error over all quantities. */
  best: string;
  /** confirmed: the working model fits within the noise and the others do not. other: another candidate does. */
  verdict: 'confirmed' | 'other' | 'unclear';
  reason: string;
}

const UNIT: Record<Quantity, string> = { 'pos.x': 'world units', 'pos.y': 'world units', rotate: 'degrees', sensor_width: 'world units' };
/** What the reading cannot do better than, whatever the render: about a twentieth of a pixel at 256 px. */
const FLOOR: Record<Quantity, number> = { 'pos.x': 0.004, 'pos.y': 0.004, rotate: 0.15, sensor_width: 0.012 };

const rms = (a: number[]) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / Math.max(1, a.length));

/**
 * The error of a candidate after the one correction the reading is allowed: an offset for an angle and a position,
 * a gain for a size (the picture scale and the blobs' true centres are known only so well).
 */
function residual(q: Quantity, measured: number[], want: number[]): number {
  const n = measured.length;
  if (q === 'sensor_width') {
    const g = measured.reduce((s, m, i) => s + m * want[i], 0) / want.reduce((s, x) => s + x * x, 0);
    return rms(measured.map((m, i) => m - g * want[i]));
  }
  const off = measured.reduce((s, m, i) => s + m - want[i], 0) / n;
  return rms(measured.map((m, i) => m - want[i] - off));
}

/** Compare the cameras read from the frames (one per frame, in order) with every candidate law. */
export function compare(kind: CalKind, cams: Camera[]): CalResult {
  const n = cams.length;
  const times = cams.map((_, k) => k / CAL.fps);
  // Angles come back within one turn: continue each from the one before.
  const rot: number[] = [];
  for (let k = 0; k < n; k++) {
    let r = cams[k].rotate;
    if (k) r -= 360 * Math.round((r - rot[k - 1]) / 360);
    rot.push(r);
  }
  const series: Record<Quantity, number[]> = { 'pos.x': cams.map((c) => c.x), 'pos.y': cams.map((c) => c.y), rotate: rot, sensor_width: cams.map((c) => c.sensor) };
  const [s0, s1] = STILL[kind];
  const still = times.map((t, k) => (t >= s0 - 1e-9 && t <= s1 + 1e-9 ? k : -1)).filter((k) => k >= 0);
  const models = MODELS[kind];
  const quantities = QUANTITIES.map((q): QuantityResult => {
    const m = series[q];
    const mean = still.reduce((s, k) => s + m[k], 0) / Math.max(1, still.length);
    const noise = rms(still.map((k) => m[k] - mean));
    return { quantity: q, unit: UNIT[q], noise, limit: Math.max(3 * noise, FLOOR[q]), fits: models.map((md) => ({ model: md.id, rms: residual(q, m, expected(kind, md.id, q, times)) })) };
  });
  // In units of each quantity's limit, so an angle and a position weigh the same.
  const score = (id: string) => rms(quantities.map((q) => q.fits.find((f) => f.model === id)!.rms / q.limit));
  const fitsAll = (id: string) => quantities.every((q) => q.fits.find((f) => f.model === id)!.rms <= q.limit);
  const ranked = models.slice().sort((a, b) => score(a.id) - score(b.id));
  const best = ranked[0];
  // The closest rival: one that also fits, or else the next by score. Every other candidate must be clearly worse.
  const rivals = ranked.slice(1);
  const second = rivals.find((m) => fitsAll(m.id)) ?? rivals[0];
  const clear = rivals.every((m) => score(m.id) >= 2 * score(best.id) && !fitsAll(m.id));
  const nameOf = (md: CalModel) => md.name.charAt(0).toLowerCase() + md.name.slice(1);
  let verdict: CalResult['verdict'] = 'unclear';
  let reason: string;
  if (!fitsAll(best.id)) reason = `No candidate fits these frames within the noise (the closest: ${nameOf(best)}). Check that the frames are the unmodified render of file ${kind}, ${CAL.size} px, all ${CAL.length * CAL.fps} of them.`;
  else if (!clear) reason = `These frames cannot tell the candidates apart: "${nameOf(best)}" fits, and so does "${nameOf(second)}".`;
  else if (best.expected) { verdict = 'confirmed'; reason = `Chaotica does what Flamekeys assumes: ${nameOf(best)}.`; }
  else { verdict = 'other'; reason = `Chaotica does not do what Flamekeys assumes. The frames fit: ${nameOf(best)}.`; }
  return { kind, frames: n, quantities, best: best.id, verdict, reason };
}

/** What is kept in the browser and can be shared as a small JSON file. */
export interface Calibration {
  format: 'flamekeys-calibration';
  version: 1;
  /** As typed by the user (Help > About in Chaotica). */
  chaotica: string;
  date: string;
  A: CalResult | null;
  B: CalResult | null;
}

export const tensionConfirmed = (c: Calibration | null): boolean => c?.A?.verdict === 'confirmed';
export const wrapConfirmed = (c: Calibration | null): boolean => c?.B?.verdict === 'confirmed';
