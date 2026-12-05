/** The fixes offered by the checks (spec 6): pure functions from a project to a project. */
import { Flame, ListKind, openFlame, splitChannel } from './chaos';
import { FixAction } from './checks';
import { channelValue, flameOf, makeCtx } from './eval';
import { formatNumber } from './num';
import { Project } from './project';
import { ClampMod, Key, Track, evalTrack, nativeToKeys, newId, setKey } from './tracks';
import { Splice, applySplices, indentOf, startsLine } from './xml';

export interface FixResult {
  project: Project;
  /** What was done, for the status line. */
  message: string;
  /** Text to put on the clipboard (the "copy" fix). */
  copy?: string;
}

export function applyFix(project: Project, action: FixAction, playhead = 0): FixResult {
  const ctx = makeCtx(project);
  const flame = ctx.flame;
  const s = project.settings;
  switch (action.type) {
    case 'tolerance':
      return { project: { ...project, settings: { ...s, tolerance: action.mode } }, message: `Tolerance set to ${action.mode}.` };
    case 'freeze': {
      const p = flame.byPath.get(action.path);
      if (!p || !p.curve) return { project, message: 'Nothing to freeze.' };
      const period = flame.anim.wrap && flame.anim.length ? flame.anim.length : null;
      const v = evalNative(p.curve, playhead, period);
      return { project: { ...project, overrides: { ...project.overrides, [action.path]: v } }, message: `${p.label} frozen at ${formatNumber(v)}.` };
    }
    case 'roundLength':
      return { project: { ...project, settings: { ...s, length: Math.max(1, Math.ceil(s.length)) } }, message: `Length set to ${Math.max(1, Math.ceil(s.length))} s.` };
    case 'minimums':
      return { project: { ...project, settings: { ...s, length: Math.max(3, Math.ceil(s.length)), fps: Math.max(5, s.fps) } }, message: 'Length and frame rate set to at least 3 s and 5 fps.' };
    case 'exposureOneFrame':
      return { project: { ...project, settings: { ...s, exposureTime: 1 / s.fps } }, message: 'Exposure set to one frame.' };
    case 'clamp': {
      const tracks = project.tracks.map((t) => {
        if (t.channel !== action.channel || t.missing) return t;
        const mod: ClampMod = { id: newId('m'), type: 'clamp', on: true, min: action.min, max: action.max };
        const base = t.native ? nativeToKeys(t) : t;
        return { ...base, modifiers: [...base.modifiers.filter((m) => m.type !== 'clamp'), mod] };
      });
      return { project: { ...project, tracks }, message: 'Clamp added.' };
    }
    case 'resamplePalette':
      return resamplePalette(project, flame);
    case 'copy':
      return { project, message: 'List copied.', copy: action.text };
    case 'zoomOut': {
      const ch = 'camera.sensor_width';
      if (!splitChannel(flame, ch)) return { project, message: 'This flame has no camera zoom.' };
      const now = channelValue(ctx, ch, action.time);
      let found = false;
      let tracks = project.tracks.map((t) => {
        if (t.channel !== ch || t.missing) return t;
        found = true;
        return setKey(t.native ? nativeToKeys(t) : t, action.time, now * action.factor, undefined, 0.5 / s.fps);
      });
      if (!found) {
        // A still camera: zoom the whole animation out.
        return { project: { ...project, overrides: { ...project.overrides, [ch]: now * action.factor } }, message: `Zoomed out x${round3(action.factor)}.` };
      }
      tracks = tracks.slice();
      return { project: { ...project, tracks }, message: `Zoom key at ${round3(action.time)} s moved out x${round3(action.factor)}.` };
    }
    case 'bakeNative': {
      const set = new Set(action.channels);
      const tracks = project.tracks.map((t) => (t.native && set.has(t.channel) ? bakeTrack(project, t) : t));
      return { project: { ...project, tracks }, message: `${set.size} curve${set.size === 1 ? '' : 's'} baked to keys.` };
    }
    case 'deleteTrack':
      return { project: { ...project, tracks: project.tracks.filter((t) => t.id !== action.trackId) }, message: 'Track deleted.' };
    case 'reassignTrack':
      // Reassigning needs a target chosen by the user: the app asks and calls reassignTrack().
      return { project, message: 'Choose the parameter this track should animate.' };
    case 'moveToSum':
      return moveToSum(project, flame, action.path);
  }
}

const round3 = (x: number) => Math.round(x * 1000) / 1000;

function evalNative(curve: NonNullable<Flame['params'][number]['curve']>, t: number, wrapPeriod: number | null): number {
  // Imaging curves are scalar; evaluated by the law like any native curve.
  const tr: Track = {
    id: 'x', channel: '', keys: [], pre: 'hold', post: 'hold', modifiers: [],
    native: { knots: curve.knots, values: curve.knots.map((_, i) => curve.values[i * curve.comps]), comps: 1, back: curve.back, forw: curve.forw, wrapPeriod },
  };
  return makeNativeEval(tr)(t);
}

function makeNativeEval(tr: Track): (t: number) => number {
  const env = { length: 0, bpm: 120, base: 0 };
  return (t) => evalTrack(tr, t, env);
}

/** A native curve as ordinary keys on every frame where it bends: exact on frames, whatever its tensions. */
function bakeTrack(project: Project, t: Track): Track {
  const nat = t.native!;
  const simple = !nat.wrapPeriod && !(nat.back ?? []).some((x) => x !== 0 && x !== 1) && !(nat.forw ?? []).some((x) => x !== 0 && x !== 1);
  if (simple && !(nat.back ?? []).some((x) => x !== 0) && !(nat.forw ?? []).some((x) => x !== 0)) return nativeToKeys(t);
  const { length, fps } = project.settings;
  const f = makeNativeEval({ ...t, modifiers: [] });
  const keys: Key[] = [];
  const n = Math.ceil(length * fps);
  for (let i = 0; i <= n; i++) {
    const time = Math.min(length, i / fps);
    keys.push({ id: newId(), t: time, v: f(time), interp: 'linear' });
  }
  // Drop keys that a straight line through their neighbours already gives.
  const kept: Key[] = [];
  for (let i = 0; i < keys.length; i++) {
    if (i === 0 || i === keys.length - 1) { kept.push(keys[i]); continue; }
    const a = kept[kept.length - 1];
    const b = keys[i + 1];
    const lin = a.v + ((b.v - a.v) * (keys[i].t - a.t)) / (b.t - a.t);
    if (Math.abs(lin - keys[i].v) > 1e-9 * Math.max(1, Math.abs(keys[i].v))) kept.push(keys[i]);
  }
  return { ...t, native: null, keys: kept };
}

export function reassignTrack(project: Project, trackId: string, channel: string): Project {
  const flame = flameOf(project.source, project.ifsIndex);
  if (!splitChannel(flame, channel)) return project;
  const tracks = project.tracks
    .filter((t) => t.id === trackId || t.channel !== channel)
    .map((t) => (t.id === trackId ? { ...t, channel, missing: undefined } : t));
  return { ...project, tracks };
}

function resamplePalette(project: Project, flame: Flame): FixResult {
  const node = flame.paletteNode;
  if (!node) return { project, message: 'This flame has no palette table.' };
  const n = Math.floor(flame.paletteCount);
  if (n < 1) return { project, message: 'The palette is empty; it cannot be resampled.' };
  const src = flame.palette;
  const out: string[] = [];
  for (let i = 0; i < 256; i++) {
    const x = n === 1 ? 0 : (i * (n - 1)) / 255;
    const a = Math.min(n - 1, Math.floor(x));
    const b = Math.min(n - 1, a + 1);
    const f = x - a;
    for (let c = 0; c < 3; c++) out.push(formatNumber(Math.fround(src[a * 3 + c] + (src[b * 3 + c] - src[a * 3 + c]) * f)));
  }
  const values = node.children.find((c) => c.tag === 'values') ?? node;
  const source = applySplices(project.source, [{ start: values.innerStart, end: values.innerEnd, text: out.join(' ') }]);
  return { project: { ...project, source }, message: `Palette resampled from ${n} to 256 entries.` };
}

/** Move a variation out of a pre/post chain into the summed list (check 6). Tracks follow it. */
function moveToSum(project: Project, flame: Flame, weightPath: string): FixResult {
  const p = flame.byPath.get(weightPath);
  if (!p || !p.list || p.list === 'transforms' || p.listIndex === undefined) return { project, message: 'This variation is not in a chain.' };
  const xf = p.lens ? flame.camera.lens : flame.iterators[p.iterator ?? -1]?.transform;
  if (!xf) return { project, message: 'Transform not found.' };
  const from = xf.lists[p.list as ListKind];
  const item = from.items[p.listIndex];
  const sum = xf.lists.transforms;
  const { doc } = flame;
  const nl = doc.newline;
  // Cut the variation with the whitespace before it.
  let cut = item.node.start;
  while (cut > 0 && (doc.src[cut - 1] === ' ' || doc.src[cut - 1] === '\t')) cut--;
  if (cut > 0 && doc.src[cut - 1] === '\n') { cut--; if (cut > 0 && doc.src[cut - 1] === '\r') cut--; }
  const body = doc.src.slice(item.node.start, item.node.end);
  const splices: Splice[] = [{ start: cut, end: item.node.end, text: '' }];
  const newIndex = sum.items.length;
  if (sum.node && !sum.node.selfClosing) {
    const last = sum.node.children[sum.node.children.length - 1];
    if (last) {
      const lead = startsLine(doc, last) ? nl + indentOf(doc, last) : '';
      splices.push({ start: last.end, end: last.end, text: lead + body });
    } else {
      splices.push({ start: sum.node.innerStart, end: sum.node.innerStart, text: body });
    }
  } else {
    const lead = from.node && startsLine(doc, from.node) ? nl + indentOf(doc, from.node) : '';
    const text = `${lead}<node name="transforms">${body}</node>`;
    if (sum.node) splices.push({ start: sum.node.start, end: sum.node.end, text: text.slice(lead.length) });
    else splices.push({ start: xf.node.innerEnd, end: xf.node.innerEnd, text });
  }
  const source = applySplices(project.source, splices);
  openFlame(source, project.ifsIndex); // must still parse
  // Re-path the tracks and overrides: the moved variation, and the chain items after it.
  const prefix = xf.prefix;
  const fromRe = new RegExp(`^${escapeRe(prefix)}\\.${p.list}\\[(\\d+)\\]`);
  const remap = (ch: string): string => {
    const m = fromRe.exec(ch);
    if (!m) return ch;
    const i = Number(m[1]);
    const rest = ch.slice(m[0].length);
    if (i === p.listIndex) return `${prefix}.transforms[${newIndex}]${rest}`;
    return i > p.listIndex! ? `${prefix}.${p.list}[${i - 1}]${rest}` : ch;
  };
  const tracks = project.tracks.map((t) => (remap(t.channel) === t.channel ? t : { ...t, channel: remap(t.channel) }));
  const overrides: Record<string, number> = {};
  for (const [k, v] of Object.entries(project.overrides)) overrides[remap(k)] = v;
  return { project: { ...project, source, tracks, overrides }, message: `${item.name} moved to the summed list. Check the look: a chain and a sum are not the same picture.` };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
