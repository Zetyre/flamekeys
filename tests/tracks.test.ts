import { describe, expect, it } from 'vitest';
import { ALL_INTERPS, Track, TrackEnv, ease, EASE_NAMES, EASE_DIRS, evalKeys, evalTrack, nativeToKeys, setKey, smoothNoise, wave } from '../src/core/tracks';
import { evalCurve } from '../src/core/law';
import { keys, mod, track } from './helpers/flames';

const env: TrackEnv = { length: 10, bpm: 120, base: 5 };

describe('keys', () => {
  it('returns the base value without keys and the key with one', () => {
    expect(evalKeys(track('a', []), 3, 5)).toBe(5);
    expect(evalKeys(track('a', [[2, 7]]), 0, 5)).toBe(7);
  });
  it('passes through every key for every interpolation', () => {
    for (const interp of ALL_INTERPS) {
      const t = track('a', [[0, 1, interp], [1, 4, interp], [3, -2, interp], [4, 0, interp]]);
      for (const k of t.keys) expect(evalKeys(t, k.t, 0), interp).toBeCloseTo(k.v, 12);
      for (let x = 0; x <= 4; x += 0.01) expect(Number.isFinite(evalKeys(t, x, 0)), interp).toBe(true);
    }
  });
  it('hold, linear', () => {
    const t = track('a', [[0, 1, 'hold'], [2, 5, 'linear'], [4, 9]]);
    expect(evalKeys(t, 1.999, 0)).toBe(1);
    expect(evalKeys(t, 2, 0)).toBe(5);
    expect(evalKeys(t, 3, 0)).toBeCloseTo(7, 12);
  });
  it('smooth never overshoots and is flat at the ends', () => {
    const t = track('a', [[0, 0], [1, 10], [1.2, 10.1], [5, 0], [6, 0], [9, 3]]);
    let prev = evalKeys(t, 0, 0);
    for (let x = 0; x <= 1; x += 0.001) { const v = evalKeys(t, x, 0); expect(v).toBeGreaterThanOrEqual(prev - 1e-12); prev = v; }
    for (let x = 0; x <= 9; x += 0.003) { const v = evalKeys(t, x, 0); expect(v).toBeGreaterThanOrEqual(-1e-12); expect(v).toBeLessThanOrEqual(10.1 + 1e-12); }
    for (let x = 5; x <= 6; x += 0.01) expect(evalKeys(t, x, 0)).toBeCloseTo(0, 12);
    expect((evalKeys(t, 1e-4, 0) - evalKeys(t, 0, 0)) / 1e-4).toBeCloseTo(0, 2);
  });
  it('bezier with third-length handles is the Hermite cubic', () => {
    const t: Track = { ...track('a', []), keys: [
      { id: '1', t: 0, v: 0, interp: 'bezier', ho: [1 / 3, 2 / 3] },
      { id: '2', t: 1, v: 1, interp: 'bezier', hi: [-1 / 3, 1 / 3] },
    ] };
    // m0 = 2, m1 = -1
    for (const u of [0.1, 0.37, 0.5, 0.9]) {
      const h = (2 * u ** 3 - 3 * u ** 2 + 1) * 0 + (u ** 3 - 2 * u ** 2 + u) * 2 + (-2 * u ** 3 + 3 * u ** 2) * 1 + (u ** 3 - u ** 2) * -1;
      expect(evalKeys(t, u, 0)).toBeCloseTo(h, 10);
    }
  });
  it('weighted bezier handles stay a function of time', () => {
    const t: Track = { ...track('a', []), keys: [
      { id: '1', t: 0, v: 0, interp: 'bezier', ho: [5, 0] },
      { id: '2', t: 2, v: 1, interp: 'bezier', hi: [-5, 0] },
    ] };
    let prev = -1;
    for (let x = 0; x <= 2; x += 0.01) { const v = evalKeys(t, x, 0); expect(v).toBeGreaterThanOrEqual(prev - 1e-9); prev = v; }
    expect(evalKeys(t, 1, 0)).toBeCloseTo(0.5, 6);
  });
  it('easings start at 0 and end at 1', () => {
    for (const n of EASE_NAMES) for (const d of EASE_DIRS) {
      expect(ease(n, d, 0)).toBeCloseTo(0, 12);
      expect(ease(n, d, 1)).toBeCloseTo(1, 12);
    }
    expect(ease('quad', 'in', 0.5)).toBeCloseTo(0.25, 12);
    expect(ease('quad', 'out', 0.5)).toBeCloseTo(0.75, 12);
    expect(ease('cubic', 'inout', 0.25)).toBeCloseTo(0.0625, 12);
  });
  it('extrapolates', () => {
    const base = track('a', [[1, 0, 'linear'], [3, 4, 'linear']]);
    expect(evalKeys({ ...base, post: 'hold' }, 9, 0)).toBe(4);
    expect(evalKeys({ ...base, post: 'slope' }, 4, 0)).toBeCloseTo(6, 6);
    expect(evalKeys({ ...base, pre: 'slope' }, 0, 0)).toBeCloseTo(-2, 6);
    expect(evalKeys({ ...base, post: 'loop' }, 3.5, 0)).toBeCloseTo(1, 9);
    expect(evalKeys({ ...base, post: 'pingpong' }, 3.5, 0)).toBeCloseTo(3, 9);
    expect(evalKeys({ ...base, pre: 'loop' }, 0.5, 0)).toBeCloseTo(3, 9);
    expect(evalKeys({ ...base, pre: 'pingpong' }, 0.5, 0)).toBeCloseTo(1, 9);
  });
  it('log space gives a constant-speed zoom', () => {
    const t = track('z', [[0, 1, 'linear'], [2, 100, 'linear']], { log: true });
    expect(evalKeys(t, 1, 0)).toBeCloseTo(10, 9);
  });
  it('setKey replaces a key at the same time and inherits the interpolation', () => {
    let t = track('a', [[0, 0, 'linear'], [2, 2, 'linear']]);
    t = setKey(t, 1, 5);
    expect(t.keys.map((k) => k.t)).toEqual([0, 1, 2]);
    expect(t.keys[1].interp).toBe('linear');
    t = setKey(t, 1, 6);
    expect(t.keys.length).toBe(3);
    expect(t.keys[1].v).toBe(6);
  });
});

describe('modifiers', () => {
  it('oscillator shapes', () => {
    expect(wave('sine', 0.25)).toBeCloseTo(1, 12);
    expect(wave('triangle', 0.25)).toBeCloseTo(1, 12);
    expect(wave('triangle', 0.75)).toBeCloseTo(-1, 12);
    expect(wave('saw', 0.5)).toBeCloseTo(0, 12);
    expect(wave('square', 0.75)).toBe(-1);
  });
  it('oscillator adds to the keys, in Hz and in beats', () => {
    const t = track('a', [[0, 1]], { modifiers: [mod('osc', { shape: 'sine', rate: 0.5, unit: 'hz', amp: 2, phase: 0 })] });
    expect(evalTrack(t, 0.5, env)).toBeCloseTo(3, 12);
    const b = track('a', [], { modifiers: [mod('osc', { shape: 'sine', rate: 4, unit: 'beats', amp: 1, phase: 0 })] });
    expect(evalTrack(b, 0.5, env)).toBeCloseTo(5 + 1, 12); // 4 beats at 120 bpm = 2 s per cycle
  });
  it('noise is seeded, smooth and bounded', () => {
    expect(smoothNoise(7, 1.234)).toBe(smoothNoise(7, 1.234));
    expect(smoothNoise(7, 1.234)).not.toBe(smoothNoise(8, 1.234));
    for (let x = 0; x < 50; x += 0.013) expect(Math.abs(smoothNoise(3, x))).toBeLessThanOrEqual(1);
    expect(Math.abs(smoothNoise(3, 2.0001) - smoothNoise(3, 2))).toBeLessThan(0.01);
  });
  it('loopable makes oscillators and noise repeat over the length', () => {
    const t = track('a', [], { modifiers: [
      mod('osc', { shape: 'sine', rate: 0.33, unit: 'hz', amp: 1, phase: 0.1 }),
      mod('noise', { seed: 5, rate: 1.7, amp: 1 }),
      mod('loopable', {}),
    ] });
    for (const x of [0, 0.3, 2.2]) expect(evalTrack(t, x, env)).toBeCloseTo(evalTrack(t, x + 10, env), 9);
    const open = { ...t, modifiers: t.modifiers.slice(0, 2) };
    expect(Math.abs(evalTrack(open, 0.3, env) - evalTrack(open, 10.3, env))).toBeGreaterThan(1e-3);
  });
  it('clamp, link and the envelope', () => {
    const c = track('a', [[0, 0, 'linear'], [10, 10, 'linear']], { modifiers: [mod('clamp', { min: 2, max: 7 })] });
    expect(evalTrack(c, 1, env)).toBe(2);
    expect(evalTrack(c, 9, env)).toBe(7);
    const l = track('a', [], { modifiers: [mod('link', { source: 'other', factor: 2, offset: 1 })] });
    expect(evalTrack(l, 3, { ...env, channel: (_c, t) => t * 10 })).toBe(61);
    const e = track('a', [], { modifiers: [mod('osc', { shape: 'square', rate: 1, unit: 'hz', amp: 1, phase: 0, env: { start: 2, end: 6, fadeIn: 2, fadeOut: 0 } })] });
    expect(evalTrack(e, 1.2, env)).toBe(5);
    expect(evalTrack(e, 3.2, env)).toBeCloseTo(5 + 0.6, 9);
    expect(evalTrack(e, 5.2, env)).toBeCloseTo(6, 9);
  });
  it('a disabled modifier does nothing', () => {
    const t = track('a', [[0, 1]], { modifiers: [{ ...mod('osc', { shape: 'sine', rate: 1, unit: 'hz', amp: 9, phase: 0.25 }), on: false }] });
    expect(evalTrack(t, 0, env)).toBe(1);
  });
});

describe('native tracks', () => {
  const nat = { knots: [0, 1, 2.5, 6], values: [0, 3, 1, 9], comps: 1 as const, back: [0, 0, 0, 0], forw: [0, 0, 0, 0], wrapPeriod: null };
  it('are evaluated by the law', () => {
    const t: Track = { ...track('a', []), native: nat };
    const want = evalCurve(nat, [0.4, 2, 5]);
    [0.4, 2, 5].forEach((x, i) => expect(evalTrack(t, x, env)).toBe(want[i]));
  });
  it('convert to keys at the knots', () => {
    const t = nativeToKeys({ ...track('a', []), native: nat });
    expect(t.native).toBeNull();
    expect(t.keys.map((k) => [k.t, k.v])).toEqual([[0, 0], [1, 3], [2.5, 1], [6, 9]]);
    expect(keys([[0, 0]]).length).toBe(1);
  });
});
