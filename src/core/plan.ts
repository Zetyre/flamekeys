/**
 * From a flame's structure to something that can be iterated: which compiled transform runs where, and where
 * each number sits in one flat parameter array. The CPU walker and the GPU preview both run from this plan, and
 * both get their numbers from fillFrame(), which asks the same value function the export uses.
 */
import type { Flame, ListKind, TransformInfo, VariationInfo } from './chaos';
import { Ctx, channelValue } from './eval';
import { BUILTIN_TRANSFORMS } from './winter/builtins';
import { CompiledTransform, Library } from './winter/library';

export interface VarPlan {
  name: string;
  fn: CompiledTransform;
  /** Drawn as linear because the transform is missing or could not be translated. */
  fallback: boolean;
  /** For each input of the definition: the flame's parameter, or null for the default. */
  inputs: { path: string | null; def: number }[];
  /** Where its internal parameters sit in P. */
  offset: number;
}

export interface XfPlan {
  prefix: string;
  /** Six numbers each in P: x' = a x + b y + c, y' = d x + e y + f. */
  preOff: number;
  postOff: number;
  hasPre: boolean;
  hasPost: boolean;
  preChain: VarPlan[];
  sum: VarPlan[];
  postChain: VarPlan[];
}

export interface Plan {
  iterators: { xf: XfPlan; colourOff: number; index: number }[];
  lens: XfPlan | null;
  /** Length of P. */
  size: number;
  /** Changes when the generated code must change. */
  signature: string;
  notPreviewed: { name: string; reason: string }[];
  maxRandoms: number;
  width: number;
  height: number;
}

export interface Frame {
  P: Float64Array;
  /** Row i: cumulative chance of going from iterator i to each iterator. */
  cum: Float64Array;
  camera: { x: number; y: number; rotate: number; sensor: number };
}

const builtin = new Library(BUILTIN_TRANSFORMS);
// Its own name, so that it never collides with the library's own `linear` in one shader.
const LINEAR = new Library([{
  name: 'fk_fallback', origin: 'builtin', file: 'built in', inputs: [{ name: 'fk_fallback', def: 1 }], internals: ['weight'], nUnit: 0, nGauss: 0,
  init: 'fk_fallback_init_result(fk_fallback)', eval: 'p_in * weight',
}]).get('fk_fallback')!;
export function builtinLibrary(): Library { return builtin; }

export function buildPlan(flame: Flame, library: Library): Plan {
  let size = 0;
  const notPreviewed = new Map<string, string>();
  let maxRandoms = 0;
  const sig: string[] = [];
  const take = (n: number) => { const o = size; size += n; return o; };

  const variation = (v: VariationInfo): VarPlan => {
    const fn = library.get(v.name);
    if (!fn) {
      notPreviewed.set(v.name, library.error(v.name) ?? 'not in the library');
      sig.push(`~${v.name}`);
      return { name: v.name, fn: LINEAR, fallback: true, inputs: [{ path: v.weightPath, def: 1 }], offset: take(1) };
    }
    maxRandoms = Math.max(maxRandoms, fn.def.nUnit + fn.def.nGauss);
    sig.push(`${fn.def.origin[0]}:${v.name}`);
    const byName = new Map(v.params.map((p) => [p.name, p.path]));
    return { name: v.name, fn, fallback: false, inputs: fn.def.inputs.map((p) => ({ path: byName.get(p.name) ?? null, def: p.def })), offset: take(fn.def.internals.length) };
  };
  const xform = (t: TransformInfo): XfPlan => {
    const list = (k: ListKind) => { sig.push(`[${k[1]}`); return t.lists[k].items.map(variation); };
    const preOff = take(6);
    const postOff = take(6);
    sig.push(`x${t.pre ? 1 : 0}${t.post ? 1 : 0}`);
    return { prefix: t.prefix, preOff, postOff, hasPre: !!t.pre, hasPost: !!t.post, preChain: list('pre_transforms'), sum: list('transforms'), postChain: list('post_transforms') };
  };

  const iterators: Plan['iterators'] = [];
  for (const it of flame.iterators) {
    if (!it.transform) continue;
    sig.push('|');
    const xf = xform(it.transform);
    iterators.push({ xf, colourOff: take(3), index: it.index });
  }
  sig.push('L');
  const lens = flame.camera.lens ? xform(flame.camera.lens) : null;
  return {
    iterators, lens, size: Math.max(1, size), signature: sig.join(''), maxRandoms,
    notPreviewed: Array.from(notPreviewed, ([name, reason]) => ({ name, reason })),
    width: flame.imaging.width, height: flame.imaging.height,
  };
}

/** value(path, component, fallback): the number of a parameter at the time being drawn. */
export type ValueOf = (path: string, comp: number, fallback: number) => number;

const RAD = Math.PI / 180;

export function fillFrame(plan: Plan, value: ValueOf, frame?: Frame): Frame {
  const n = plan.iterators.length;
  const f = frame && frame.P.length === plan.size && frame.cum.length === n * n ? frame : { P: new Float64Array(plan.size), cum: new Float64Array(n * n), camera: { x: 0, y: 0, rotate: 0, sensor: 1 } };
  const P = f.P;
  const scratch: number[] = [];
  const inputs: number[] = [];

  const affine = (prefix: string, o: number, present: boolean) => {
    if (!present) { P[o] = 1; P[o + 1] = 0; P[o + 2] = 0; P[o + 3] = 0; P[o + 4] = 1; P[o + 5] = 0; return; }
    const ax = value(`${prefix}.x_axis_angle`, 0, 0) * RAD;
    const lx = value(`${prefix}.x_axis_length`, 0, 1);
    const ay = value(`${prefix}.y_axis_angle`, 0, 90) * RAD;
    const ly = value(`${prefix}.y_axis_length`, 0, 1);
    P[o] = lx * Math.cos(ax); P[o + 1] = ly * Math.cos(ay); P[o + 2] = value(`${prefix}.offset`, 0, 0);
    P[o + 3] = lx * Math.sin(ax); P[o + 4] = ly * Math.sin(ay); P[o + 5] = value(`${prefix}.offset`, 1, 0);
  };
  const xform = (x: XfPlan) => {
    affine(`${x.prefix}.pre`, x.preOff, x.hasPre);
    affine(`${x.prefix}.post`, x.postOff, x.hasPost);
    for (const list of [x.preChain, x.sum, x.postChain]) {
      for (const v of list) {
        inputs.length = v.inputs.length;
        for (let i = 0; i < v.inputs.length; i++) { const p = v.inputs[i]; inputs[i] = p.path ? value(p.path, 0, p.def) : p.def; }
        v.fn.init(inputs, scratch);
        const k = v.fn.def.internals.length;
        for (let i = 0; i < k; i++) P[v.offset + i] = scratch[i];
      }
    }
  };

  const base: number[] = [];
  for (let i = 0; i < n; i++) {
    const it = plan.iterators[i];
    xform(it.xf);
    const pre = `iterators[${it.index}]`;
    P[it.colourOff] = value(`${pre}.shader.palette_index`, 0, 0);
    P[it.colourOff + 1] = value(`${pre}.shader.blend_speed`, 0, 0.5);
    P[it.colourOff + 2] = value(`${pre}.shader.opacity`, 0, 1);
    base[i] = Math.max(0, value(`${pre}.weights.base`, 0, 1));
  }
  if (plan.lens) xform(plan.lens);

  // Trap 12: the chance of i -> j is proportional to base(j) x (iterator i's weight for j).
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const w = base[j] * Math.max(0, value(`iterators[${plan.iterators[i].index}].weights.to[${plan.iterators[j].index}]`, 0, 1));
      sum += Number.isFinite(w) ? w : 0;
      f.cum[i * n + j] = sum;
    }
    for (let j = 0; j < n; j++) f.cum[i * n + j] = sum > 0 ? f.cum[i * n + j] / sum : (j + 1) / n;
    if (n) f.cum[i * n + n - 1] = 1;
  }
  f.camera.x = value('camera.pos', 0, 0);
  f.camera.y = value('camera.pos', 1, 0);
  f.camera.rotate = value('camera.rotate', 0, 0);
  f.camera.sensor = value('camera.sensor_width', 0, 4);
  return f;
}

/** The plan of a project's flame, with the picture size the project will export. */
export function planOf(ctx: Ctx, library: Library): Plan {
  const plan = buildPlan(ctx.flame, library);
  const s = ctx.project.settings;
  plan.width = s.imageWidth ?? plan.width;
  plan.height = s.imageHeight ?? plan.height;
  return plan;
}

/** The numbers of time t, from the one evaluation path (eval.ts). */
export function valuesAt(ctx: Ctx, t: number): ValueOf {
  return (path, comp, fallback) => {
    const p = ctx.flame.byPath.get(path);
    if (!p) return fallback;
    return channelValue(ctx, p.kind === 'vec2' ? `${path}.${comp ? 'y' : 'x'}` : path, t);
  };
}
