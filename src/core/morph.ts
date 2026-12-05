/**
 * Morph between flames (spec 4.4), evaluation side: a state track whose keys name states; between two keys every
 * parameter is interpolated (angles the short way, lengths and zoom in log space, the rest linearly).
 * The structural side (making two files compatible) is in states.ts.
 */
import { Flame, Param } from './chaos';
import type { Ctx } from './eval';
import { flameOf } from './eval';
import { Key, Track, evalKeys } from './tracks';

export interface MorphEval {
  /** The morphed value of a parameter's component at time t. */
  value(param: Param, comp: number, t: number): number | undefined;
  /** True when the states disagree on this parameter (its value moves). */
  affects(param: Param): boolean;
  keyTimes: number[];
}

export function makeMorph(ctx: Ctx): MorphEval | null {
  const { project } = ctx;
  if (!project.stateKeys.length) return null;
  const keys = project.stateKeys.slice().sort((a, b) => a.t - b.t);
  const flames: (Flame | null)[] = keys.map((k) => {
    if (k.state === 'base') return ctx.flame;
    const s = project.states.find((x) => x.id === k.state);
    if (!s) return null;
    try { return flameOf(s.source, s.ifsIndex); } catch { return null; }
  });
  // The mix position is itself a track through 0, 1, 2 ... at the state keys.
  const mixTrack: Track = {
    id: 'mix', channel: '', pre: 'hold', post: 'hold', modifiers: [],
    keys: keys.map((k, i): Key => ({ id: k.id, t: k.t, v: i, interp: k.interp })),
  };
  const n = keys.length;
  const tables = new Map<string, { vals: Float64Array[]; varies: boolean }>();

  const tableOf = (param: Param) => {
    let tb = tables.get(param.path);
    if (tb) return tb;
    const comps = param.kind === 'vec2' ? 2 : 1;
    const vals: Float64Array[] = [];
    let varies = false;
    const isAngle = param.role === 'angle' || param.role === 'rotate';
    for (let c = 0; c < comps; c++) {
      const ch = comps === 2 ? `${param.path}.${c ? 'y' : 'x'}` : param.path;
      const arr = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const f = flames[i];
        let v: number;
        if (!f || f === ctx.flame) v = project.overrides[ch] ?? param.value[c];
        else {
          const sp = f.byPath.get(param.path);
          v = sp && sp.kind === param.kind ? sp.value[c] : project.overrides[ch] ?? param.value[c];
        }
        if (isAngle && i > 0 && project.morph.shortAngles) {
          // Unwrapped: each key continues from the one before by the short way.
          const d = v - arr[i - 1];
          v = arr[i - 1] + (d - 360 * Math.round(d / 360));
        }
        arr[i] = v;
        if (i > 0 && arr[i] !== arr[0]) varies = true;
      }
      vals.push(arr);
    }
    tb = { vals, varies };
    tables.set(param.path, tb);
    return tb;
  };

  return {
    keyTimes: keys.map((k) => k.t),
    affects: (param) => param.animatable && tableOf(param).varies,
    value(param, comp, t) {
      if (!param.animatable) return undefined;
      const tb = tableOf(param);
      const arr = tb.vals[comp];
      if (!tb.varies || n === 1) return arr[0];
      let x = evalKeys(mixTrack, t, 0);
      if (!(x > 0)) return arr[0];
      if (x >= n - 1) return arr[n - 1];
      const i = Math.floor(x);
      x -= i;
      const a = arr[i];
      const b = arr[i + 1];
      if ((param.role === 'length' || param.role === 'zoom') && a > 0 && b > 0) return Math.exp(Math.log(a) + (Math.log(b) - Math.log(a)) * x);
      return a + (b - a) * x;
    },
  };
}
