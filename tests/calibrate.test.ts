import { describe, expect, it } from 'vitest';
import { CAL, CalKind, Camera, MODELS, QUANTITIES, calibrationFlame, cameraFrom, centroids, compare, expected, project } from '../src/core/calibrate';
import { openFlame } from '../src/core/chaos';
import { channelValue, makeCtx } from '../src/core/eval';
import { newProject } from '../src/core/project';
import { synthChaos } from '../src/core/synth';

/** A small seeded generator (mulberry32) so the noise is the same on every run. */
function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { u, gauss: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}

const times = Array.from({ length: CAL.length * CAL.fps }, (_, k) => k / CAL.fps);

/** The cameras a render would give if Chaotica followed `model`, read with the given noise in pixels. */
function cameras(kind: CalKind, model: string, noisePx: number, seed = 1): Camera[] {
  const r = rng(seed);
  const series = Object.fromEntries(QUANTITIES.map((q) => [q, expected(kind, model, q, times)]));
  return times.map((_, k) => {
    const cam: Camera = { x: series['pos.x'][k], y: series['pos.y'][k], rotate: series.rotate[k], sensor: series.sensor_width[k] };
    const jitter = (p: [number, number]): [number, number] => [p[0] + noisePx * r.gauss(), p[1] + noisePx * r.gauss()];
    return cameraFrom({ red: jitter(project(cam, CAL.red, CAL.size, CAL.size)), blue: jitter(project(cam, CAL.blue, CAL.size, CAL.size)) }, CAL.size, CAL.size);
  });
}

describe('calibration: reading a frame', () => {
  it('the camera read from two blob centres is the camera that put them there', () => {
    const cam: Camera = { x: 0.31, y: -0.22, rotate: 37, sensor: 4.2 };
    const back = cameraFrom({ red: project(cam, CAL.red, 256, 256), blue: project(cam, CAL.blue, 256, 256) }, 256, 256);
    expect(back.x).toBeCloseTo(cam.x, 9);
    expect(back.y).toBeCloseTo(cam.y, 9);
    expect(back.rotate).toBeCloseTo(cam.rotate, 9);
    expect(back.sensor).toBeCloseTo(cam.sensor, 9);
  });

  it('finds the centres of a red and a blue blob in pixels, and says when one is missing', () => {
    const w = 256;
    const px = new Uint8ClampedArray(w * w * 4);
    const draw = (cx: number, cy: number, ch: number) => {
      for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
        const d2 = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2;
        px[(y * w + x) * 4 + ch] = Math.min(255, px[(y * w + x) * 4 + ch] + 255 * Math.exp(-d2 / (2 * 7 * 7)));
        px[(y * w + x) * 4 + 3] = 255;
      }
    };
    draw(80.3, 150.7, 0);
    expect(centroids(px, w, w)).toBeNull();
    draw(190.6, 61.2, 2);
    const c = centroids(px, w, w)!;
    expect(Math.hypot(c.red[0] - 80.3, c.red[1] - 150.7)).toBeLessThan(0.1);
    expect(Math.hypot(c.blue[0] - 190.6, c.blue[1] - 61.2)).toBeLessThan(0.1);
  });

  it('the blobs stay inside the picture for the whole of both files', () => {
    for (const kind of ['A', 'B'] as CalKind[]) {
      for (const model of MODELS[kind]) {
        const s = Object.fromEntries(QUANTITIES.map((q) => [q, expected(kind, model.id, q, times)]));
        for (let k = 0; k < times.length; k++) {
          const cam = { x: s['pos.x'][k], y: s['pos.y'][k], rotate: s.rotate[k], sensor: s.sensor_width[k] };
          const margin = (4 * CAL.spread * (CAL.size + 8)) / cam.sensor;
          for (const b of [CAL.red, CAL.blue]) {
            const [x, y] = project(cam, b, CAL.size, CAL.size);
            expect(Math.min(x, y, CAL.size - x, CAL.size - y)).toBeGreaterThan(margin * 0.6);
          }
        }
      }
    }
  });
});

describe('calibration: which law the frames follow', () => {
  it('confirms the working tension model when the frames follow it', () => {
    const r = compare('A', cameras('A', 'working', 0.05));
    expect(r.verdict).toBe('confirmed');
    expect(r.best).toBe('working');
    for (const q of r.quantities) {
      expect(q.fits.find((f) => f.model === 'working')!.rms).toBeLessThanOrEqual(q.limit);
      expect(q.fits.find((f) => f.model === 'ignored')!.rms).toBeGreaterThan(q.limit);
    }
  });

  it('names the other law when the frames follow one of the alternatives', () => {
    for (const other of ['ignored', 'cardinal']) {
      const r = compare('A', cameras('A', other, 0.05, 7));
      expect(r.verdict).toBe('other');
      expect(r.best).toBe(other);
    }
  });

  it('the wrap file: confirms the repeating curve, or says that wrap changes nothing', () => {
    expect(compare('B', cameras('B', 'wrap', 0.05, 3)).verdict).toBe('confirmed');
    const r = compare('B', cameras('B', 'none', 0.05, 4));
    expect(r.verdict).toBe('other');
    expect(r.best).toBe('none');
  });

  it('is unclear, not confirmed, when the frames are too noisy or are not the calibration render', () => {
    expect(compare('A', cameras('A', 'working', 6, 5)).verdict).toBe('unclear');
    const r = rng(9);
    const junk = times.map(() => ({ x: r.u() - 0.5, y: r.u() - 0.5, rotate: 80 * r.u(), sensor: 3 + 3 * r.u() }));
    expect(compare('A', junk).verdict).toBe('unclear');
  });
});

describe('calibration: the files', () => {
  it('file A carries the tension tables and Flamekeys reads its curves with the working model', () => {
    const text = synthChaos(calibrationFlame('A'));
    const flame = openFlame(text, 0);
    expect(flame.anim.length).toBe(6);
    expect(flame.anim.fps).toBe(10);
    expect(flame.anim.wrap).toBeFalsy();
    const rot = flame.byPath.get('camera.rotate')!.curve!;
    expect(rot.back).toEqual([0, 1, 0.5, 0, 0, 0.5, 0.5, 1]);
    expect(rot.forw).toEqual([0.5, 0, 0.5, 0, 0, 1, 0.5, 0]);
    // sensor_width is keyed exactly as the compiler writes a curve once this file is confirmed: tension 1 everywhere.
    const sw = flame.byPath.get('camera.sensor_width')!.curve!;
    expect(sw.back!.every((x) => x === 1) && sw.forw!.every((x) => x === 1)).toBe(true);
    const ctx = makeCtx(newProject(text));
    const want = { 'camera.pos.x': 'pos.x', 'camera.pos.y': 'pos.y', 'camera.rotate': 'rotate', 'camera.sensor_width': 'sensor_width' } as const;
    for (const [ch, q] of Object.entries(want)) {
      const e = expected('A', 'working', q, times);
      times.forEach((t, k) => expect(channelValue(ctx, ch, t)).toBeCloseTo(e[k], 9));
    }
  });

  it('file B has wrap on and tension 0', () => {
    const flame = openFlame(synthChaos(calibrationFlame('B')), 0);
    expect(flame.anim.wrap).toBe(true);
    expect(flame.byPath.get('camera.sensor_width')!.curve!.back).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(flame.iterators.length).toBe(2);
  });
});

// ---------------------------------------------------------------- what a confirmed calibration switches on

import { runChecks } from '../src/core/checks';
import { compile } from '../src/core/compile';
import * as edit from '../src/core/edit';
import { exportProject } from '../src/core/checks';
import { evalCurve } from '../src/core/law';

describe('calibration: native tension-1 knots', () => {
  const linearProject = (tension1: boolean) => {
    let p = newProject(synthChaos({ name: 'lin', iterators: [{ sum: [{ name: 'linear' }] }, { sum: [{ name: 'spherical' }] }], anim: { length: 6, fps: 30 } }));
    p = { ...p, settings: { ...p.settings, length: 6, fps: 30, tension1 } };
    const ch = 'camera.rotate';
    for (const [t, v] of [[0, 0], [1.5, 40], [3, 40], [4, -10], [6, 25]] as const) p = edit.setValue(p, ch, t, v, true, 1e-6);
    const ids = new Set(p.tracks[0].keys.map((k) => k.id));
    p = edit.setKeyProps(p, ids, { interp: 'linear' });
    // The stretch from 3 to 4 s is a hold: the value jumps at 4.
    return edit.setKeyProps(p, new Set([p.tracks[0].keys[2].id]), { interp: 'hold' });
  };

  it('is off by default: every knot is written with tension 0', () => {
    const r = exportProject(linearProject(false));
    expect(r.ok).toBe(true);
    const cv = openFlame(r.text!, 0).byPath.get('camera.rotate')!.curve!;
    expect(cv.back!.every((x) => x === 0) && cv.forw!.every((x) => x === 0)).toBe(true);
  });

  it('once confirmed, linear moves and holds are written as straight segments with far fewer knots', () => {
    const off = compile(makeCtx(linearProject(false))).byPath.get('camera.rotate')!;
    const p = linearProject(true);
    const on = compile(makeCtx(p)).byPath.get('camera.rotate')!;
    expect(on.tension).toBe(1);
    expect(on.knots.length).toBeLessThan(off.knots.length / 2);
    expect(on.knots.length).toBeLessThanOrEqual(8);
    for (let j = 0; j < on.comps; j++) expect(on.maxErr[j]).toBeLessThanOrEqual(on.eps[j]);

    const r = exportProject(p);
    expect(r.ok).toBe(true);
    const cv = openFlame(r.text!, 0).byPath.get('camera.rotate')!.curve!;
    expect(cv.back!.every((x) => x === 1) && cv.forw!.every((x) => x === 1)).toBe(true);
    // The file, read back by the law with its own tables, is the track on every frame.
    const ts = Array.from({ length: 181 }, (_, k) => k / 30);
    const got = evalCurve({ knots: cv.knots, values: cv.values, comps: 1, back: cv.back, forw: cv.forw }, ts);
    const ctx = makeCtx(p);
    ts.forEach((t, k) => expect(Math.abs(got[k] - channelValue(ctx, 'camera.rotate', t))).toBeLessThanOrEqual(on.eps[0] + 1e-9));
  });

  it('a smooth move keeps its smooth fit when that is the cheaper one', () => {
    let p = linearProject(true);
    p = edit.setKeyProps(p, new Set(p.tracks[0].keys.map((k) => k.id)), { interp: 'smooth' });
    expect(compile(makeCtx(p)).byPath.get('camera.rotate')!.tension ?? 0).toBe(0);
  });

  it('notice 16 goes away for the part of the law the calibration confirmed', () => {
    const has16 = (text: string, settings: object) => {
      const p0 = newProject(text);
      const ctx = makeCtx({ ...p0, settings: { ...p0.settings, ...settings } });
      return runChecks(ctx, { compiled: compile(ctx), library: null, efficiency: null }).some((x) => x.check === 16);
    };
    const a = synthChaos(calibrationFlame('A'));
    const b = synthChaos(calibrationFlame('B'));
    expect(has16(a, {})).toBe(true);
    expect(has16(a, { tension1: true })).toBe(false);
    expect(has16(b, {})).toBe(true);
    expect(has16(b, { tension1: true })).toBe(true);
    expect(has16(b, { wrapMeasured: true })).toBe(false);
  });
});
