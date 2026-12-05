/**
 * One evaluation path for everything: the preview, the checks and the export all ask channelValue().
 * (Promise 2: the motion shown is the motion exported.)
 */
import { Flame, Param, channelsOf, openFlame, splitChannel } from './chaos';
import { Project } from './project';
import { AudioMod, Track, TrackEnv, evalTrack } from './tracks';
import { MorphEval, makeMorph } from './morph';

export interface Ctx {
  project: Project;
  flame: Flame;
  /** The active track of each channel (not muted, not missing). */
  trackOf: Map<string, Track>;
  morph: MorphEval | null;
  audio: ((band: AudioMod['band'], attack: number, release: number, t: number) => number) | undefined;
}

const flameCache = new Map<string, { src: string; ifs: number; flame: Flame }>();
/** Parse a source once (sources are large immutable strings; a few are alive at a time). */
export function flameOf(source: string, ifsIndex: number): Flame {
  const key = `${ifsIndex}:${source.length}:${source.slice(0, 64)}:${hashString(source)}`;
  const hit = flameCache.get(key);
  if (hit && hit.src === source) return hit.flame;
  const flame = openFlame(source, ifsIndex);
  flameCache.set(key, { src: source, ifs: ifsIndex, flame });
  if (flameCache.size > 12) flameCache.delete(flameCache.keys().next().value as string);
  return flame;
}

const hashMemo = new Map<string, number>();
function hashString(s: string): number {
  // Sampled FNV: cheap for 100 KB sources, good enough to tell project states apart (equality is checked after).
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(s.length / 4096));
  for (let i = 0; i < s.length; i += step) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
void hashMemo;

const ctxCache = new WeakMap<Project, Ctx>();

export function makeCtx(project: Project): Ctx {
  const hit = ctxCache.get(project);
  if (hit) return hit;
  const flame = flameOf(project.source, project.ifsIndex);
  const trackOf = new Map<string, Track>();
  for (const t of project.tracks) {
    if (t.muted || t.missing || trackOf.has(t.channel)) continue;
    if (!t.native && !t.keys.length && !t.modifiers.some((m) => m.on)) continue;
    trackOf.set(t.channel, t);
  }
  const ctx: Ctx = { project, flame, trackOf, morph: null, audio: makeAudio(project) };
  ctx.morph = makeMorph(ctx);
  ctxCache.set(project, ctx);
  return ctx;
}

/** The static value of a channel in the base file, with the user's un-keyed changes. */
export function baseValue(ctx: Ctx, param: Param, comp: number): number {
  const ch = param.kind === 'vec2' ? `${param.path}.${comp ? 'y' : 'x'}` : param.path;
  const o = ctx.project.overrides[ch];
  return o !== undefined ? o : param.value[comp];
}

export function channelValue(ctx: Ctx, channel: string, t: number, depth = 0): number {
  const sp = splitChannel(ctx.flame, channel);
  if (!sp) return 0;
  return paramValue(ctx, sp.param, sp.comp, channel, t, depth);
}

function paramValue(ctx: Ctx, param: Param, comp: number, channel: string, t: number, depth: number): number {
  const base = baseValue(ctx, param, comp);
  const track = ctx.trackOf.get(channel);
  const morphed = ctx.morph ? ctx.morph.value(param, comp, t) : undefined;
  if (!track) return morphed !== undefined ? morphed : base;
  const env: TrackEnv = {
    length: ctx.project.settings.length,
    bpm: ctx.project.tempo.bpm,
    base,
    channel: (ch, tt, d) => channelValue(ctx, ch, tt, d),
    audio: ctx.audio,
  };
  const v = evalTrack(track, t, env, depth);
  // Ordinary tracks ride on top of a morph as offsets from the base value.
  return morphed !== undefined ? morphed + (v - base) : v;
}

/** Values of all components of a parameter at time t. */
export function valuesOf(ctx: Ctx, param: Param, t: number): number[] {
  if (param.kind === 'vec2') {
    return [paramValue(ctx, param, 0, `${param.path}.x`, t, 0), paramValue(ctx, param, 1, `${param.path}.y`, t, 0)];
  }
  return [paramValue(ctx, param, 0, param.path, t, 0)];
}

/** True when the channel's value can change over time. */
export function isAnimated(ctx: Ctx, param: Param): boolean {
  if (!param.animatable) return false;
  for (const ch of channelsOf(param)) if (ctx.trackOf.has(ch)) return true;
  return !!ctx.morph && ctx.morph.affects(param);
}

// ---------------------------------------------------------------- audio envelopes

export function decodeBand(b64: string): Uint8Array {
  if (typeof atob === 'function') {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export function encodeBand(data: Uint8Array): string {
  if (typeof btoa === 'function') {
    let s = '';
    for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000) as unknown as number[]);
    return btoa(s);
  }
  return Buffer.from(data).toString('base64');
}

/** Attack/release follower over a raw 0..1 envelope sampled at `rate` Hz. */
export function follow(raw: ArrayLike<number>, rate: number, attack: number, release: number, scale = 1): Float32Array {
  const out = new Float32Array(raw.length);
  const ka = attack > 0 ? 1 - Math.exp(-1 / (attack * rate)) : 1;
  const kr = release > 0 ? 1 - Math.exp(-1 / (release * rate)) : 1;
  let y = 0;
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i] * scale;
    y += (x - y) * (x > y ? ka : kr);
    out[i] = y;
  }
  return out;
}

function makeAudio(project: Project): Ctx['audio'] {
  const a = project.audio;
  if (!a || !a.bands) return undefined;
  const raw: Partial<Record<AudioMod['band'], Uint8Array>> = {};
  const smooth = new Map<string, Float32Array>();
  return (band, attack, release, t) => {
    const key = `${band}:${attack}:${release}`;
    let env = smooth.get(key);
    if (!env) {
      const r = raw[band] ?? (raw[band] = decodeBand(a.bands![band]));
      env = follow(r, a.rate, attack, release, 1 / 255);
      smooth.set(key, env);
    }
    const x = t * a.rate;
    if (x <= 0) return env.length ? env[0] : 0;
    if (x >= env.length - 1) return env.length ? env[env.length - 1] : 0;
    const i = Math.floor(x);
    return env[i] + (env[i + 1] - env[i]) * (x - i);
  };
}
