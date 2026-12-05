/**
 * Motions (spec 4.3): one-click starting points. Each writes ordinary keys or modifiers on the parameters it
 * is given, which can be edited afterwards like anything made by hand. All of them are pure functions of the
 * project; randomness comes from a seed.
 */
import { Flame, Param, splitChannel } from './chaos';
import { editable, newTrackFor, replaceTrack, trackOfChannel } from './edit';
import { Ctx, channelValue, makeCtx } from './eval';
import { Project } from './project';
import { Key, Modifier, Track, autoTangent, evalKeys, newId } from './tracks';

export interface Range { t0: number; t1: number }

export type Motion =
  | { kind: 'spin'; turns: number }
  | { kind: 'orbit'; radius: number; turns: number }
  | { kind: 'breathe'; amount: number; cycles: number }
  | { kind: 'drift'; amount: number; seed: number }
  | { kind: 'colourCycle'; amount: number; cycles: number }
  | { kind: 'push'; factor: number }
  | { kind: 'cameraSpin'; turns: number }
  | { kind: 'spiralZoom'; factor: number; turns: number; point: [number, number] }
  | { kind: 'shake'; amount: number; rate: number; seed: number };

export type MotionKind = Motion['kind'];

export const MOTION_NAMES: Record<MotionKind, string> = {
  spin: 'Spin', orbit: 'Orbit', breathe: 'Breathe', drift: 'Drift', colourCycle: 'Colour cycle',
  push: 'Camera push / pull', cameraSpin: 'Camera spin', spiralZoom: 'Spiral zoom', shake: 'Camera shake',
};

const AFFINE = /^(.*\.(?:pre|post))\.(?:x_axis_angle|x_axis_length|y_axis_angle|y_axis_length|offset\.[xy])$/;
const ITERATOR = /^iterators\[(\d+)\]/;

function unique<T>(list: T[]): T[] { return Array.from(new Set(list)); }
const has = (flame: Flame, channel: string) => !!splitChannel(flame, channel)?.param.animatable;

/** The channels a motion would write, given what is selected. Empty: the motion does not apply. */
export function motionTargets(flame: Flame, kind: MotionKind, channels: string[]): string[] {
  const affines = unique(channels.map((c) => AFFINE.exec(c)?.[1]).filter((p): p is string => !!p));
  const role = (c: string) => splitChannel(flame, c)?.param.role;
  let out: string[] = [];
  switch (kind) {
    case 'spin':
      // A triangle turns as one piece: both axes of every affine touched, plus any other angle selected.
      out = [...affines.flatMap((p) => [`${p}.x_axis_angle`, `${p}.y_axis_angle`]), ...channels.filter((c) => role(c) === 'angle' || role(c) === 'rotate')];
      break;
    case 'orbit':
      out = [...affines.flatMap((p) => [`${p}.offset.x`, `${p}.offset.y`]), ...(channels.some((c) => c.startsWith('camera.pos')) ? ['camera.pos.x', 'camera.pos.y'] : [])];
      break;
    case 'breathe':
      out = [...affines.flatMap((p) => [`${p}.x_axis_length`, `${p}.y_axis_length`]), ...channels.filter((c) => role(c) === 'length')];
      break;
    case 'drift':
      out = channels;
      break;
    case 'colourCycle':
      out = unique(channels.map((c) => ITERATOR.exec(c)?.[0]).filter((p): p is string => !!p)).map((p) => `${p}.shader.palette_index`);
      break;
    case 'push': out = ['camera.sensor_width']; break;
    case 'cameraSpin': out = ['camera.rotate']; break;
    case 'spiralZoom': out = ['camera.sensor_width', 'camera.rotate', 'camera.pos.x', 'camera.pos.y']; break;
    case 'shake': out = ['camera.pos.x', 'camera.pos.y']; break;
  }
  out = unique(out).filter((c) => has(flame, c));
  if ((kind === 'push' || kind === 'cameraSpin' || kind === 'spiralZoom' || kind === 'shake') && !channels.some((c) => c.startsWith('camera.'))) return [];
  if (kind === 'spiralZoom' && out.length < 4) return [];
  return out;
}

/** The motions that apply to a selection, in menu order. */
export function motionsFor(flame: Flame, channels: string[]): MotionKind[] {
  return (Object.keys(MOTION_NAMES) as MotionKind[]).filter((k) => motionTargets(flame, k, channels).length > 0);
}

function trackFor(project: Project, ctx: Ctx, channel: string): Track | null {
  const t = trackOfChannel(project, channel);
  return t ? editable(t) : newTrackFor(ctx, channel);
}

/** Replace the keys inside the range by the given ones; keys outside stay. */
function writeKeys(project: Project, ctx: Ctx, channel: string, range: Range, keys: Omit<Key, 'id'>[], props: Partial<Track> = {}): Project {
  const track = trackFor(project, ctx, channel);
  if (!track) return project;
  const eps = 1e-6;
  const kept = track.keys.filter((k) => k.t < range.t0 - eps || k.t > range.t1 + eps);
  const all = [...kept, ...keys.map((k) => ({ ...k, id: newId() }))].sort((a, b) => a.t - b.t);
  return replaceTrack(project, { ...track, ...props, keys: all });
}

/** Add a modifier made by a motion, replacing what the same motion made on this channel before. */
function writeMod(project: Project, ctx: Ctx, channel: string, gen: string, mods: Modifier[]): Project {
  const track = trackFor(project, ctx, channel) ?? null;
  if (!track) return project;
  // A native curve stays native under a modifier: only its keys would need converting.
  const base = trackOfChannel(project, channel) ?? track;
  return replaceTrack(project, { ...base, modifiers: [...base.modifiers.filter((m) => m.gen !== gen), ...mods.map((m) => ({ ...m, gen }))] });
}

function envOf(range: Range, length: number): { start: number; end: number; fadeIn: number; fadeOut: number } | null {
  return range.t0 <= 1e-9 && range.t1 >= length - 1e-9 ? null : { start: range.t0, end: range.t1, fadeIn: 0, fadeOut: 0 };
}

/** A natural size of change for a parameter: what "amount 1" means for drift. */
export function naturalAmp(param: Param, value: number): number {
  switch (param.role) {
    case 'angle': case 'rotate': return 20;
    case 'zoom': case 'length': return Math.max(0.02, Math.abs(value) * 0.15);
    case 'palette': return 0.05;
    case 'offset': case 'pos': return 0.15;
    default: return Math.max(0.05, Math.abs(value) * 0.2);
  }
}

const mix = (seed: number, i: number) => (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0;

export function applyMotion(project: Project, motion: Motion, channels: string[], range?: Range): Project {
  const ctx = makeCtx(project);
  const { flame } = ctx;
  const length = project.settings.length;
  const r: Range = range && range.t1 > range.t0 ? range : { t0: 0, t1: length };
  const span = r.t1 - r.t0;
  const targets = motionTargets(flame, motion.kind, channels);
  if (!targets.length || !(span > 0)) return project;
  const at = (c: string, t: number) => channelValue(ctx, c, t);
  // The keys alone, without what modifiers add: a motion writes keys where keys are.
  const keyed = (c: string, t: number) => { const tr = trackOfChannel(project, c); const sp = splitChannel(flame, c)!; const base = project.overrides[c] ?? sp.param.value[sp.comp]; return tr && !tr.native ? evalKeys(tr, t, base) : at(c, t); };
  let p = project;
  switch (motion.kind) {
    case 'spin': case 'cameraSpin':
      for (const c of targets) {
        const v0 = keyed(c, r.t0);
        p = writeKeys(p, ctx, c, r, [{ t: r.t0, v: v0, interp: 'linear' }, { t: r.t1, v: v0 + 360 * motion.turns, interp: 'smooth' }]);
      }
      break;
    case 'orbit': {
      const hz = motion.turns / span;
      for (const c of targets) {
        const isX = c.endsWith('.x');
        p = writeMod(p, ctx, c, 'orbit', [{ id: newId('m'), on: true, type: 'osc', shape: 'sine', rate: hz, unit: 'hz', amp: motion.radius, phase: isX ? 0.25 : 0, env: envOf(r, length) }]);
      }
      break;
    }
    case 'breathe':
      for (const c of targets) {
        p = writeMod(p, ctx, c, 'breathe', [{ id: newId('m'), on: true, type: 'osc', shape: 'sine', rate: motion.cycles / span, unit: 'hz', amp: motion.amount * Math.abs(at(c, r.t0)), phase: 0, env: envOf(r, length) }]);
      }
      break;
    case 'drift':
      targets.forEach((c, i) => {
        const sp = splitChannel(flame, c)!;
        p = writeMod(p, ctx, c, 'drift', [{ id: newId('m'), on: true, type: 'noise', seed: mix(motion.seed, i) % 100000, rate: 0.4, amp: motion.amount * naturalAmp(sp.param, at(c, r.t0)) }]);
      });
      break;
    case 'colourCycle':
      for (const c of targets) {
        // Whether Chaotica wraps palette_index past 0 or 1 is not measured: swing inside the table and clamp.
        p = writeMod(p, ctx, c, 'colourCycle', [
          { id: newId('m'), on: true, type: 'osc', shape: 'triangle', rate: motion.cycles / span, unit: 'hz', amp: motion.amount, phase: 0, env: envOf(r, length) },
          { id: newId('m'), on: true, type: 'clamp', min: 0, max: 1 },
        ]);
      }
      break;
    case 'push': {
      const s0 = keyed('camera.sensor_width', r.t0);
      p = writeKeys(p, ctx, 'camera.sensor_width', r, [{ t: r.t0, v: s0, interp: 'linear' }, { t: r.t1, v: s0 / motion.factor, interp: 'smooth' }], { log: true });
      break;
    }
    case 'spiralZoom': p = spiralZoom(p, ctx, motion, r, keyed); break;
    case 'shake':
      targets.forEach((c, i) => {
        p = writeMod(p, ctx, c, 'shake', [{ id: newId('m'), on: true, type: 'noise', seed: mix(motion.seed, i) % 100000, rate: motion.rate, amp: motion.amount * 0.02 * Math.abs(at('camera.sensor_width', r.t0)) }]);
      });
      break;
  }
  return p;
}

/**
 * Zoom and turn about a point of the picture that stays where it is. The camera's position then follows a
 * spiral: it is written as Bezier keys with the exact slopes, a key every sixteenth of a turn (at least 8).
 */
function spiralZoom(project: Project, ctx: Ctx, m: Extract<Motion, { kind: 'spiralZoom' }>, r: Range, keyed: (c: string, t: number) => number): Project {
  const span = r.t1 - r.t0;
  const s0 = keyed('camera.sensor_width', r.t0);
  const th0 = keyed('camera.rotate', r.t0);
  const cx0 = keyed('camera.pos.x', r.t0);
  const cy0 = keyed('camera.pos.y', r.t0);
  const w = ctx.project.settings.imageWidth ?? ctx.flame.imaging.width;
  const h = ctx.project.settings.imageHeight ?? ctx.flame.imaging.height;
  const [px, py] = m.point;
  // The camera (reference, trap 11): q = (x - cx, y + cy), r = R(rot) q, the picture spans sensor_width.
  const frame = (u: number) => {
    const s = s0 * Math.pow(m.factor, -u);
    const th = ((th0 + 360 * m.turns * u) * Math.PI) / 180;
    const rx = (px * s) / 2;
    const ry = (py * s * h) / (2 * w);
    // q = R(-th) r
    return { s, qx: rx * Math.cos(th) + ry * Math.sin(th), qy: -rx * Math.sin(th) + ry * Math.cos(th) };
  };
  const f0 = frame(0);
  const wx = f0.qx + cx0;
  const wy = f0.qy - cy0;
  const pos = (u: number): [number, number] => { const f = frame(u); return [wx - f.qx, f.qy - wy]; };
  let p = writeKeys(project, ctx, 'camera.sensor_width', r, [{ t: r.t0, v: s0, interp: 'linear' }, { t: r.t1, v: s0 / m.factor, interp: 'smooth' }], { log: true });
  p = writeKeys(p, ctx, 'camera.rotate', r, [{ t: r.t0, v: th0, interp: 'linear' }, { t: r.t1, v: th0 + 360 * m.turns, interp: 'smooth' }]);
  if (px === 0 && py === 0) return p;
  const n = Math.max(8, Math.ceil(Math.abs(m.turns) * 16));
  const d = 1e-5;
  for (const comp of [0, 1] as const) {
    const keys: Omit<Key, 'id'>[] = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const slope = (pos(Math.min(1, u + d))[comp] - pos(Math.max(0, u - d))[comp]) / ((Math.min(1, u + d) - Math.max(0, u - d)) * span);
      const step = span / n;
      keys.push({ t: r.t0 + u * span, v: pos(u)[comp], interp: i < n ? 'bezier' : 'smooth', ho: i < n ? [step / 3, (slope * step) / 3] : undefined, hi: i > 0 ? [-step / 3, (-slope * step) / 3] : undefined });
    }
    p = writeKeys(p, ctx, `camera.pos.${comp ? 'y' : 'x'}`, r, keys, { log: false });
  }
  return p;
}

// ---------------------------------------------------------------- loop maker

/**
 * Make the whole animation a seamless loop: every keyed track ends on its first value with the same slope
 * (angles may end whole turns away), and every oscillator and noise gets a period that divides the length.
 */
export function makeLoop(project: Project): { project: Project; changed: number } {
  const ctx = makeCtx(project);
  const L = project.settings.length;
  let changed = 0;
  const tracks = project.tracks.map((orig) => {
    if (orig.missing) return orig;
    let t = orig;
    const waves = t.modifiers.some((m) => m.type === 'osc' || m.type === 'noise');
    if (waves && !t.modifiers.some((m) => m.type === 'loopable')) t = { ...t, modifiers: [...t.modifiers, { id: newId('m'), on: true, type: 'loopable' }] };
    else if (waves && t.modifiers.some((m) => m.type === 'loopable' && !m.on)) t = { ...t, modifiers: t.modifiers.map((m) => (m.type === 'loopable' ? { ...m, on: true } : m)) };
    const sp = splitChannel(ctx.flame, t.channel);
    const hasKeys = !!t.native || t.keys.length > 0;
    if (sp && hasKeys) {
      t = editable(t);
      const base = project.overrides[t.channel] ?? sp.param.value[sp.comp];
      const turning = sp.param.role === 'angle' || sp.param.role === 'rotate';
      const v0 = evalKeys(t, 0, base);
      const vL = evalKeys(t, L, base);
      const end = turning ? v0 + 360 * Math.round((vL - v0) / 360) : v0;
      const eps = 1e-6;
      let keys = t.keys.filter((k) => k.t > eps && k.t < L - eps);
      const first = t.keys.find((k) => Math.abs(k.t) <= eps);
      const last = t.keys.find((k) => Math.abs(k.t - L) <= eps);
      const inner = keys;
      const k0: Key = first ? { ...first, v: v0 } : { id: newId(), t: 0, v: v0, interp: inner[0]?.interp === 'hold' ? 'hold' : 'smooth' };
      const kL: Key = last ? { ...last, v: end } : { id: newId(), t: L, v: end, interp: 'smooth' };
      keys = [k0, ...inner, kL];
      // The slope through the seam, as if the keys repeated: the neighbours are the second key and the one before last.
      const n = keys.length;
      if (n >= 3) {
        const val = t.log && keys.every((k) => k.v > 0) ? (k: Key) => Math.log(k.v) : (k: Key) => k.v;
        const shift = val(kL) - val(k0);
        const before: Key = { ...keys[n - 2], t: keys[n - 2].t - L, v: 0 };
        const seam = autoTangent([before, k0, keys[1]], 1, (k) => (k === before ? val(keys[n - 2]) - shift : val(k)));
        const h0 = keys[1].t - k0.t;
        const h1 = kL.t - keys[n - 2].t;
        if (k0.interp === 'smooth' || k0.interp === 'bezier') keys[0] = { ...k0, interp: 'bezier', ho: [h0 / 3, (seam * h0) / 3] };
        const prev = keys[n - 2];
        if (prev.interp === 'smooth' || prev.interp === 'bezier') {
          keys[n - 2] = { ...prev, interp: 'bezier' };
          keys[n - 1] = { ...kL, hi: [-h1 / 3, (-seam * h1) / 3] };
        }
      }
      const same = keys.length === orig.keys.length && keys.every((k, i) => { const o = orig.keys[i]; return o && o.t === k.t && o.v === k.v && o.interp === k.interp && String(o.ho) === String(k.ho) && String(o.hi) === String(k.hi); });
      if (!same) t = { ...t, keys };
      else if (t !== orig && !orig.native && t.modifiers === orig.modifiers) t = orig;
    }
    if (t !== orig) changed++;
    return t;
  });
  const loop = { on: true, start: 0, end: L };
  return { project: { ...project, tracks, loop }, changed };
}

// ---------------------------------------------------------------- dice

/** The seeds of every noise modifier on the given channels (all channels when none are given), by modifier id. */
export function seedsOf(project: Project, channels?: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of project.tracks) {
    if (channels && !channels.includes(t.channel)) continue;
    for (const m of t.modifiers) if (m.type === 'noise') out[m.id] = m.seed;
  }
  return out;
}

export function setSeeds(project: Project, seeds: Record<string, number>): Project {
  let any = false;
  const tracks = project.tracks.map((t) => {
    if (!t.modifiers.some((m) => m.type === 'noise' && m.id in seeds && seeds[m.id] !== m.seed)) return t;
    any = true;
    return { ...t, modifiers: t.modifiers.map((m) => (m.type === 'noise' && m.id in seeds ? { ...m, seed: seeds[m.id] } : m)) };
  });
  return any ? { ...project, tracks } : project;
}

/** New seeds for the noise on the given channels, all derived from one roll. */
export function rollSeeds(project: Project, roll: number, channels?: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  Object.keys(seedsOf(project, channels)).forEach((id, i) => { out[id] = mix(roll, i) % 100000; });
  return out;
}
