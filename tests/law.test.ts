/** Acceptance 2: the TypeScript law equals reference/chaos_law.py to 1e-9 (golden values from tools/gen_law_golden.py). */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { evalCurve, evalPrepared, prepare, refine } from '../src/core/law';
import { mulberry32 } from '../src/core/rng';
import { ROOT } from './helpers/local';

interface Golden {
  curves: { seed: number; n: number; comps: number; flat: boolean; out: number[] }[];
  refines: { seed: number; frames: number; comps: number; flat: boolean; eps: number; idx: number[] }[];
}
const golden = JSON.parse(readFileSync(join(ROOT, 'tests', 'fixtures', 'law_golden.json'), 'utf8')) as Golden;

function curveCase(seed: number, n: number, comps: number) {
  const r = mulberry32(seed);
  let t = r() * 2;
  const kn: number[] = [];
  for (let i = 0; i < n; i++) { kn.push(t); t += 0.01 + r() * r() * 3; }
  const scale = [0.1, 1.0, 10.0, 1000.0][Math.floor(r() * 4)];
  const v: number[] = [];
  for (let i = 0; i < n * comps; i++) v.push((r() * 2 - 1) * scale);
  const lo = kn[0] - 1;
  const hi = kn[n - 1] + 1;
  const ts: number[] = [];
  for (let i = 0; i < 48; i++) ts.push(lo + (hi - lo) * r());
  ts.push(...kn.slice(0, 6), kn[n - 1]);
  return { kn, v, ts, scale };
}

function refineCase(seed: number, frames: number, comps: number) {
  const r = mulberry32(seed);
  const fps = 30.0;
  const ts: number[] = [];
  for (let i = 0; i < frames; i++) ts.push(i / fps);
  ts.push(frames / fps);
  const coef: number[][] = [];
  for (let c = 0; c < comps; c++) { const row: number[] = []; for (let i = 0; i < 6; i++) row.push(r() * 2 - 1); coef.push(row); }
  const rows: number[] = [];
  for (const t of ts) {
    const u = t / ts[ts.length - 1];
    for (const c of coef) {
      let x = c[0] * u * u * u * 8 - c[1] * u * u * 5 + c[2] * u;
      if (u > 0.3 + 0.2 * c[3]) x += c[4];
      if (u > 0.7) x += (u - 0.7) * 10 * c[5];
      rows.push(x);
    }
  }
  return { ts, rows };
}

describe('curve law against chaos_law.py', () => {
  it('has cases for 1 to 500 knots, scalar and vec2, with and without tension tables', () => {
    expect(golden.curves.length).toBe(64);
    expect(new Set(golden.curves.map((c) => c.n))).toEqual(new Set([1, 2, 3, 4, 7, 20, 100, 500]));
  });
  it('evaluates every case within 1e-9', () => {
    let worst = 0;
    for (const g of golden.curves) {
      const { kn, v, ts, scale } = curveCase(g.seed, g.n, g.comps);
      const zeros = new Array(g.n).fill(0);
      const out = evalCurve(g.flat ? { knots: kn, values: v, comps: g.comps, back: zeros, forw: zeros } : { knots: kn, values: v, comps: g.comps }, ts);
      expect(out.length).toBe(g.out.length);
      for (let i = 0; i < out.length; i++) {
        const e = Math.abs(out[i] - g.out[i]) / Math.max(1, scale);
        if (e > worst) worst = e;
      }
    }
    expect(worst).toBeLessThan(1e-9);
  });
  it('fits the same knots as refine()', () => {
    for (const g of golden.refines) {
      const { ts, rows } = refineCase(g.seed, g.frames, g.comps);
      const idx = refine(ts, rows, g.comps, [0, g.frames - 1, g.frames], g.eps, { flat: g.flat });
      expect(idx, `seed ${g.seed}`).toEqual(g.idx);
    }
  });
});

describe('curve law, the unverified parts', () => {
  it('tension 1 on both ends of a segment gives a straight line', () => {
    const p = prepare({ knots: [0, 1, 3, 4], values: [0, 2, -1, 5], comps: 1, back: [0, 0, 1, 0], forw: [0, 1, 0, 0] });
    for (const u of [0.1, 0.5, 0.9]) expect(evalPrepared(p, 1 + 2 * u)).toBeCloseTo(2 - 3 * u, 12);
  });
  it('no tables equals tension 1 at the two ends and 0 inside', () => {
    const kn = [0, 0.7, 2, 2.4, 5];
    const v = [1, -2, 0.5, 3, 3.5];
    const a = evalCurve({ knots: kn, values: v, comps: 1 }, [0.3, 1, 2.2, 4.4]);
    const b = evalCurve({ knots: kn, values: v, comps: 1, back: [0, 0, 0, 0, 1], forw: [1, 0, 0, 0, 0] }, [0.3, 1, 2.2, 4.4]);
    for (let i = 0; i < a.length; i++) expect(a[i]).toBeCloseTo(b[i], 12);
  });
  it('a wrapped curve repeats with its period and is smooth across the seam', () => {
    const c = { knots: [0, 1, 2.5, 6], values: [0, 3, 1, 9], comps: 1, back: [0, 0, 0, 0], forw: [0, 0, 0, 0], wrapPeriod: 4 };
    const p = prepare(c);
    expect(evalPrepared(p, 0)).toBeCloseTo(0, 12);
    expect(evalPrepared(p, 1)).toBeCloseTo(3, 12);
    expect(evalPrepared(p, 5)).toBeCloseTo(evalPrepared(p, 1), 12);
    expect(evalPrepared(p, 3.999999)).toBeCloseTo(0, 4);
    const d = 1e-6;
    const before = (evalPrepared(p, 4 - d) - evalPrepared(p, 4 - 2 * d)) / d;
    const after = (evalPrepared(p, 4 + 2 * d) - evalPrepared(p, 4 + d)) / d;
    expect(before).toBeCloseTo(after, 3);
  });
  it('vec2 components are independent', () => {
    const kn = [0, 1, 2.5, 4];
    const x = [0, 3, 1, 9];
    const y = [5, 5, -2, 0];
    const both = evalCurve({ knots: kn, values: kn.flatMap((_, i) => [x[i], y[i]]), comps: 2, back: [0, 0, 0, 0], forw: [0, 0, 0, 0] }, [0.5, 2, 3.3]);
    const xs = evalCurve({ knots: kn, values: x, comps: 1, back: [0, 0, 0, 0], forw: [0, 0, 0, 0] }, [0.5, 2, 3.3]);
    const ys = evalCurve({ knots: kn, values: y, comps: 1, back: [0, 0, 0, 0], forw: [0, 0, 0, 0] }, [0.5, 2, 3.3]);
    for (let i = 0; i < 3; i++) { expect(both[2 * i]).toBe(xs[i]); expect(both[2 * i + 1]).toBe(ys[i]); }
  });
});
