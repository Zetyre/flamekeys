/**
 * The project: everything a .flamekeys file holds (spec 2). Plain JSON, immutable in use.
 */
import { Flame, Param, channelsOf, openFlame, parseChaos } from './chaos';
import { Interp, NativeData, Track, newId } from './tracks';
import { checkProject } from './validate';

export type ToleranceMode = 'draft' | 'normal' | 'exact';
export type LicenceTier = 'none' | 'free' | 'hd' | 'studio';

export interface Settings {
  /** Seconds. A whole number unless an imported file said otherwise (check 4). */
  length: number;
  fps: number;
  /** Seconds. */
  exposureTime: number;
  exposureShape: 'uniform' | 'triangular';
  tolerance: ToleranceMode;
  /** Check 12 threshold, percent. */
  efficiencyThreshold: number;
  licenceTier: LicenceTier;
  /** Picture size override; null = as in the file. */
  imageWidth: number | null;
  imageHeight: number | null;
  /** Write tension-1 knots for linear and hold segments. Off until the calibration confirms the model. */
  tension1: boolean;
  /** The calibration confirmed how Chaotica reads curves with "Wrap animation" on. */
  wrapMeasured: boolean;
}

export interface Marker {
  id: string;
  t: number;
  name: string;
  color: string;
  /** Set on markers a tool made, so making them again replaces them. */
  from?: 'onsets' | 'midi';
}

export interface Tempo {
  bpm: number;
  /** Time of beat 1, seconds. */
  offset: number;
  beatsPerBar: number;
  beatUnit: number;
}

export interface AudioRef {
  name: string;
  duration: number;
  /** Band envelopes (low, mid, high, full) at `rate` samples per second, 0..1, base64 of Uint8. */
  rate: number;
  bands: { low: string; mid: string; high: string; full: string } | null;
}

export interface FlameState {
  id: string;
  name: string;
  /** The state's .chaos text (binary string), already made compatible with the base. */
  source: string;
  ifsIndex: number;
}

export interface StateKey {
  id: string;
  t: number;
  /** State id; "base" is the project's own flame. */
  state: string;
  interp: Interp;
}

export interface MorphOptions {
  /** Angles go the short way between states. */
  shortAngles: boolean;
  /** 'first': the first flame's palette is used. 'split' (two palettes sharing the table) is reserved: it is not built. */
  palette: 'first' | 'split';
}

export interface Project {
  format: 'flamekeys';
  version: 1;
  name: string;
  /** The source .chaos as a binary string (one char per byte). */
  source: string;
  ifsIndex: number;
  settings: Settings;
  tracks: Track[];
  /** Static values changed without a key (channel -> value). */
  overrides: Record<string, number>;
  markers: Marker[];
  tempo: Tempo;
  audio: AudioRef | null;
  states: FlameState[];
  stateKeys: StateKey[];
  morph: MorphOptions;
  loop: { on: boolean; start: number; end: number };
}

export const DEFAULT_SETTINGS: Settings = {
  length: 10, fps: 30, exposureTime: 0, exposureShape: 'uniform', tolerance: 'normal',
  efficiencyThreshold: 5, licenceTier: 'none', imageWidth: null, imageHeight: null, tension1: false, wrapMeasured: false,
};

/** Tracks for the curves a file already holds (spec 4.2). */
export function nativeTracks(flame: Flame): Track[] {
  const out: Track[] = [];
  const period = flame.anim.wrap && flame.anim.length && flame.anim.length > 0 ? flame.anim.length : null;
  for (const p of flame.params) {
    if (!p.curve || !p.animatable) continue;
    const c = p.curve;
    channelsOf(p).forEach((channel, j) => {
      const native: NativeData = {
        knots: c.knots.slice(),
        values: c.knots.map((_, i) => c.values[i * c.comps + j]),
        comps: 1,
        back: c.back ? c.back.slice() : null,
        forw: c.forw ? c.forw.slice() : null,
        wrapPeriod: period,
      };
      out.push({ id: newId('t'), channel, keys: [], native, pre: 'hold', post: 'hold', modifiers: [] });
    });
  }
  return out;
}

export function settingsFromFlame(flame: Flame): Settings {
  const a = flame.anim;
  return {
    ...DEFAULT_SETTINGS,
    length: a.length !== null && Number.isFinite(a.length) && a.length > 0 ? a.length : DEFAULT_SETTINGS.length,
    fps: a.fps !== null && Number.isFinite(a.fps) && a.fps > 0 ? a.fps : DEFAULT_SETTINGS.fps,
    exposureTime: a.exposureTime !== null && Number.isFinite(a.exposureTime) ? a.exposureTime : 0,
    exposureShape: a.exposureShape === 'triangular' ? 'triangular' : 'uniform',
  };
}

export function newProject(source: string, ifsIndex = 0, name?: string): Project {
  const flame = openFlame(source, ifsIndex);
  return {
    format: 'flamekeys', version: 1,
    name: name ?? (flame.name || 'Untitled'),
    source, ifsIndex,
    settings: settingsFromFlame(flame),
    tracks: nativeTracks(flame),
    overrides: {},
    markers: [],
    tempo: { bpm: 120, offset: 0, beatsPerBar: 4, beatUnit: 4 },
    audio: null,
    states: [],
    stateKeys: [],
    morph: { shortAngles: true, palette: 'first' },
    loop: { on: false, start: 0, end: 0 },
  };
}

export function serializeProject(p: Project): string {
  return JSON.stringify(p);
}

export function parseProject(text: string): Project {
  let p: Project;
  try {
    p = JSON.parse(text) as Project;
  } catch {
    throw new Error('This is not a Flamekeys project (the file is not valid JSON).');
  }
  if (!p || p.format !== 'flamekeys' || typeof p.source !== 'string') throw new Error('This is not a Flamekeys project.');
  if (p.version !== 1) throw new Error(`This project was saved by a newer Flamekeys (project version ${p.version}).`);
  // Fill anything an older build did not write.
  const base = newProjectShell();
  const out: Project = { ...base, ...p, settings: { ...DEFAULT_SETTINGS, ...p.settings }, tempo: { ...base.tempo, ...p.tempo }, morph: { ...base.morph, ...p.morph }, loop: { ...base.loop, ...p.loop } };
  // Throws on a broken embedded file, then on anything the editor could not hold.
  checkProject(out, parseChaos(out.source).ifsNodes.length);
  return out;
}

function newProjectShell(): Project {
  return {
    format: 'flamekeys', version: 1, name: 'Untitled', source: '', ifsIndex: 0, settings: { ...DEFAULT_SETTINGS }, tracks: [], overrides: {},
    markers: [], tempo: { bpm: 120, offset: 0, beatsPerBar: 4, beatUnit: 4 }, audio: null, states: [], stateKeys: [],
    morph: { shortAngles: true, palette: 'first' }, loop: { on: false, start: 0, end: 0 },
  };
}

/** The channels of a parameter that should interpolate in log space by default. */
export function defaultLog(p: Param): boolean {
  return p.role === 'zoom';
}

/**
 * "Update base": load a new version of the flame into the project. Tracks made in Flamekeys keep their channel;
 * native tracks are re-read from the new file; tracks whose parameter is gone are kept, marked missing.
 */
export function updateBase(project: Project, source: string, ifsIndex = project.ifsIndex): { project: Project; missing: string[]; kept: number } {
  const flame = openFlame(source, ifsIndex);
  const channels = new Set<string>();
  for (const p of flame.params) if (p.animatable) for (const c of channelsOf(p)) channels.add(c);
  const missing: string[] = [];
  const mine = project.tracks.filter((t) => !isUntouchedNative(t));
  const kept: Track[] = mine.map((t) => {
    if (channels.has(t.channel)) return t.missing ? { ...t, missing: undefined } : t;
    missing.push(t.channel);
    return { ...t, missing: true };
  });
  const taken = new Set(kept.filter((t) => !t.missing).map((t) => t.channel));
  const fresh = nativeTracks(flame).filter((t) => !taken.has(t.channel));
  const overrides: Record<string, number> = {};
  return {
    project: { ...project, source, ifsIndex, tracks: [...fresh, ...kept], overrides },
    missing,
    kept: kept.length - missing.length,
  };
}

function isUntouchedNative(t: Track): boolean {
  return !!t.native && t.modifiers.length === 0;
}
