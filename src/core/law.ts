/**
 * How Chaotica interpolates a keyed curve (reference, section 4), ported from the film's chaos_law.py.
 *
 * Measured on Chaotica 2.2.2: a cubic Hermite per segment on the knots' real times; the tangent at an interior
 * knot is the mean of the slopes of its two segments; with tension tables of 0 the first and last tangents are 0;
 * without tension tables the first and last knot take the slope of their own segment.
 *
 * NOT measured (the working model, kept behind notice 16): a non-zero tension t on one side of a knot gives
 * tangent = (1 - t) x smooth tangent + t x slope of that side's segment; with wrap_anim the knots before the
 * period repeat and the end tangents are periodic.
 */

export interface LawCurve {
  /** Knot times in seconds, increasing. */
  knots: ArrayLike<number>;
  /** comps values per knot, flat. */
  values: ArrayLike<number>;
  comps: number;
  /** Tension tables, one entry per knot; null or undefined = the file has no table. */
  back?: ArrayLike<number> | null;
  forw?: ArrayLike<number> | null;
  /** wrap_anim: the period in seconds (unverified model). */
  wrapPeriod?: number | null;
}

export interface Prepared {
  n: number;
  comps: number;
  kn: Float64Array;
  v: Float64Array;
  /** Tangent leaving knot i (used by segment i) and arriving at knot i (used by segment i - 1). */
  mOut: Float64Array;
  mIn: Float64Array;
  period: number | null;
  /** Start of the period for wrapped curves. */
  t0: number;
}

function wrapExtend(c: LawCurve): LawCurve {
  const P = c.wrapPeriod as number;
  const k0 = c.knots[0];
  let m = 0;
  while (m < c.knots.length && c.knots[m] < k0 + P - 1e-12) m++;
  if (m < 2) return { knots: [k0], values: Array.from({ length: c.comps }, (_, j) => c.values[j]), comps: c.comps };
  const order: [number, number][] = [];
  const at = (i: number, shift: number) => order.push([i, shift]);
  at(m - 2, -P); at(m - 1, -P);
  for (let i = 0; i < m; i++) at(i, 0);
  at(0, P); at(1, P);
  const knots: number[] = [];
  const values: number[] = [];
  const back: number[] = [];
  const forw: number[] = [];
  for (const [i, shift] of order) {
    knots.push(c.knots[i] + shift);
    for (let j = 0; j < c.comps; j++) values.push(c.values[i * c.comps + j]);
    back.push(c.back ? c.back[i] : 0);
    forw.push(c.forw ? c.forw[i] : 0);
  }
  return { knots, values, comps: c.comps, back, forw };
}

export function prepare(curve: LawCurve): Prepared {
  let c = curve;
  let period: number | null = null;
  let t0 = 0;
  if (curve.wrapPeriod && curve.wrapPeriod > 0 && curve.knots.length > 1) {
    period = curve.wrapPeriod;
    t0 = curve.knots[0];
    c = wrapExtend(curve);
    if (c.knots.length === 1) period = null;
  }
  const n = c.knots.length;
  const comps = c.comps;
  const kn = Float64Array.from(c.knots as ArrayLike<number>);
  const v = Float64Array.from(c.values as ArrayLike<number>);
  const mOut = new Float64Array(n * comps);
  const mIn = new Float64Array(n * comps);
  if (n >= 2) {
    const sl = new Float64Array((n - 1) * comps);
    for (let i = 0; i < n - 1; i++) {
      const h = kn[i + 1] - kn[i];
      for (let j = 0; j < comps; j++) sl[i * comps + j] = h > 0 ? (v[(i + 1) * comps + j] - v[i * comps + j]) / h : 0;
    }
    const back = c.back ?? null;
    const forw = c.forw ?? null;
    for (let i = 0; i < n; i++) {
      // A missing table behaves like tension 0 inside and 1 at the two ends (the measured no-table case).
      const fw = forw ? forw[i] : i === 0 ? 1 : 0;
      const bk = back ? back[i] : i === n - 1 ? 1 : 0;
      for (let j = 0; j < comps; j++) {
        const sPrev = i > 0 ? sl[(i - 1) * comps + j] : 0;
        const sNext = i < n - 1 ? sl[i * comps + j] : 0;
        const smooth = i > 0 && i < n - 1 ? (sPrev + sNext) / 2 : 0;
        mOut[i * comps + j] = fw === 0 ? smooth : (1 - fw) * smooth + fw * sNext;
        mIn[i * comps + j] = bk === 0 ? smooth : (1 - bk) * smooth + bk * sPrev;
      }
    }
  }
  return { n, comps, kn, v, mOut, mIn, period, t0 };
}

function segmentOf(kn: Float64Array, n: number, t: number): number {
  // searchsorted(kn, t, side="right") - 1, clipped to [0, n - 2]
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kn[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  const i = lo - 1;
  return i < 0 ? 0 : i > n - 2 ? n - 2 : i;
}

function hermite(p: Prepared, i: number, t: number, j: number): number {
  const { kn, v, mOut, mIn, comps } = p;
  const h = kn[i + 1] - kn[i];
  let u = h > 0 ? (t - kn[i]) / h : 0;
  if (u < 0) u = 0;
  else if (u > 1) u = 1;
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * v[i * comps + j] + (u3 - 2 * u2 + u) * h * mOut[i * comps + j]
    + (-2 * u3 + 3 * u2) * v[(i + 1) * comps + j] + (u3 - u2) * h * mIn[(i + 1) * comps + j];
}

/** The curve's value of component j at time t. */
export function evalPrepared(p: Prepared, t: number, j = 0): number {
  if (p.n === 1) return p.v[j];
  if (p.period !== null) {
    const P = p.period;
    t = p.t0 + ((((t - p.t0) % P) + P) % P);
  }
  return hermite(p, segmentOf(p.kn, p.n, t), t, j);
}

/** The curve at many times: returns ts.length x comps values, flat. */
export function evalCurve(curve: LawCurve, ts: ArrayLike<number>): Float64Array {
  const p = prepare(curve);
  const out = new Float64Array(ts.length * p.comps);
  for (let k = 0; k < ts.length; k++) for (let j = 0; j < p.comps; j++) out[k * p.comps + j] = evalPrepared(p, ts[k], j);
  return out;
}

const prepCache = new WeakMap<object, Prepared>();
/** prepare(), remembered per curve object (curves are immutable). */
export function prepared(curve: LawCurve): Prepared {
  let p = prepCache.get(curve);
  if (!p) { p = prepare(curve); prepCache.set(curve, p); }
  return p;
}

/**
 * Knot fitting (chaos_law.py refine): given the wanted value on every sample time, and the samples already kept as
 * knots, add per round the worst sample of every segment that is out of tolerance, until none is. The curve is the
 * one Chaotica will build from the kept samples (tension tables of 0 when flat). Returns the sorted knot indices.
 *
 * eps is per component; with one eps for all components this is the Python original step for step.
 */
export function refine(
  ts: ArrayLike<number>, rows: ArrayLike<number>, comps: number, idx: Iterable<number>, eps: ArrayLike<number> | number,
  opts: { flat?: boolean; maxit?: number; tFrom?: number; tension?: ArrayLike<number> } = {},
): number[] {
  const n = ts.length;
  const flat = opts.flat ?? true;
  const maxit = opts.maxit ?? 500;
  const tFrom = opts.tFrom ?? -Infinity;
  const e0 = typeof eps === 'number' ? eps : eps[0];
  const w = new Float64Array(comps);
  for (let j = 0; j < comps; j++) w[j] = typeof eps === 'number' ? 1 : e0 / eps[j];
  let knots = Array.from(new Set(Array.from(idx, (i) => Math.trunc(i)))).filter((i) => i >= 0 && i < n).sort((a, b) => a - b);
  if (n === 0 || knots.length === 0) return knots;
  const err = new Float64Array(n);
  for (let it = 0; it < maxit; it++) {
    const m = knots.length;
    const kn = new Float64Array(m);
    const kv = new Float64Array(m * comps);
    for (let i = 0; i < m; i++) {
      kn[i] = ts[knots[i]];
      for (let j = 0; j < comps; j++) kv[i * comps + j] = rows[knots[i] * comps + j];
    }
    const p = prepare(opts.tension ? { knots: kn, values: kv, comps, back: opts.tension, forw: opts.tension } : flat ? { knots: kn, values: kv, comps, back: ZERO, forw: ZERO } : { knots: kn, values: kv, comps });
    let worst = 0;
    for (let k = 0; k < n; k++) {
      let e = 0;
      if (ts[k] >= tFrom - 1e-9) {
        for (let j = 0; j < comps; j++) {
          const d = Math.abs((m === 1 ? kv[j] : hermite(p, segmentOf(kn, m, ts[k]), ts[k], j)) - rows[k * comps + j]) * w[j];
          if (d > e) e = d;
        }
      }
      err[k] = e;
      if (e > worst) worst = e;
    }
    if (!(worst > e0)) break;
    // seg[k] = number of knots at or before sample k; add the first worst sample of every offending segment.
    const add: number[] = [];
    let s = 0;
    let bestK = -1;
    let bestE = 0;
    let curSeg = -1;
    for (let k = 0; k < n; k++) {
      while (s < m && knots[s] <= k) s++;
      if (s !== curSeg) {
        if (bestK >= 0) add.push(bestK);
        curSeg = s; bestK = -1; bestE = 0;
      }
      if (err[k] > e0 && err[k] > bestE) { bestE = err[k]; bestK = k; }
    }
    if (bestK >= 0) add.push(bestK);
    if (!add.length) break;
    knots = Array.from(new Set(knots.concat(add))).sort((a, b) => a - b);
  }
  return knots;
}

/** A stand-in "table of zeros" of any length for prepare(): tension 0 everywhere, flat ends. */
const ZERO: ArrayLike<number> = new Proxy({ length: Number.MAX_SAFE_INTEGER } as ArrayLike<number>, {
  get: (t, k) => (k === 'length' ? t.length : 0),
});
export const ZERO_TENSION = ZERO;
/** Tension 1 everywhere: under the working model every segment is a straight line. */
export const ONE_TENSION: ArrayLike<number> = new Proxy({ length: Number.MAX_SAFE_INTEGER } as ArrayLike<number>, {
  get: (t, k) => (k === 'length' ? t.length : 1),
});

const written = new WeakMap<object, LawCurve>();
/** A fitted curve as Chaotica will read it: with the tension tables the export writes (0, or 1 once calibrated). */
export function writtenCurve(c: { comps: number; knots: ArrayLike<number>; values: ArrayLike<number>; tension?: 0 | 1 }): LawCurve {
  let out = written.get(c);
  if (!out) {
    const table = c.tension === 1 ? ONE_TENSION : ZERO;
    out = { knots: c.knots, values: c.values, comps: c.comps, back: table, forw: table };
    written.set(c, out);
  }
  return out;
}
