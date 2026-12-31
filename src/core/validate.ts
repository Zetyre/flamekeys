/**
 * What a .flamekeys file must hold before the editor takes it. A project comes from a file or from the browser's
 * storage, so nothing about its shape is known: a wrong type here used to surface much later, as a blank screen.
 */
import { ALL_INTERPS } from './tracks';

type Obj = Record<string, unknown>;
const INTERPS = new Set<unknown>(ALL_INTERPS);
const EXTRAPS = new Set<unknown>(['hold', 'slope', 'loop', 'pingpong']);
const MODS = new Set<unknown>(['osc', 'noise', 'audio', 'link', 'clamp', 'loopable']);
const MOD_NUMBERS = ['rate', 'amp', 'phase', 'seed', 'attack', 'release', 'amount', 'factor', 'offset'];

/** Longest animation the editor holds, in frames (over nine hours at 30 fps). */
export const MAX_FRAMES = 1_000_000;

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const nums = (v: unknown): boolean => Array.isArray(v) && v.every(isNum);

function need(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`This Flamekeys project is damaged: ${what}. Nothing was opened.`);
}

function checkTrack(t: unknown, i: number): void {
  const at = `track ${i + 1}`;
  need(isObj(t) && isStr(t.id) && isStr(t.channel), `${at} has no parameter`);
  need(EXTRAPS.has(t.pre) && EXTRAPS.has(t.post), `${at} has an unknown rule before or after its keys`);
  need(Array.isArray(t.keys), `${at} has no list of keys`);
  for (const k of t.keys) need(isObj(k) && isStr(k.id) && isNum(k.t) && isNum(k.v) && INTERPS.has(k.interp) && (k.ho === undefined || nums(k.ho)) && (k.hi === undefined || nums(k.hi)), `${at} has a key that cannot be read`);
  need(Array.isArray(t.modifiers), `${at} has no list of modifiers`);
  for (const m of t.modifiers) {
    need(isObj(m) && isStr(m.id) && MODS.has(m.type), `${at} has an unknown modifier`);
    for (const n of MOD_NUMBERS) need(m[n] === undefined || isNum(m[n]), `${at} has a modifier with a value that is not a number`);
  }
  if (t.native === undefined || t.native === null) return;
  const c = t.native;
  need(isObj(c) && nums(c.knots) && nums(c.values) && (c.knots as number[]).length === (c.values as number[]).length && (c.back === null || nums(c.back)) && (c.forw === null || nums(c.forw)) && (c.wrapPeriod === null || isNum(c.wrapPeriod)), `${at} has a curve that cannot be read`);
}

/** Throws an Error a person can read when `p` (already filled with defaults) is not a usable project. */
export function checkProject(p: object, ifsCount: number): void {
  const q = p as Obj;
  need(isStr(q.name), 'its name is not text');
  need(Number.isInteger(q.ifsIndex) && (q.ifsIndex as number) >= 0 && (q.ifsIndex as number) < ifsCount, 'it points at an IFS the flame does not have');
  const s = q.settings as Obj;
  need(isNum(s.length) && s.length > 0 && isNum(s.fps) && s.fps > 0 && s.fps <= 1000 && s.length * s.fps <= MAX_FRAMES, 'its length or frame rate is out of range');
  need(isNum(s.exposureTime) && isNum(s.efficiencyThreshold), 'a setting is not a number');
  for (const k of ['imageWidth', 'imageHeight']) need(s[k] === null || (isNum(s[k]) && (s[k] as number) > 0), 'its picture size is out of range');
  need(Array.isArray(q.tracks), 'its tracks are not a list');
  q.tracks.forEach(checkTrack);
  need(isObj(q.overrides) && Object.values(q.overrides).every(isNum), 'a value changed without a key is not a number');
  need(Array.isArray(q.markers) && q.markers.every((m) => isObj(m) && isStr(m.id) && isNum(m.t) && isStr(m.name) && isStr(m.color)), 'a marker cannot be read');
  const t = q.tempo as Obj;
  need(isNum(t.bpm) && t.bpm > 0 && t.bpm <= 1000 && isNum(t.offset) && isNum(t.beatsPerBar) && t.beatsPerBar >= 1 && isNum(t.beatUnit) && t.beatUnit > 0, 'its tempo is out of range');
  const l = q.loop as Obj;
  need(isNum(l.start) && isNum(l.end), 'its loop is not a range of time');
  need(Array.isArray(q.states) && q.states.every((x) => isObj(x) && isStr(x.id) && isStr(x.name) && isStr(x.source)), 'a morph state cannot be read');
  need(Array.isArray(q.stateKeys) && q.stateKeys.every((x) => isObj(x) && isStr(x.id) && isNum(x.t) && isStr(x.state) && INTERPS.has(x.interp)), 'a morph key cannot be read');
  const a = q.audio;
  need(a === null || (isObj(a) && isStr(a.name) && isNum(a.duration) && isNum(a.rate) && (a.bands === null || (isObj(a.bands) && ['low', 'mid', 'high', 'full'].every((b) => isStr((a.bands as Obj)[b]))))), 'its music cannot be read');
}
