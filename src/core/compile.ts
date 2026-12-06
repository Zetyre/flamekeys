/**
 * The export compiler (spec 5): from tracks to curves that Chaotica's own interpolation reproduces on every frame.
 */
import { Param, Role, channelsOf, curveCost } from './chaos';
import { Ctx, valuesOf } from './eval';
import { ONE_TENSION, ZERO_TENSION, evalPrepared, prepare, refine, writtenCurve } from './law';
import { ToleranceMode } from './project';
import { Track, isIntactNative } from './tracks';

export const BUDGET = 62_000;
export const HARD_LIMIT = 65_536;
export const SUB_STEPS = 4;
export const MAX_RELAX = 4;
const RELAX_STEPS = [1, 1.5, 2, 3, 4];

export interface CompiledParam {
  path: string;
  param: Param;
  comps: number;
  /** native: the file's curve, written back verbatim. curve: fitted knots. static: a constant value. */
  mode: 'native' | 'curve' | 'static';
  knots: number[];
  /** comps values per knot, flat. */
  values: number[];
  staticValue: number[];
  cost: number;
  eps: number[];
  /** Tolerance multiplier applied by the budget (1 = as set). */
  relax: number;
  /** Worst error on any frame, per component. */
  maxErr: number[];
  /** Range of the exported motion under Chaotica's law, between frames too. */
  min: number[];
  max: number[];
  /** Range of the wanted motion on the frames. */
  wantMin: number[];
  wantMax: number[];
  /** Time of the exported minimum, per component. */
  minAt: number[];
  /** The file's text for this parameter has to change. */
  changed: boolean;
  /** The tension written on every knot of a fitted curve: 0 (smooth), or 1 (straight segments, once calibrated). */
  tension?: 0 | 1;
}

export interface CompileResult {
  params: CompiledParam[];
  byPath: Map<string, CompiledParam>;
  /** Sample times: every frame, then the end time. */
  times: Float64Array;
  frames: number;
  /** Doubles used by curves Flamekeys does not manage (other IFS, unknown nodes). */
  foreignCost: number;
  totalCost: number;
  relaxed: { path: string; factor: number }[];
  /** Costliest first. */
  costList: { path: string; cost: number; knots: number }[];
  overBudget: boolean;
  overLimit: boolean;
  /** Native curves were re-fitted because the source uses wrap_anim (unverified model). */
  bakedWrap: boolean;
  hasAnimation: boolean;
}

export function toleranceFloor(role: Role): number {
  return role === 'angle' || role === 'rotate' ? 0.005 : 1e-5;
}

export function toleranceFactor(mode: ToleranceMode): number {
  return mode === 'draft' ? 4 : mode === 'exact' ? 0.25 : 1;
}

export function frameCount(length: number, fps: number): number {
  return Math.max(1, Math.ceil(length * fps - 1e-9));
}

export function sampleTimes(length: number, fps: number): Float64Array {
  const n = frameCount(length, fps);
  const ts = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) ts[i] = i / fps;
  ts[n] = Math.max(length, ts[n - 1] + 1e-6);
  return ts;
}

interface Sampled {
  rows: Float64Array;
  wantMin: number[];
  wantMax: number[];
  constant: boolean;
  seeds: number[];
}

function sampleParam(ctx: Ctx, param: Param, ts: Float64Array): Sampled {
  const comps = param.kind === 'vec2' ? 2 : 1;
  const n = ts.length;
  const rows = new Float64Array(n * comps);
  const wantMin = new Array(comps).fill(Infinity);
  const wantMax = new Array(comps).fill(-Infinity);
  for (let k = 0; k < n; k++) {
    const v = valuesOf(ctx, param, ts[k]);
    for (let j = 0; j < comps; j++) {
      const x = v[j];
      rows[k * comps + j] = x;
      if (x < wantMin[j]) wantMin[j] = x;
      if (x > wantMax[j]) wantMax[j] = x;
    }
  }
  let constant = true;
  for (let j = 0; j < comps; j++) if (wantMin[j] !== wantMax[j]) constant = false;
  // Knots to start from: the keys snapped to frames, the first and last frame, the end time.
  const fps = ctx.project.settings.fps;
  const seeds = new Set<number>([0, n - 2 < 0 ? 0 : n - 2, n - 1]);
  const snap = (t: number) => {
    if (t < 0 || t > ts[n - 1] + 1e-9) return;
    seeds.add(Math.min(n - 1, Math.max(0, Math.round(t * fps))));
  };
  for (const ch of channelsOf(param)) {
    const tr = ctx.trackOf.get(ch);
    if (!tr) continue;
    for (const key of tr.keys) snap(key.t);
    if (tr.native) for (const t of tr.native.knots) snap(t);
  }
  if (ctx.morph) for (const t of ctx.morph.keyTimes) snap(t);
  return { rows, wantMin, wantMax, constant, seeds: Array.from(seeds) };
}

function fit(param: Param, ts: Float64Array, s: Sampled, mode: ToleranceMode, relax: number, fps: number, sampleAt: (t: number) => number[], tension1: boolean): CompiledParam {
  const comps = param.kind === 'vec2' ? 2 : 1;
  const floor = toleranceFloor(param.role);
  const factor = toleranceFactor(mode) * relax;
  const eps = s.wantMin.map((lo, j) => Math.max(0.0005 * (s.wantMax[j] - lo), floor) * factor);
  const idx = refine(ts, s.rows, comps, s.seeds, eps, { flat: true, maxit: 2000 });
  const g = cornerGuard(param, ts, s, comps, idx, eps, fps, sampleAt);
  const out: CompiledParam = {
    path: param.path, param, comps, mode: 'curve', knots: g.knots, values: g.values, staticValue: [], cost: curveCost(g.knots.length, comps),
    eps, relax, maxErr: [], min: [], max: [], minAt: [], wantMin: s.wantMin, wantMax: s.wantMax, changed: true,
  };
  measure(out, ts, s.rows, fps);
  if (tension1) {
    // Straight segments between frame samples (tension 1 on every knot): cheaper for linear moves and holds, and
    // it cannot overshoot, so it needs no guard knots. Kept only when it costs less than the smooth fit.
    const lin = refine(ts, s.rows, comps, s.seeds, eps, { tension: ONE_TENSION, maxit: 2000 });
    if (curveCost(lin.length, comps) < out.cost) {
      const alt: CompiledParam = {
        ...out, tension: 1, knots: lin.map((i) => ts[i]), values: lin.flatMap((i) => Array.from({ length: comps }, (_, j) => s.rows[i * comps + j])), cost: curveCost(lin.length, comps),
      };
      measure(alt, ts, s.rows, fps);
      return alt;
    }
  }
  return out;
}

/** Roles whose sign matters to Chaotica: a value the artist kept on one side of 0 must not cross it (trap 7). */
export const SIGN_GUARDED = new Set<Role>(['zoom', 'length', 'weight', 'varparam', 'baseweight', 'xaos']);
/** The guard works until a sign crossing is below this share of the tolerance; check 8 fires above SIGN_SLACK. */
const GUARD_TARGET = 0.01;
export const SIGN_SLACK = 0.05;

/**
 * Chaotica's Hermite overshoots at a corner: a hold that jumps swings the other way just before the jump, and a
 * value resting at 0 dips below 0 before it rises (reference, traps 6 and 7). Between two frames the exported
 * curve must stay inside what the track itself does there (within the tolerance), and must not cross 0 where the
 * track never does. Where it would:
 *  1. every frame around the place becomes a knot, so the frames are exact there;
 *  2. a pair of knots goes just inside the offending segment, mirrored about the corner knot, so that the corner's
 *     tangent (the mean of its two slopes) is zero and the curve turns without swinging out.
 */
function cornerGuard(
  param: Param, ts: Float64Array, s: Sampled, comps: number, idx: number[], eps: number[], fps: number, sampleAt: (t: number) => number[],
): { knots: number[]; values: number[] } {
  const rows = s.rows;
  const n = ts.length;
  const end = ts[n - 1];
  const steps = Math.ceil(end * fps * SUB_STEPS);
  const signed = SIGN_GUARDED.has(param.role) && comps === 1;
  const noNeg = signed && s.wantMin[0] >= 0;
  const noPos = signed && s.wantMax[0] <= 0;
  const target = eps[0] * GUARD_TARGET;
  type Knot = { t: number; v: number[] };
  const frames = new Set(idx);
  let K: Knot[] = [];
  const fromFrames = () => { K = Array.from(frames).sort((x, y) => x - y).map((i) => ({ t: ts[i], v: Array.from({ length: comps }, (_, j) => rows[i * comps + j]) })); };
  const prep = () => prepare({ knots: K.map((k) => k.t), values: K.flatMap((k) => k.v), comps, back: ZERO_TENSION, forw: ZERO_TENSION });
  // What the track itself does inside frame interval i (sampled between the frames only when needed).
  const range = new Map<number, { lo: number[]; hi: number[] }>();
  const rangeOf = (i: number) => {
    let r = range.get(i);
    if (r) return r;
    const lo: number[] = [];
    const hi: number[] = [];
    for (let j = 0; j < comps; j++) { const a = rows[i * comps + j]; const b = rows[(i + 1) * comps + j]; lo.push(Math.min(a, b)); hi.push(Math.max(a, b)); }
    for (let q = 1; q < SUB_STEPS; q++) {
      const v = sampleAt(ts[i] + ((ts[i + 1] - ts[i]) * q) / SUB_STEPS);
      for (let j = 0; j < comps; j++) { if (v[j] < lo[j]) lo[j] = v[j]; if (v[j] > hi[j]) hi[j] = v[j]; }
    }
    r = { lo, hi };
    range.set(i, r);
    return r;
  };
  /** Times where the exported curve leaves the track's own range, with the components at fault. */
  const violations = (): { t: number; i: number; comps: boolean[] }[] => {
    const p = prep();
    const out: { t: number; i: number; comps: boolean[] }[] = [];
    for (let k = 0; k <= steps; k++) {
      const t = Math.min(end, k / (fps * SUB_STEPS));
      const i = Math.min(n - 2, Math.floor(k / SUB_STEPS));
      let bad: boolean[] | null = null;
      for (let j = 0; j < comps; j++) {
        const v = evalPrepared(p, t, j);
        let wrong = (noNeg && v < -target) || (noPos && v > target);
        if (!wrong) {
          const a = rows[i * comps + j];
          const b = rows[(i + 1) * comps + j];
          if (v < Math.min(a, b) - eps[j] || v > Math.max(a, b) + eps[j]) {
            const r = rangeOf(i);
            wrong = v < r.lo[j] - eps[j] || v > r.hi[j] + eps[j];
          }
        }
        if (wrong) { bad ??= new Array(comps).fill(false); bad[j] = true; }
      }
      if (bad) out.push({ t, i, comps: bad });
    }
    return out;
  };

  const extra: Knot[] = [];
  const rebuild = () => { fromFrames(); if (extra.length) K = K.concat(extra).sort((x, y) => x.t - y.t); };
  /** refine()'s step with the guard knots in place: the worst frame of every segment that is out of tolerance. */
  const lateFrames = (): boolean => {
    const p = prep();
    let grew = false;
    let seg = 0;
    let bestK = -1;
    let bestE = 0;
    const flush = () => { if (bestK >= 0 && !frames.has(bestK)) { frames.add(bestK); grew = true; } bestK = -1; bestE = 0; };
    for (let k = 0; k < n; k++) {
      let sIdx = seg;
      while (sIdx < K.length - 1 && K[sIdx + 1].t <= ts[k]) sIdx++;
      if (sIdx !== seg) { flush(); seg = sIdx; }
      let e = 0;
      for (let j = 0; j < comps; j++) e = Math.max(e, Math.abs(evalPrepared(p, ts[k], j) - rows[k * comps + j]) / eps[j]);
      if (e > 1 && e > bestE) { bestE = e; bestK = k; }
    }
    flush();
    return grew;
  };

  rebuild();
  if (K.length < 2) return { knots: K.map((k) => k.t), values: K.flatMap((k) => k.v) };
  for (let round = 0; round < 60; round++) {
    if (extra.length && lateFrames()) { rebuild(); continue; }
    const bad = violations();
    if (!bad.length) break;
    // 1. the frames around every violation become knots, two on each side, so the frames are exact there and
    //    the slopes next to a corner are those of single frames
    let grew = false;
    for (const v of bad) for (const f of [v.i - 1, v.i, v.i + 1, v.i + 2]) if (f >= 0 && f < n && !frames.has(f)) { frames.add(f); grew = true; }
    if (grew) { rebuild(); continue; }
    // 2. mirrored pairs at the corners of the segments still at fault
    const p = prep();
    const segs = new Map<number, boolean[]>();
    for (const v of bad) {
      let i = 0;
      while (i < K.length - 2 && K[i + 1].t <= v.t) i++;
      const have = segs.get(i) ?? new Array(comps).fill(false);
      v.comps.forEach((x, j) => { if (x) have[j] = true; });
      segs.set(i, have);
    }
    const add: Knot[] = [];
    for (const [i, faulty] of segs) {
      const a = K[i];
      const b = K[i + 1];
      const d = Math.min((b.t - a.t) / 8, 1 / (64 * fps));
      if (!(d > 2e-8)) continue;
      const j0 = faulty.indexOf(true);
      const own = (b.v[j0] - a.v[j0]) / (b.t - a.t);
      const next = i + 2 < K.length ? (K[i + 2].v[j0] - b.v[j0]) / (K[i + 2].t - b.t) : null;
      const prev = i - 1 >= 0 ? (a.v[j0] - K[i - 1].v[j0]) / (a.t - K[i - 1].t) : null;
      // The corner is the end whose outer slope disagrees most with this segment's own.
      const right = next !== null && (prev === null || Math.abs(next - own) >= Math.abs(prev - own));
      if (!right && prev === null) continue;
      const times = right ? [b.t - 2 * d, b.t - d] : [a.t + d, a.t + 2 * d];
      const mirrored = (j: number) => (right
        ? b.v[j] + ((K[i + 2].v[j] - b.v[j]) / (K[i + 2].t - b.t)) * d
        : a.v[j] - ((a.v[j] - K[i - 1].v[j]) / (a.t - K[i - 1].t)) * d);
      for (const t of times) add.push({ t, v: Array.from({ length: comps }, (_, j) => (faulty[j] ? mirrored(j) : evalPrepared(p, t, j))) });
    }
    if (!add.length) break;
    extra.push(...add);
    rebuild();
  }
  return { knots: K.map((k) => Math.round(k.t * 1e9) / 1e9), values: K.flatMap((k) => k.v) };
}

/** Evaluate what was written by the law: error on every frame, and the true range between frames. */
function measure(c: CompiledParam, ts: Float64Array, rows: Float64Array | null, fps: number, tensions?: { back: number[] | null; forw: number[] | null; wrapPeriod: number | null }): void {
  const comps = c.comps;
  const p = prepare(tensions
    ? { knots: c.knots, values: c.values, comps, back: tensions.back, forw: tensions.forw, wrapPeriod: tensions.wrapPeriod }
    : writtenCurve(c));
  c.maxErr = new Array(comps).fill(0);
  c.min = new Array(comps).fill(Infinity);
  c.max = new Array(comps).fill(-Infinity);
  c.minAt = new Array(comps).fill(0);
  if (rows) {
    for (let k = 0; k < ts.length; k++) for (let j = 0; j < comps; j++) {
      const e = Math.abs(evalPrepared(p, ts[k], j) - rows[k * comps + j]);
      if (e > c.maxErr[j]) c.maxErr[j] = e;
    }
  }
  const end = ts[ts.length - 1];
  const steps = Math.ceil(end * fps * SUB_STEPS);
  for (let k = 0; k <= steps; k++) {
    const t = Math.min(end, k / (fps * SUB_STEPS));
    for (let j = 0; j < comps; j++) {
      const v = evalPrepared(p, t, j);
      if (v < c.min[j]) { c.min[j] = v; c.minAt[j] = t; }
      if (v > c.max[j]) c.max[j] = v;
    }
  }
}

function staticParam(param: Param, value: number[], changed: boolean): CompiledParam {
  return {
    path: param.path, param, comps: value.length, mode: 'static', knots: [], values: [], staticValue: value, cost: 0, eps: value.map(() => 0),
    relax: 1, maxErr: value.map(() => 0), min: value.slice(), max: value.slice(), minAt: value.map(() => 0), wantMin: value.slice(), wantMax: value.slice(), changed,
  };
}

function sameNumbers(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

interface CacheEntry { sig: unknown[]; out: CompiledParam | null; sampled?: Sampled }
const caches = new WeakMap<object, Map<string, CacheEntry>>();
const results = new WeakMap<Ctx, CompileResult>();

function sameSig(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Compile the whole project. `cacheKey` (any object that lives as long as the editing session) lets unchanged
 * parameters be reused between calls.
 */
export function compile(ctx: Ctx, cacheKey?: object): CompileResult {
  const done = results.get(ctx);
  if (done) return done;
  const { project, flame } = ctx;
  const { length, fps, tolerance } = project.settings;
  const ts = sampleTimes(length, fps);
  let cache = cacheKey ? caches.get(cacheKey) : undefined;
  if (cacheKey && !cache) { cache = new Map(); caches.set(cacheKey, cache); }

  const wrapOn = !!flame.anim.wrap;
  const morphOn = !!ctx.morph;
  const activeTracks = (p: Param): (Track | undefined)[] => channelsOf(p).map((c) => ctx.trackOf.get(c));
  const intact = (p: Param): boolean => !!p.curve && !morphOn && activeTracks(p).every((t) => !!t && isIntactNative(t));
  // With wrap_anim on, the moment Flamekeys writes a curve of its own the file's wrap flag goes off, and the
  // native curves must be re-fitted to keep their (modelled) motion.
  const makesOwn = morphOn || flame.params.some((p) => p.animatable && !intact(p) && activeTracks(p).some((t) => !!t));
  const bakeWrap = wrapOn && makesOwn;

  const depsAll = project.tracks.some((t) => t.modifiers.some((m) => m.on && (m.type === 'link' || m.type === 'audio')));
  const params: CompiledParam[] = [];
  const relaxOf = new Map<string, number>();

  const build = (param: Param, relax: number): CompiledParam | null => {
    const comps = param.kind === 'vec2' ? 2 : 1;
    const chans = channelsOf(param);
    const tracks = activeTracks(param);
    const over = chans.map((c) => project.overrides[c]);
    const sig: unknown[] = [param, length, fps, tolerance, relax, bakeWrap, project.tempo.bpm, !!project.settings.tension1, ...tracks, ...over,
      morphOn ? project.stateKeys : null, morphOn ? project.states : null, morphOn ? project.morph : null,
      depsAll ? project.tracks : null, depsAll ? project.audio : null];
    const hit = cache?.get(param.path);
    if (hit && sameSig(hit.sig, sig)) return hit.out;
    const remember = (out: CompiledParam | null, sampled?: Sampled) => { cache?.set(param.path, { sig, out, sampled }); return out; };

    const animated = param.animatable && (morphOn || tracks.some((t) => !!t));
    if (!animated) {
      const value = chans.map((_, j) => over[j] ?? param.value[j]);
      if (param.curve) {
        // The file holds a curve but the project does not animate this parameter: a native curve whose track was
        // removed or muted, or an imaging curve frozen by the user. Unmanaged curves (imaging, untouched) pass through.
        const managed = param.animatable || over.some((o) => o !== undefined);
        if (!managed) {
          const c: CompiledParam = { ...staticParam(param, value, false), mode: 'native', knots: param.curve.knots, values: param.curve.values, cost: curveCost(param.curve.knots.length, comps) };
          return remember(c);
        }
        return remember(staticParam(param, value, true));
      }
      if (over.some((o) => o !== undefined) && !sameNumbers(value, param.value)) return remember(staticParam(param, value, true));
      return remember(null);
    }
    if (intact(param) && !bakeWrap) {
      const cv = param.curve!;
      const c: CompiledParam = {
        ...staticParam(param, param.value.slice(), false), mode: 'native', knots: cv.knots, values: cv.values, cost: curveCost(cv.knots.length, comps),
      };
      measure(c, ts, null, fps, { back: cv.back, forw: cv.forw, wrapPeriod: wrapOn && flame.anim.length ? flame.anim.length : null });
      c.wantMin = c.min.slice();
      c.wantMax = c.max.slice();
      return remember(c);
    }
    const prev = hit && sameSig(hit.sig.filter((_, i) => i !== 4), sig.filter((_, i) => i !== 4)) ? hit.sampled : undefined;
    const s = prev ?? sampleParam(ctx, param, ts);
    if (s.constant) {
      const value = Array.from({ length: comps }, (_, j) => s.rows[j]);
      const changed = !!param.curve || !sameNumbers(value, param.value);
      return remember(staticParam(param, value, changed), s);
    }
    return remember(fit(param, ts, s, tolerance, relax, fps, (t) => valuesOf(ctx, param, t), !!project.settings.tension1), s);
  };

  for (const param of flame.params) {
    const c = build(param, 1);
    if (c) params.push(c);
  }

  const foreignCost = flame.curveCostForeign;
  const total = () => foreignCost + params.reduce((a, c) => a + c.cost, 0);
  // Budget: relax the costliest fitted curves step by step, up to 4x.
  let guard = 0;
  while (total() > BUDGET && guard++ < 400) {
    const cands = params.filter((c) => c.mode === 'curve' && c.relax < MAX_RELAX).sort((a, b) => b.cost - a.cost);
    if (!cands.length) break;
    const share = Math.max(1, Math.ceil(cands.length / 8));
    for (const c of cands.slice(0, share)) {
      const next = RELAX_STEPS[RELAX_STEPS.indexOf(c.relax) + 1] ?? MAX_RELAX;
      const r = build(c.param, next);
      if (r) { params[params.indexOf(c)] = r; relaxOf.set(c.path, next); }
    }
  }

  const totalCost = total();
  const byPath = new Map(params.map((c) => [c.path, c]));
  const out: CompileResult = {
    params, byPath, times: ts, frames: ts.length - 1, foreignCost, totalCost,
    relaxed: Array.from(relaxOf, ([path, factor]) => ({ path, factor })),
    costList: params.filter((c) => c.cost > 0).map((c) => ({ path: c.path, cost: c.cost, knots: c.knots.length })).sort((a, b) => b.cost - a.cost),
    overBudget: totalCost > BUDGET,
    overLimit: totalCost > HARD_LIMIT,
    bakedWrap: bakeWrap && params.some((c) => c.mode === 'curve' && !!c.param.curve),
    hasAnimation: params.some((c) => c.mode !== 'static'),
  };
  results.set(ctx, out);
  return out;
}
