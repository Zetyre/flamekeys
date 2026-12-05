/**
 * The animation model (spec 4.1, 4.2): a track is a pure function of time made of keys (or a native Chaotica
 * curve), extrapolation before and after, and a stack of modifiers.
 */
import { LawCurve, evalPrepared, prepared } from './law';

export const EASE_NAMES = ['sine', 'quad', 'cubic', 'quart', 'expo', 'back', 'smootherstep'] as const;
export type EaseName = (typeof EASE_NAMES)[number];
export const EASE_DIRS = ['in', 'out', 'inout'] as const;
export type EaseDir = (typeof EASE_DIRS)[number];
export type Interp = 'smooth' | 'linear' | 'hold' | 'bezier' | `${EaseName}-${EaseDir}`;

export const ALL_INTERPS: Interp[] = [
  'smooth', 'linear', 'hold', 'bezier',
  ...EASE_NAMES.flatMap((n) => EASE_DIRS.map((d) => `${n}-${d}` as Interp)),
];

export interface Key {
  id: string;
  /** Seconds. */
  t: number;
  v: number;
  /** Interpolation of the segment that follows this key. */
  interp: Interp;
  /** Bezier handles as offsets from the key: out (dt > 0) and in (dt < 0). Missing = automatic. */
  ho?: [number, number];
  hi?: [number, number];
  /** Handles move independently. */
  broken?: boolean;
}

export type Extrap = 'hold' | 'slope' | 'loop' | 'pingpong';

export type WaveShape = 'sine' | 'triangle' | 'saw' | 'square';

interface ModBase {
  id: string;
  on: boolean;
  /** Set by a motion (section 4.3): applying the motion again replaces what it made before. */
  gen?: string;
}
export interface OscMod extends ModBase {
  type: 'osc';
  shape: WaveShape;
  /** With unit "hz": cycles per second. With "beats": the length of one cycle in beats. */
  rate: number;
  unit: 'hz' | 'beats';
  amp: number;
  /** In cycles, 0..1. */
  phase: number;
  /** Amplitude envelope: silent outside [start, end], fading over fadeIn / fadeOut seconds. */
  env?: { start: number; end: number; fadeIn: number; fadeOut: number } | null;
}
export interface NoiseMod extends ModBase {
  type: 'noise';
  seed: number;
  /** Changes of direction per second. */
  rate: number;
  amp: number;
}
export interface AudioMod extends ModBase {
  type: 'audio';
  band: 'low' | 'mid' | 'high' | 'full';
  attack: number;
  release: number;
  /** Added to the value at full energy. */
  amount: number;
}
export interface LinkMod extends ModBase {
  type: 'link';
  /** The channel followed: value = factor x source + offset. */
  source: string;
  factor: number;
  offset: number;
}
export interface ClampMod extends ModBase {
  type: 'clamp';
  min: number | null;
  max: number | null;
}
export interface LoopableMod extends ModBase {
  type: 'loopable';
}
export type Modifier = OscMod | NoiseMod | AudioMod | LinkMod | ClampMod | LoopableMod;

export interface NativeData extends LawCurve {
  knots: number[];
  values: number[];
  comps: 1;
  back: number[] | null;
  forw: number[] | null;
  wrapPeriod: number | null;
}

export interface Track {
  id: string;
  channel: string;
  keys: Key[];
  /** A curve read from the file, evaluated by Chaotica's law. When set, `keys` is empty. */
  native?: NativeData | null;
  pre: Extrap;
  post: Extrap;
  modifiers: Modifier[];
  muted?: boolean;
  /** Interpolate in log space (zoom, lengths in a morph). All key values must be positive. */
  log?: boolean;
  /** The parameter no longer exists in the base file (after "Update base"): kept, never exported. */
  missing?: boolean;
}

export interface TrackEnv {
  /** Animation length in seconds (for the loopable modifier). */
  length: number;
  bpm: number;
  /** The static value of the parameter in the base file. */
  base: number;
  /** Value of another channel (for link). */
  channel?: (channel: string, t: number, depth: number) => number;
  /** Smoothed energy 0..1 of an audio band at time t. */
  audio?: (band: AudioMod['band'], attack: number, release: number, t: number) => number;
}

let idCounter = 0;
export function newId(prefix = 'k'): string {
  idCounter = (idCounter + 1) % 0x7fffffff;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

// ---------------------------------------------------------------- easing

export function ease(name: EaseName, dir: EaseDir, u: number): number {
  if (dir === 'out') return 1 - easeIn(name, 1 - u);
  if (dir === 'inout') return u < 0.5 ? easeIn(name, 2 * u) / 2 : 1 - easeIn(name, 2 - 2 * u) / 2;
  return easeIn(name, u);
}

function easeIn(name: EaseName, u: number): number {
  switch (name) {
    case 'sine': return 1 - Math.cos((u * Math.PI) / 2);
    case 'quad': return u * u;
    case 'cubic': return u * u * u;
    case 'quart': return u * u * u * u;
    case 'expo': return u <= 0 ? 0 : (Math.pow(2, 10 * u) - 1) / 1023;
    case 'back': { const s = 1.70158; return u * u * ((s + 1) * u - s); }
    case 'smootherstep': return u * u * u * (u * (6 * u - 15) + 10);
  }
}

// ---------------------------------------------------------------- keys

/** Index of the last key with t <= time, or -1. */
export function keyIndexAt(keys: Key[], t: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Automatic tangent at key i: monotone (never overshoots), flat at the first and last key. */
export function autoTangent(keys: Key[], i: number, val: (k: Key) => number): number {
  if (i <= 0 || i >= keys.length - 1) return 0;
  const a = keys[i - 1];
  const b = keys[i];
  const c = keys[i + 1];
  const h0 = b.t - a.t;
  const h1 = c.t - b.t;
  if (h0 <= 0 || h1 <= 0) return 0;
  const d0 = (val(b) - val(a)) / h0;
  const d1 = (val(c) - val(b)) / h1;
  if (d0 * d1 <= 0) return 0;
  // Weighted harmonic mean (Fritsch-Butland): monotone on uneven keys.
  const w0 = 2 * h1 + h0;
  const w1 = h1 + 2 * h0;
  return (w0 + w1) / (w0 / d0 + w1 / d1);
}

function bezierHandles(keys: Key[], i: number, val: (k: Key) => number): { x1: number; y1: number; x2: number; y2: number } {
  const a = keys[i];
  const b = keys[i + 1];
  const h = b.t - a.t;
  const va = val(a);
  const vb = val(b);
  let x1: number, y1: number, x2: number, y2: number;
  if (a.ho) { x1 = a.ho[0]; y1 = a.ho[1]; } else { x1 = h / 3; y1 = (autoTangent(keys, i, val) * h) / 3; }
  if (b.hi) { x2 = b.hi[0]; y2 = b.hi[1]; } else { x2 = -h / 3; y2 = (-autoTangent(keys, i + 1, val) * h) / 3; }
  // Keep the curve a function of time: handles stay inside the segment.
  x1 = Math.min(Math.max(x1, 0), h);
  x2 = Math.max(Math.min(x2, 0), -h);
  return { x1, y1: va + y1, x2: h + x2, y2: vb + y2 };
}

function bezierValue(x1: number, y0: number, y1: number, x2: number, y2: number, y3: number, h: number, dt: number): number {
  // Solve x(s) = dt for the weighted cubic Bezier with x0 = 0, x3 = h. x(s) is monotone because 0 <= x1, x2 <= h.
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = h - cx - bx;
  let s = h > 0 ? dt / h : 0;
  for (let k = 0; k < 8; k++) {
    const x = ((ax * s + bx) * s + cx) * s - dt;
    if (Math.abs(x) < 1e-13 * (h || 1)) break;
    const d = (3 * ax * s + 2 * bx) * s + cx;
    if (Math.abs(d) < 1e-12) break;
    s -= x / d;
  }
  if (!(s >= 0 && s <= 1) || Math.abs(((ax * s + bx) * s + cx) * s - dt) > 1e-9 * (h || 1)) {
    let lo = 0;
    let hi = 1;
    for (let k = 0; k < 60; k++) {
      s = (lo + hi) / 2;
      if (((ax * s + bx) * s + cx) * s < dt) lo = s; else hi = s;
    }
    s = (lo + hi) / 2;
  }
  const m = 1 - s;
  return m * m * m * y0 + 3 * m * m * s * y1 + 3 * m * s * s * y2 + s * s * s * y3;
}

function segmentValue(keys: Key[], i: number, t: number, val: (k: Key) => number): number {
  const a = keys[i];
  const b = keys[i + 1];
  const h = b.t - a.t;
  const va = val(a);
  if (h <= 0) return va;
  const vb = val(b);
  const u = (t - a.t) / h;
  switch (a.interp) {
    case 'hold': return va;
    case 'linear': return va + (vb - va) * u;
    case 'smooth': {
      const m0 = autoTangent(keys, i, val);
      const m1 = autoTangent(keys, i + 1, val);
      const u2 = u * u;
      const u3 = u2 * u;
      return (2 * u3 - 3 * u2 + 1) * va + (u3 - 2 * u2 + u) * h * m0 + (-2 * u3 + 3 * u2) * vb + (u3 - u2) * h * m1;
    }
    case 'bezier': {
      const q = bezierHandles(keys, i, val);
      return bezierValue(q.x1, va, q.y1, q.x2, q.y2, vb, h, t - a.t);
    }
    default: {
      const dash = a.interp.lastIndexOf('-');
      return va + (vb - va) * ease(a.interp.slice(0, dash) as EaseName, a.interp.slice(dash + 1) as EaseDir, u);
    }
  }
}

/** Handles of the segment after key i as offsets from their keys, in value space (log when the track is). Smooth segments have the handles of their automatic tangents. */
export function segmentHandles(keys: Key[], i: number, val: (k: Key) => number): { out: [number, number]; in: [number, number] } | null {
  const a = keys[i];
  const b = keys[i + 1];
  if (!a || !b || (a.interp !== 'bezier' && a.interp !== 'smooth')) return null;
  const h = b.t - a.t;
  if (!(h > 0)) return null;
  if (a.interp === 'smooth') return { out: [h / 3, (autoTangent(keys, i, val) * h) / 3], in: [-h / 3, (-autoTangent(keys, i + 1, val) * h) / 3] };
  const q = bezierHandles(keys, i, val);
  return { out: [q.x1, q.y1 - val(a)], in: [q.x2 - h, q.y2 - val(b)] };
}

/** How a track's keys are interpolated: straight, or in log space when the track asks for it and every key allows it. */
export function valueSpace(track: Track): { val: (k: Key) => number; to: (v: number) => number; from: (x: number) => number; log: boolean } {
  const log = !!track.log && track.keys.every((k) => k.v > 0);
  return log ? { val: logVal, to: Math.log, from: Math.exp, log } : { val: identity, to: (v) => v, from: (x) => x, log };
}

/** Where the handles of key i sit, as [time, value]: `out` shapes the way to the next key, `in` the way from the one before. */
export function handlePoints(track: Track, i: number): { out: [number, number] | null; in: [number, number] | null } {
  const sp = valueSpace(track);
  const k = track.keys[i];
  if (!k) return { out: null, in: null };
  const after = segmentHandles(track.keys, i, sp.val);
  const before = segmentHandles(track.keys, i - 1, sp.val);
  return {
    out: after ? [k.t + after.out[0], sp.from(sp.val(k) + after.out[1])] : null,
    in: before ? [k.t + before.in[0], sp.from(sp.val(k) + before.in[1])] : null,
  };
}

const identity = (k: Key) => k.v;
const logVal = (k: Key) => Math.log(k.v);

/** Value of the keys alone at time t (no modifiers). `base` is returned when there are no keys. */
export function evalKeys(track: Track, t: number, base: number): number {
  const keys = track.keys;
  const n = keys.length;
  if (n === 0) return base;
  const useLog = !!track.log && keys.every((k) => k.v > 0);
  const val = useLog ? logVal : identity;
  const out = (x: number) => (useLog ? Math.exp(x) : x);
  if (n === 1) return keys[0].v;
  const t0 = keys[0].t;
  const t1 = keys[n - 1].t;
  const inside = (tt: number): number => {
    if (tt <= t0) return val(keys[0]);
    if (tt >= t1) return val(keys[n - 1]);
    return segmentValue(keys, keyIndexAt(keys, tt), tt, val);
  };
  if (t >= t0 && t <= t1) return out(inside(t));
  const mode = t < t0 ? track.pre : track.post;
  const span = t1 - t0;
  if (mode === 'hold' || span <= 0) return out(t < t0 ? val(keys[0]) : val(keys[n - 1]));
  if (mode === 'slope') {
    const d = span * 1e-5;
    if (t < t0) return out(val(keys[0]) + ((inside(t0 + d) - val(keys[0])) / d) * (t - t0));
    return out(val(keys[n - 1]) + ((val(keys[n - 1]) - inside(t1 - d)) / d) * (t - t1));
  }
  const rel = t - t0;
  const cycle = Math.floor(rel / span);
  let ph = rel - cycle * span;
  if (mode === 'pingpong' && (((cycle % 2) + 2) % 2) === 1) ph = span - ph;
  return out(inside(t0 + ph));
}

// ---------------------------------------------------------------- modifiers

export function wave(shape: WaveShape, cycles: number): number {
  const ph = cycles - Math.floor(cycles);
  switch (shape) {
    case 'sine': return Math.sin(2 * Math.PI * ph);
    case 'triangle': return ph < 0.25 ? 4 * ph : ph < 0.75 ? 2 - 4 * ph : 4 * ph - 4;
    case 'saw': return 2 * ph - 1;
    case 'square': return ph < 0.5 ? 1 : -1;
  }
}

function hash01(seed: number, i: number): number {
  // A small integer hash (seeded, stable everywhere): -1..1
  let h = (Math.imul(i | 0, 0x9e3779b1) ^ Math.imul((seed | 0) + 0x7f4a7c15, 0x85ebca6b)) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 0x7fffffff - 1;
}

/** Smooth seeded noise in -1..1; `period` (in lattice cells) makes it repeat. */
export function smoothNoise(seed: number, x: number, period = 0): number {
  const i = Math.floor(x);
  const f = x - i;
  const wrap = (k: number) => (period > 0 ? ((k % period) + period) % period : k);
  const p0 = hash01(seed, wrap(i - 1));
  const p1 = hash01(seed, wrap(i));
  const p2 = hash01(seed, wrap(i + 1));
  const p3 = hash01(seed, wrap(i + 2));
  // Catmull-Rom through the lattice values
  const v = p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
  return Math.max(-1, Math.min(1, v));
}

/** The oscillator's rate in cycles per second, after "beats" and "loopable". */
export function oscHz(m: OscMod, env: TrackEnv, loopable: boolean): number {
  let hz = m.unit === 'beats' ? (m.rate > 0 ? env.bpm / 60 / m.rate : 0) : m.rate;
  if (loopable && env.length > 0 && hz !== 0) {
    const cycles = Math.max(1, Math.round(Math.abs(hz) * env.length));
    hz = (Math.sign(hz) * cycles) / env.length;
  }
  return hz;
}

function applyModifiers(track: Track, v: number, t: number, env: TrackEnv, depth: number): number {
  const mods = track.modifiers;
  if (!mods.length) return v;
  const loopable = mods.some((m) => m.type === 'loopable' && m.on);
  for (const m of mods) {
    if (!m.on) continue;
    switch (m.type) {
      case 'osc': {
        let amp = m.amp;
        if (m.env) {
          const e = m.env;
          if (t < e.start || t > e.end) amp = 0;
          else {
            if (e.fadeIn > 0) amp *= Math.min(1, (t - e.start) / e.fadeIn);
            if (e.fadeOut > 0) amp *= Math.min(1, (e.end - t) / e.fadeOut);
          }
        }
        if (amp !== 0) v += amp * wave(m.shape, oscHz(m, env, loopable) * t + m.phase);
        break;
      }
      case 'noise': {
        let rate = m.rate;
        let period = 0;
        if (loopable && env.length > 0) {
          period = Math.max(1, Math.round(rate * env.length));
          rate = period / env.length;
        }
        v += m.amp * smoothNoise(m.seed, rate * t, period);
        break;
      }
      case 'audio':
        if (env.audio) v += m.amount * env.audio(m.band, m.attack, m.release, t);
        break;
      case 'link':
        if (env.channel && depth < 8) v = m.factor * env.channel(m.source, t, depth + 1) + m.offset;
        break;
      case 'clamp':
        if (m.min !== null && v < m.min) v = m.min;
        if (m.max !== null && v > m.max) v = m.max;
        break;
      case 'loopable':
        break;
    }
  }
  return v;
}

/** The track's value at time t. */
export function evalTrack(track: Track, t: number, env: TrackEnv, depth = 0): number {
  const v = track.native ? evalPrepared(prepared(track.native), t, 0) : evalKeys(track, t, env.base);
  return applyModifiers(track, v, t, env, depth);
}

/** True when the track is exactly the curve read from the file: it can be written back verbatim. */
export function isIntactNative(track: Track): boolean {
  return !!track.native && !track.modifiers.some((m) => m.on);
}

// ---------------------------------------------------------------- editing helpers (pure)

export function sortKeys(keys: Key[]): Key[] {
  return keys.slice().sort((a, b) => a.t - b.t);
}

/** Insert or replace a key at time t (keys closer than `merge` seconds are the same key). */
export function setKey(track: Track, t: number, v: number, interp?: Interp, merge = 1e-6): Track {
  const keys = track.keys.slice();
  const i = keys.findIndex((k) => Math.abs(k.t - t) <= merge);
  if (i >= 0) keys[i] = { ...keys[i], v };
  else {
    const prev = keyIndexAt(keys, t);
    keys.push({ id: newId(), t, v, interp: interp ?? (prev >= 0 ? keys[prev].interp : 'smooth') });
    keys.sort((a, b) => a.t - b.t);
  }
  return { ...track, keys };
}

export function emptyTrack(channel: string, log = false): Track {
  return { id: newId('t'), channel, keys: [], pre: 'hold', post: 'hold', modifiers: [], log: log || undefined };
}

/**
 * Turn a native curve into ordinary keys at its knots ("smooth" follows a tension-0 curve closely).
 * The keys get stable ids, so a selection made on the knots survives the conversion.
 */
export function nativeToKeys(track: Track): Track {
  const nat = track.native;
  if (!nat) return track;
  const keys: Key[] = nat.knots.map((t, i) => {
    const sharp = (nat.forw && nat.forw[i] >= 1) && (nat.back && i + 1 < nat.knots.length && nat.back[i + 1] >= 1);
    return { id: `${track.id}_n${i}`, t, v: nat.values[i], interp: (sharp ? 'linear' : 'smooth') as Interp };
  });
  return { ...track, native: null, keys };
}
