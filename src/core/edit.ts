/**
 * Editing operations on a project: pure functions (project in, project out), so every gesture is one undo step
 * and everything can be tested without the interface.
 */
import { Param, channelsOf, splitChannel } from './chaos';
import { Ctx, baseValue, channelValue, makeCtx } from './eval';
import { Project, defaultLog } from './project';
import { Extrap, Interp, Key, Modifier, Track, emptyTrack, evalKeys, keyIndexAt, nativeToKeys, newId, segmentHandles, valueSpace } from './tracks';

export interface ClipKey {
  /** Channel the key came from. */
  channel: string;
  /** Time relative to the first copied key. */
  dt: number;
  v: number;
  interp: Interp;
  ho?: [number, number];
  hi?: [number, number];
  broken?: boolean;
}

/** Keys of a native curve get stable ids, so a selection made on its knots survives the conversion to keys. */
export function nativeKeyId(trackId: string, i: number): string {
  return `${trackId}_n${i}`;
}

/** The keys a track shows: its own, or its native knots as read-only stand-ins. */
export function shownKeys(track: Track): Key[] {
  if (!track.native) return track.keys;
  const nat = track.native;
  return nat.knots.map((t, i) => ({ id: nativeKeyId(track.id, i), t, v: nat.values[i], interp: 'smooth' as Interp }));
}

/** A native track as ordinary keys (stable ids). Anything else is returned as it is. */
export const editable = nativeToKeys;

export function trackOfChannel(project: Project, channel: string): Track | undefined {
  return project.tracks.find((t) => t.channel === channel && !t.missing);
}

export function replaceTrack(project: Project, track: Track): Project {
  let found = false;
  const tracks = project.tracks.map((t) => { if (t.id === track.id) { found = true; return track; } return t; });
  if (!found) tracks.push(track);
  return { ...project, tracks };
}

function mapTracks(project: Project, f: (t: Track) => Track | null): Project {
  let changed = false;
  const tracks: Track[] = [];
  for (const t of project.tracks) {
    const r = f(t);
    if (r !== t) changed = true;
    if (r) tracks.push(r);
  }
  return changed ? { ...project, tracks } : project;
}

function sorted(keys: Key[]): Key[] {
  return keys.slice().sort((a, b) => a.t - b.t);
}

/** Keys at the same time collapse: the later one in the list wins (a moved key replaces the one it lands on). */
function dedupe(keys: Key[], keep: Set<string>, eps = 1e-6): Key[] {
  const out: Key[] = [];
  for (const k of sorted(keys)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.t - k.t) <= eps) {
      if (keep.has(k.id) || !keep.has(last.id)) out[out.length - 1] = k;
    } else out.push(k);
  }
  return out;
}

export function newTrackFor(ctx: Ctx, channel: string): Track | null {
  const sp = splitChannel(ctx.flame, channel);
  if (!sp || !sp.param.animatable) return null;
  return emptyTrack(channel, defaultLog(sp.param));
}

/**
 * The artist changes a value at the playhead. With auto-key a key appears there; without it an animated
 * parameter is offset as a whole and a still one just changes.
 */
export function setValue(project: Project, channel: string, t: number, value: number, autoKey: boolean, mergeWindow = 1e-6): Project {
  const ctx = makeCtx(project);
  const sp = splitChannel(ctx.flame, channel);
  if (!sp || !Number.isFinite(value)) return project;
  const existing = trackOfChannel(project, channel);
  const animated = !!existing && (!!existing.native || existing.keys.length > 0 || existing.modifiers.some((m) => m.on));
  if (!sp.param.animatable || (!autoKey && !animated)) {
    return { ...project, overrides: { ...project.overrides, [channel]: value } };
  }
  const base = baseValue(ctx, sp.param, sp.comp);
  const track = editable(existing ?? newTrackFor(ctx, channel)!);
  // Whatever sits on top of the keys (modifiers, a morph) stays: the keys move by the difference.
  const delta = value - (existing && !existing.muted ? channelValue(ctx, channel, t) : evalKeys(track, t, base));
  if (!autoKey) {
    if (!track.keys.length) return { ...replaceTrack(project, track), overrides: { ...project.overrides, [channel]: base + delta } };
    return replaceTrack(project, { ...track, keys: track.keys.map((k) => ({ ...k, v: k.v + delta })) });
  }
  const now = evalKeys(track, t, base) + delta;
  const keys = track.keys.slice();
  const i = keys.findIndex((k) => Math.abs(k.t - t) <= mergeWindow);
  if (i >= 0) keys[i] = { ...keys[i], v: now };
  else {
    const prev = keyIndexAt(keys, t);
    keys.push({ id: newId(), t, v: now, interp: prev >= 0 ? keys[prev].interp : 'smooth' });
  }
  return replaceTrack(project, { ...track, keys: sorted(keys) });
}

/** K: a key at the playhead holding the current value; pressed on a key, it removes that key. */
export function toggleKey(project: Project, channel: string, t: number, mergeWindow = 1e-6): Project {
  const ctx = makeCtx(project);
  const existing = trackOfChannel(project, channel);
  if (existing && !existing.native) {
    const hit = existing.keys.find((k) => Math.abs(k.t - t) <= mergeWindow);
    if (hit) return replaceTrack(project, { ...existing, keys: existing.keys.filter((k) => k !== hit) });
  }
  const sp = splitChannel(ctx.flame, channel);
  if (!sp || !sp.param.animatable) return project;
  const base = baseValue(ctx, sp.param, sp.comp);
  const track = editable(existing ?? newTrackFor(ctx, channel)!);
  if (track.keys.some((k) => Math.abs(k.t - t) <= mergeWindow)) return replaceTrack(project, track);
  const prev = keyIndexAt(track.keys, t);
  const key: Key = { id: newId(), t, v: evalKeys(track, t, base), interp: prev >= 0 ? track.keys[prev].interp : 'smooth' };
  return replaceTrack(project, { ...track, keys: sorted([...track.keys, key]) });
}

export function hasKeyAt(track: Track | undefined, t: number, window = 1e-6): boolean {
  return !!track && shownKeys(track).some((k) => Math.abs(k.t - t) <= window);
}

/** Tracks that hold any of the selected keys, made editable. */
function touch(project: Project, ids: Set<string>, f: (t: Track) => Track): Project {
  return mapTracks(project, (t) => {
    if (t.missing) return t;
    const shown = shownKeys(t);
    if (!shown.some((k) => ids.has(k.id))) return t;
    return f(editable(t));
  });
}

/** Move the selected keys in time and value. `snap` maps a time to the time it should land on. */
export function moveKeys(project: Project, ids: Set<string>, dt: number, dv: number | ((track: Track) => number), snap?: (t: number) => number): Project {
  if (!ids.size || (dt === 0 && dv === 0 && !snap)) return project;
  return touch(project, ids, (t) => {
    const d = typeof dv === 'number' ? dv : dv(t);
    return { ...t, keys: dedupe(t.keys.map((k) => (ids.has(k.id) ? { ...k, t: Math.max(0, snap ? snap(k.t + dt) : k.t + dt), v: k.v + d } : k)), ids) };
  });
}

/**
 * Drag one handle of a key to a time and value (graph mode). A smooth segment becomes a Bezier one with the same shape
 * first. Unless the key's handles are broken (or `breakIt`), the handle on the other side keeps its length in time and
 * turns to stay in line.
 */
export function setHandle(project: Project, keyId: string, side: 'in' | 'out', t: number, v: number, breakIt = false): Project {
  const found = project.tracks.find((tr) => !tr.native && tr.keys.some((k) => k.id === keyId));
  if (!found) return project;
  const sp = valueSpace(found);
  const keys = found.keys.map((k) => ({ ...k }));
  const i = keys.findIndex((k) => k.id === keyId);
  const seg = side === 'out' ? i : i - 1;
  /** Make segment s a Bezier one whose two handles are written down. */
  const settle = (s: number): boolean => {
    const h = segmentHandles(found.keys, s, sp.val);
    if (!h) return false;
    keys[s].interp = 'bezier';
    keys[s].ho = keys[s].ho && found.keys[s].interp === 'bezier' ? keys[s].ho : h.out;
    keys[s + 1].hi = keys[s + 1].hi && found.keys[s].interp === 'bezier' ? keys[s + 1].hi : h.in;
    return true;
  };
  if (!settle(seg)) return project;
  const k = keys[i];
  const span = keys[seg + 1].t - keys[seg].t;
  const dy = sp.to(sp.log ? Math.max(v, 1e-12) : v) - sp.val(k);
  const dx = side === 'out' ? Math.min(span, Math.max(span * 1e-3, t - k.t)) : Math.max(-span, Math.min(-span * 1e-3, t - k.t));
  if (side === 'out') k.ho = [dx, dy]; else k.hi = [dx, dy];
  if (breakIt) k.broken = true;
  if (!k.broken) {
    const other = side === 'out' ? i - 1 : i;
    if (settle(other)) {
      const slope = dy / dx;
      if (side === 'out') k.hi = [k.hi![0], slope * k.hi![0]]; else k.ho = [k.ho![0], slope * k.ho![0]];
    }
  }
  return replaceTrack(project, { ...found, keys });
}

/** Scale the selected keys in time about a pivot. */
export function scaleKeys(project: Project, ids: Set<string>, pivot: number, factor: number, snap?: (t: number) => number): Project {
  if (!ids.size || factor === 1) return project;
  return touch(project, ids, (t) => {
    const keys = t.keys.map((k) => {
      if (!ids.has(k.id)) return k;
      const nt = Math.max(0, pivot + (k.t - pivot) * factor);
      const f = Math.abs(factor);
      return { ...k, t: snap ? snap(nt) : nt, ho: k.ho ? [k.ho[0] * f, k.ho[1]] as [number, number] : k.ho, hi: k.hi ? [k.hi[0] * f, k.hi[1]] as [number, number] : k.hi };
    });
    return { ...t, keys: dedupe(keys, ids) };
  });
}

export function deleteKeys(project: Project, ids: Set<string>): Project {
  if (!ids.size) return project;
  return touch(project, ids, (t) => ({ ...t, keys: t.keys.filter((k) => !ids.has(k.id)) }));
}

/** Mirror the selected keys in time within their own span (the motion plays backwards). */
export function reverseKeys(project: Project, ids: Set<string>): Project {
  const times: number[] = [];
  for (const t of project.tracks) for (const k of shownKeys(t)) if (ids.has(k.id)) times.push(k.t);
  if (times.length < 2) return project;
  const lo = Math.min(...times);
  const hi = Math.max(...times);
  return touch(project, ids, (t) => {
    const sel = t.keys.filter((k) => ids.has(k.id));
    // The interpolation belongs to the segment after a key: reversed, each key takes the one of its predecessor.
    const interpOf = new Map<string, Interp>();
    sel.forEach((k, i) => interpOf.set(k.id, i > 0 ? sel[i - 1].interp : k.interp));
    const keys = t.keys.map((k) => {
      if (!ids.has(k.id)) return k;
      return {
        ...k, t: lo + hi - k.t, interp: interpOf.get(k.id)!,
        ho: k.hi ? [-k.hi[0], k.hi[1]] as [number, number] : undefined,
        hi: k.ho ? [-k.ho[0], k.ho[1]] as [number, number] : undefined,
      };
    });
    return { ...t, keys: dedupe(keys, ids) };
  });
}

export function setKeyProps(project: Project, ids: Set<string>, props: Partial<Pick<Key, 't' | 'v' | 'interp' | 'ho' | 'hi' | 'broken'>>): Project {
  if (!ids.size) return project;
  return touch(project, ids, (t) => ({ ...t, keys: dedupe(t.keys.map((k) => (ids.has(k.id) ? { ...k, ...props } : k)), ids) }));
}

/** Per-key change (the graph's handle drags, "+1 turn"). */
export function mapKeys(project: Project, ids: Set<string>, f: (k: Key, track: Track) => Key): Project {
  if (!ids.size) return project;
  return touch(project, ids, (t) => ({ ...t, keys: dedupe(t.keys.map((k) => (ids.has(k.id) ? f(k, t) : k)), ids) }));
}

export function copyKeys(project: Project, ids: Set<string>): ClipKey[] {
  const out: (ClipKey & { t: number })[] = [];
  for (const t of project.tracks) {
    if (t.missing) continue;
    for (const k of shownKeys(t)) {
      if (ids.has(k.id)) out.push({ channel: t.channel, t: k.t, dt: 0, v: k.v, interp: k.interp, ho: k.ho, hi: k.hi, broken: k.broken });
    }
  }
  if (!out.length) return [];
  const t0 = Math.min(...out.map((k) => k.t));
  return out.map(({ t, ...k }) => ({ ...k, dt: t - t0 }));
}

/**
 * Paste keys at a time. Onto their own channels by default; when `targets` is given and the clipboard holds one
 * channel, onto each target (paste across parameters); when it holds several, they map in order.
 */
export function pasteKeys(project: Project, clip: ClipKey[], at: number, targets?: string[]): { project: Project; ids: Set<string> } {
  const ids = new Set<string>();
  if (!clip.length) return { project, ids };
  const ctx = makeCtx(project);
  const sources = Array.from(new Set(clip.map((k) => k.channel)));
  const plan: { from: string; to: string }[] = [];
  if (targets && targets.length) {
    if (sources.length === 1) for (const to of targets) plan.push({ from: sources[0], to });
    else sources.forEach((from, i) => { if (targets[i]) plan.push({ from, to: targets[i] }); });
  } else for (const from of sources) plan.push({ from, to: from });
  let out = project;
  for (const { from, to } of plan) {
    const base = trackOfChannel(out, to) ?? newTrackFor(ctx, to);
    if (!base) continue;
    const track = editable(base);
    const added: Key[] = clip.filter((k) => k.channel === from).map((k) => {
      const id = newId();
      ids.add(id);
      return { id, t: at + k.dt, v: k.v, interp: k.interp, ho: k.ho, hi: k.hi, broken: k.broken };
    });
    out = replaceTrack(out, { ...track, keys: dedupe([...track.keys, ...added], ids) });
  }
  return { project: out, ids };
}

/** Stagger: offset the selected keys per iterator by a time step (cascades). */
export function staggerKeys(project: Project, ids: Set<string>, step: number): Project {
  const order: number[] = [];
  const itOf = (channel: string): number => {
    const m = /^iterators\[(\d+)\]/.exec(channel);
    return m ? Number(m[1]) : -1;
  };
  for (const t of project.tracks) if (shownKeys(t).some((k) => ids.has(k.id))) { const i = itOf(t.channel); if (!order.includes(i)) order.push(i); }
  order.sort((a, b) => a - b);
  return touch(project, ids, (t) => {
    const shift = order.indexOf(itOf(t.channel)) * step;
    if (!shift) return t;
    return { ...t, keys: dedupe(t.keys.map((k) => (ids.has(k.id) ? { ...k, t: Math.max(0, k.t + shift) } : k)), ids) };
  });
}

// ---------------------------------------------------------------- tracks

export function setTrackProps(project: Project, channel: string, props: Partial<Pick<Track, 'pre' | 'post' | 'muted' | 'log'>>): Project {
  const t = trackOfChannel(project, channel);
  if (!t) return project;
  return replaceTrack(project, { ...t, ...props });
}

export function setExtrap(project: Project, channel: string, side: 'pre' | 'post', mode: Extrap): Project {
  const t = trackOfChannel(project, channel);
  return t ? replaceTrack(project, { ...editable(t), [side]: mode }) : project;
}

export function addModifier(project: Project, channel: string, modifier: Modifier): Project {
  const ctx = makeCtx(project);
  const t = trackOfChannel(project, channel) ?? newTrackFor(ctx, channel);
  if (!t) return project;
  return replaceTrack(project, { ...t, modifiers: [...t.modifiers, modifier] });
}

export function updateModifier(project: Project, channel: string, id: string, props: Partial<Modifier>): Project {
  const t = trackOfChannel(project, channel);
  if (!t) return project;
  return replaceTrack(project, { ...t, modifiers: t.modifiers.map((m) => (m.id === id ? ({ ...m, ...props } as Modifier) : m)) });
}

export function removeModifier(project: Project, channel: string, id: string): Project {
  const t = trackOfChannel(project, channel);
  if (!t) return project;
  return replaceTrack(project, { ...t, modifiers: t.modifiers.filter((m) => m.id !== id) });
}

export function moveModifier(project: Project, channel: string, id: string, dir: -1 | 1): Project {
  const t = trackOfChannel(project, channel);
  if (!t) return project;
  const i = t.modifiers.findIndex((m) => m.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= t.modifiers.length) return project;
  const mods = t.modifiers.slice();
  [mods[i], mods[j]] = [mods[j], mods[i]];
  return replaceTrack(project, { ...t, modifiers: mods });
}

/** Clear animation: for some channels, or (no channels given) the whole project. Values stay as they are at `t`. */
export function clearAnimation(project: Project, channels?: string[], keepValueAt?: number): Project {
  const ctx = makeCtx(project);
  const set = channels ? new Set(channels) : null;
  const overrides = { ...project.overrides };
  const tracks = project.tracks.filter((t) => {
    if (set && !set.has(t.channel)) return true;
    if (keepValueAt !== undefined && !t.missing) overrides[t.channel] = channelValue(ctx, t.channel, keepValueAt);
    return false;
  });
  const out = { ...project, tracks, overrides };
  return set ? out : { ...out, stateKeys: [] };
}

export function channelsOfParam(p: Param): string[] {
  return channelsOf(p);
}

/** Angles: move a key by whole turns, or bring it to the nearest equivalent of the key before it. */
export function turnKey(project: Project, ids: Set<string>, how: 1 | -1 | 'shortest'): Project {
  return touch(project, ids, (t) => ({
    ...t,
    keys: t.keys.map((k, i) => {
      if (!ids.has(k.id)) return k;
      if (how !== 'shortest') return { ...k, v: k.v + 360 * how };
      if (i === 0) return k;
      const prev = t.keys[i - 1].v;
      const d = k.v - prev;
      return { ...k, v: prev + (d - 360 * Math.round(d / 360)) };
    }),
  }));
}
