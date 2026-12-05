/**
 * The chaos game in JavaScript (spec 8.3): the reference the GPU preview is tested against, and the source of
 * the efficiency estimate. Per iterator: pre affine, the pre chain, the summed variations, the post chain, the
 * post affine; then, for drawing, the camera's lens and the camera (reference, traps 5, 11 and 12).
 */
import type { Frame, Plan, VarPlan, XfPlan } from './plan';
import { mulberry32 } from './rng';

export interface WalkOptions {
  walkers?: number;
  iters?: number;
  warm?: number;
  seed?: number;
  /** Also count where the plotted samples land: a grid over the picture. */
  hist?: { w: number; h: number };
}

export interface WalkResult {
  /** Percent of all iterations that are plotted and land inside the picture (Chaotica's status bar figure). */
  eff: number;
  /** Share (0..1) of iterations made by iterators with opacity above 0. */
  plotted: number;
  /** Share (0..1) of iterations that left the plane or produced NaN and had to be restarted. */
  bad: number;
  /** How far the camera must zoom out (same centre) for the efficiency to reach `pct` percent; 1 = as framed. */
  zoomOut(pct: number): number;
  hist?: Float32Array;
}

export function walk(plan: Plan, frame: Frame, opts: WalkOptions = {}): WalkResult {
  const walkers = opts.walkers ?? 4000;
  const iters = opts.iters ?? 200;
  const warm = opts.warm ?? 30;
  const rnd = mulberry32(opts.seed ?? 1);
  const n = plan.iterators.length;
  const { P, cum, camera } = frame;
  const R = new Float64Array(Math.max(1, plan.maxRandoms));
  const out = [0, 0];
  let px = 0;
  let py = 0;

  const gauss = () => Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-12))) * Math.cos(2 * Math.PI * rnd());
  const one = (v: VarPlan, x: number, y: number) => {
    const d = v.fn.def;
    for (let i = 0; i < d.nUnit; i++) R[i] = rnd();
    for (let i = 0; i < d.nGauss; i++) R[d.nUnit + i] = gauss();
    v.fn.eval(P, v.offset, x, y, R, out);
  };
  const apply = (xf: XfPlan, x: number, y: number) => {
    let o = xf.preOff;
    let a = P[o] * x + P[o + 1] * y + P[o + 2];
    let b = P[o + 3] * x + P[o + 4] * y + P[o + 5];
    for (const v of xf.preChain) { one(v, a, b); a = out[0]; b = out[1]; }
    let sx = 0;
    let sy = 0;
    for (const v of xf.sum) { one(v, a, b); sx += out[0]; sy += out[1]; }
    if (xf.sum.length) { a = sx; b = sy; }
    for (const v of xf.postChain) { one(v, a, b); a = out[0]; b = out[1]; }
    o = xf.postOff;
    px = P[o] * a + P[o + 1] * b + P[o + 2];
    py = P[o + 3] * a + P[o + 4] * b + P[o + 5];
  };

  const rot = (camera.rotate * Math.PI) / 180;
  const cs = Math.cos(rot);
  const sn = Math.sin(rot);
  const hw = camera.sensor / 2;
  const hh = (hw * plan.height) / plan.width;
  const visible = plan.iterators.map((it) => P[it.colourOff + 2] > 0);
  const hist = opts.hist ? new Float32Array(opts.hist.w * opts.hist.h) : undefined;
  const reach: number[] = [];
  let hits = 0;
  let plotted = 0;
  let bad = 0;
  let total = 0;
  let stride = 0;

  for (let w = 0; w < walkers && n > 0; w++) {
    let x = rnd() * 2 - 1;
    let y = rnd() * 2 - 1;
    let prev = Math.min(n - 1, Math.floor(rnd() * n));
    for (let k = 0; k < warm + iters; k++) {
      const u = rnd();
      const row = prev * n;
      let j = 0;
      while (j < n - 1 && u > cum[row + j]) j++;
      apply(plan.iterators[j].xf, x, y);
      x = px; y = py; prev = j;
      if (!(Math.abs(x) < 1e6 && Math.abs(y) < 1e6)) {
        x = rnd() * 2 - 1; y = rnd() * 2 - 1;
        if (k >= warm) { bad++; total++; }
        continue;
      }
      if (k < warm) continue;
      total++;
      if (!visible[j]) continue;
      plotted++;
      let lx = x;
      let ly = y;
      if (plan.lens) { apply(plan.lens, x, y); lx = px; ly = py; }
      const qx = lx - camera.x;
      const qy = ly + camera.y;
      const rx = qx * cs - qy * sn;
      const ry = qx * sn + qy * cs;
      const ex = Math.abs(rx) / hw;
      const ey = Math.abs(ry) / hh;
      if (ex <= 1 && ey <= 1) {
        hits++;
        if (hist) {
          const gx = Math.min(opts.hist!.w - 1, Math.floor(((rx / hw + 1) / 2) * opts.hist!.w));
          const gy = Math.min(opts.hist!.h - 1, Math.floor(((ry / hh + 1) / 2) * opts.hist!.h));
          hist[gy * opts.hist!.w + gx]++;
        }
      }
      if ((stride++ & 3) === 0) { const m = Math.max(ex, ey); reach.push(Number.isFinite(m) ? m : Infinity); }
    }
  }
  reach.sort((a, b) => a - b);
  const plottedShare = total ? plotted / total : 0;
  return {
    eff: total ? (100 * hits) / total : 0,
    plotted: plottedShare,
    bad: total ? bad / total : 1,
    zoomOut(pct: number): number {
      if (!reach.length || plottedShare <= 0) return Infinity;
      const q = Math.min(1, pct / 100 / plottedShare);
      return reach[Math.min(reach.length - 1, Math.floor(q * (reach.length - 1)))];
    },
    hist,
  };
}
