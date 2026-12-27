/** What the interface does: every button, shortcut and gesture ends up in one of these. */
import { LegacyFileError, parseChaos, splitChannel } from '../core/chaos';
import type { FixAction } from '../core/checks';
import * as edit from '../core/edit';
import { channelValue, makeCtx } from '../core/eval';
import { applyFix, reassignTrack } from '../core/fixes';
import { refitStates } from '../core/states';
import { Project, Settings, newProject, parseProject, serializeProject, updateBase } from '../core/project';
import { Modifier, newId } from '../core/tracks';
import { XmlError, decodeUtf8 } from '../core/xml';
import { synthChaos } from '../core/synth';
import { calibrated, syncCalibration } from './calibration';
import { EXAMPLE_FLAMES, exampleProject } from './example';
import { GALLERY } from './gallery';
import { download, downloadBinary, pickFiles, readBinaryFile, stem } from './files';
import { runExport } from './jobs';
import { idbGet, idbSet } from './persist';
import { trackMap } from './rows';
import { DEFAULT_UI, UiState, store } from './store';
import { endTips, tipEvent } from './tips';

// ---------------------------------------------------------------- time

export function fps(): number { return store.get().project.settings.fps; }
export function lengthOf(): number { return store.get().project.settings.length; }
export function snapFrame(t: number): number { const f = fps(); return Math.round(t * f) / f; }
/** Keys within half a frame are "at" a time. */
export function keyWindow(): number { return 0.5 / fps() - 1e-9; }

export function beatTimes(t0: number, t1: number, subdivision = 1): number[] {
  const { tempo } = store.get().project;
  if (!(tempo.bpm > 0)) return [];
  const step = 60 / tempo.bpm / subdivision;
  const out: number[] = [];
  const first = Math.ceil((t0 - tempo.offset) / step - 1e-9);
  for (let k = first; tempo.offset + k * step <= t1 + 1e-9 && out.length < 20000; k++) out.push(tempo.offset + k * step);
  return out;
}

/** Where a dragged time lands. `tol` is how close (in seconds) a magnet must be. */
export function snapTime(t: number, tol: number, exclude?: Set<string>): number {
  const { project, ui } = store.get();
  let best = Infinity;
  let at = t;
  const consider = (x: number) => { const d = Math.abs(x - t); if (d < best && d <= tol) { best = d; at = x; } };
  if (ui.snap.markers) for (const m of project.markers) consider(m.t);
  if (ui.snap.beats) {
    const step = 60 / (project.tempo.bpm || 120);
    const k = Math.round((t - project.tempo.offset) / step);
    consider(project.tempo.offset + k * step);
    // Subdivisions come in as the view gets close enough to tell them apart: half beats, then quarter beats.
    for (const div of [2, 4]) {
      if (tol >= step / (2 * div)) break;
      consider(project.tempo.offset + (Math.round((t - project.tempo.offset) / (step / div)) * step) / div);
    }
  }
  if (ui.snap.keys) {
    for (const tr of project.tracks) for (const k of edit.shownKeys(tr)) if (!exclude || !exclude.has(k.id)) consider(k.t);
  }
  if (best < Infinity) return at;
  return ui.snap.frames ? snapFrame(t) : t;
}

export function setPlayhead(t: number, snap = true): void {
  const len = lengthOf();
  let x = Math.min(len, Math.max(0, t));
  if (snap && store.get().ui.snap.frames) x = Math.min(len, snapFrame(x));
  if (x === store.get().ui.playhead) return;
  store.ui({ playhead: x });
  // The user moved the playhead themself (playback writes it directly).
  tipEvent('scrub');
}

export function stepFrames(n: number): void {
  setPlayhead(snapFrame(store.get().ui.playhead) + n / fps());
}

// ---------------------------------------------------------------- playback

let raf = 0;
let lastTick = 0;
const tickListeners = new Set<(t: number, playing: boolean) => void>();
/** Called on every playback frame (the audio and the preview follow it). */
export function onPlayback(f: (t: number, playing: boolean) => void): () => void { tickListeners.add(f); return () => tickListeners.delete(f); }

/** While music plays, its clock says where the playhead is (so sound and picture cannot drift apart). */
let clock: (() => number | null) | null = null;
let wrote = NaN;
export function setPlaybackClock(f: (() => number | null) | null): void { clock = f; }

function tick(now: number): void {
  const s = store.get();
  if (!s.ui.playing) return;
  const dt = Math.min(0.25, (now - lastTick) / 1000) * s.ui.speed;
  lastTick = now;
  const { loop, settings } = s.project;
  const a = loop.on ? loop.start : 0;
  const b = loop.on && loop.end > loop.start ? loop.end : settings.length;
  const heard = clock ? clock() : null;
  // A playhead this loop did not write is a jump by the user: go on from there, and the sound follows.
  const jumped = s.ui.playhead !== wrote;
  let t = heard !== null && !jumped ? heard : s.ui.playhead + dt;
  if (t >= b) t = a + ((t - a) % Math.max(1e-6, b - a));
  wrote = t;
  store.ui({ playhead: t });
  for (const l of tickListeners) l(t, true);
  raf = requestAnimationFrame(tick);
}

export function play(on?: boolean): void {
  const playing = on ?? !store.get().ui.playing;
  if (playing === store.get().ui.playing) return;
  cancelAnimationFrame(raf);
  if (playing) {
    const s = store.get();
    const end = s.project.loop.on && s.project.loop.end > s.project.loop.start ? s.project.loop.end : s.project.settings.length;
    const start = s.ui.playhead >= end - 1e-6 ? (s.project.loop.on ? s.project.loop.start : 0) : s.ui.playhead;
    store.ui({ playing: true, playhead: start });
    lastTick = performance.now();
    // The sound starts here too, so its clock counts from the first frame on, however late that frame is.
    wrote = start;
    raf = requestAnimationFrame(tick);
  } else {
    store.ui({ playing: false, playhead: Math.min(lengthOf(), snapFrame(store.get().ui.playhead)) });
  }
  for (const l of tickListeners) l(store.get().ui.playhead, playing);
}

// ---------------------------------------------------------------- values and keys

export function valueAt(channel: string, t = store.get().ui.playhead): number {
  return channelValue(makeCtx(store.get().project), channel, t);
}

/** The artist changes a value at the playhead (number field, gizmo). Inside a gesture it computes from the start. */
export function changeValue(channel: string, value: number, label = 'Change value'): void {
  const { ui } = store.get();
  const base = store.inGesture ? store.gestureStart() : store.get().project;
  store.commit(label, edit.setValue(base, channel, ui.playhead, value, ui.autoKey, keyWindow()));
  tipEvent('value');
}

/** Several channels in one step (a gizmo moves x and y together). */
export function changeValues(values: Record<string, number>, label = 'Change value'): void {
  const { ui } = store.get();
  let p = store.inGesture ? store.gestureStart() : store.get().project;
  for (const [ch, v] of Object.entries(values)) p = edit.setValue(p, ch, ui.playhead, v, ui.autoKey, keyWindow());
  store.commit(label, p);
  tipEvent('value');
}

export function keyAtPlayhead(channels = store.get().ui.selectedChannels): void {
  if (!channels.length) { store.toast('Select a parameter first, then press K.'); return; }
  const t = store.get().ui.playhead;
  store.apply('Key', (p) => channels.reduce((acc, ch) => edit.toggleKey(acc, ch, t, keyWindow()), p));
}

export function selectKeys(ids: Iterable<string>, add = false): void {
  const next = new Set(add ? store.get().ui.selectedKeys : []);
  for (const id of ids) next.add(id);
  store.ui({ selectedKeys: next });
}

export function selectChannels(channels: string[], mode: 'set' | 'toggle' | 'add' = 'set'): void {
  const cur = store.get().ui.selectedChannels;
  let next: string[];
  if (mode === 'set') next = channels;
  else if (mode === 'add') next = [...cur, ...channels.filter((c) => !cur.includes(c))];
  else next = channels.every((c) => cur.includes(c)) ? cur.filter((c) => !channels.includes(c)) : [...cur, ...channels.filter((c) => !cur.includes(c))];
  store.ui({ selectedChannels: next });
}

export function deleteSelected(): void {
  const { selectedKeys } = store.get().ui;
  if (!selectedKeys.size) return;
  store.apply(`Delete ${selectedKeys.size} key${selectedKeys.size === 1 ? '' : 's'}`, (p) => edit.deleteKeys(p, selectedKeys));
  store.ui({ selectedKeys: new Set() });
}

export function nudgeSelected(frames: number): void {
  const { selectedKeys } = store.get().ui;
  if (!selectedKeys.size) { stepFrames(frames); return; }
  store.apply('Nudge keys', (p) => edit.moveKeys(p, selectedKeys, frames / fps(), 0));
}

export function copySelected(): void {
  const { project, ui } = store.get();
  const clip = edit.copyKeys(project, ui.selectedKeys);
  if (!clip.length) return;
  store.ui({ clipboard: clip, clipboardRows: ui.selectedChannels });
  store.toast(`${clip.length} key${clip.length === 1 ? '' : 's'} copied.`);
}

export function pasteAtPlayhead(): void {
  const { ui, project } = store.get();
  if (!ui.clipboard.length) return;
  const sources = new Set(ui.clipboard.map((k) => k.channel));
  // Paste across parameters when other rows are selected than the ones copied from.
  const sameRows = ui.selectedChannels.length === ui.clipboardRows.length && ui.selectedChannels.every((c, i) => c === ui.clipboardRows[i]);
  const targets = ui.selectedChannels.length && !sameRows && !ui.selectedChannels.every((c) => sources.has(c)) ? ui.selectedChannels : undefined;
  const r = edit.pasteKeys(project, ui.clipboard, ui.playhead, targets);
  store.commit('Paste keys', r.project);
  store.ui({ selectedKeys: r.ids });
}

export function duplicateSelected(): void {
  const { ui, project } = store.get();
  const clip = edit.copyKeys(project, ui.selectedKeys);
  if (!clip.length) return;
  const r = edit.pasteKeys(project, clip, ui.playhead);
  store.commit('Duplicate keys', r.project);
  store.ui({ selectedKeys: r.ids });
}

export function reverseSelected(): void {
  const { selectedKeys } = store.get().ui;
  store.apply('Reverse keys', (p) => edit.reverseKeys(p, selectedKeys));
}

export function selectAllKeys(): void {
  const { project, ui } = store.get();
  const want = ui.selectedChannels.length ? new Set(ui.selectedChannels) : null;
  const ids: string[] = [];
  for (const t of project.tracks) if (!want || want.has(t.channel)) for (const k of edit.shownKeys(t)) ids.push(k.id);
  store.ui({ selectedKeys: new Set(ids) });
}

export function clearAnimation(channels?: string[]): void {
  const t = store.get().ui.playhead;
  store.apply(channels ? 'Clear animation' : 'Clear all animation', (p) => edit.clearAnimation(p, channels, t));
  store.ui({ selectedKeys: new Set() });
}

export function addModifier(channel: string, type: Modifier['type']): void {
  const id = newId('m');
  const m: Modifier =
    type === 'osc' ? { id, on: true, type, shape: 'sine', rate: 0.5, unit: 'hz', amp: defaultAmp(channel), phase: 0, env: null }
      : type === 'noise' ? { id, on: true, type, seed: Math.floor(Math.random() * 100000), rate: 1, amp: defaultAmp(channel) }
        : type === 'audio' ? { id, on: true, type, band: 'low', attack: 0.01, release: 0.25, amount: defaultAmp(channel) * 2 }
          : type === 'link' ? { id, on: true, type, source: channel, factor: 1, offset: 0 }
            : type === 'clamp' ? { id, on: true, type, min: null, max: null }
              : { id, on: true, type: 'loopable' };
  store.apply(`Add ${type === 'osc' ? 'oscillator' : type}`, (p) => edit.addModifier(p, channel, m));
}

/** A sensible first amplitude for a modifier on this kind of parameter. */
export function defaultAmp(channel: string): number {
  const sp = splitChannel(makeCtx(store.get().project).flame, channel);
  if (!sp) return 0.1;
  const v = Math.abs(valueAt(channel));
  switch (sp.param.role) {
    case 'angle': case 'rotate': return 15;
    case 'zoom': case 'length': return Math.max(0.02, v * 0.15);
    case 'palette': return 0.05;
    default: return Math.max(0.05, v * 0.2);
  }
}

// ---------------------------------------------------------------- settings, fixes

export function changeSettings(patch: Partial<Settings>, label = 'Change settings'): void {
  store.apply(label, (p) => ({ ...p, settings: { ...p.settings, ...patch } }));
  const len = lengthOf();
  if (store.get().ui.playhead > len) store.ui({ playhead: len });
}

export function frameAll(): void {
  const len = lengthOf();
  store.ui({ view: { t0: -0.02 * len, t1: len * 1.02 } });
}

export function frameSelection(): void {
  const { project, ui } = store.get();
  const times: number[] = [];
  for (const t of project.tracks) for (const k of edit.shownKeys(t)) if (ui.selectedKeys.has(k.id)) times.push(k.t);
  if (times.length < 2) { frameAll(); return; }
  const lo = Math.min(...times);
  const hi = Math.max(...times);
  const pad = Math.max((hi - lo) * 0.08, 2 / fps());
  store.ui({ view: { t0: lo - pad, t1: hi + pad } });
}

export function runFix(action: FixAction): void {
  if (action.type === 'reassignTrack') { store.ui({ dialog: { type: 'reassign', trackId: action.trackId } }); return; }
  const r = applyFix(store.get().project, action, store.get().ui.playhead);
  if (r.copy !== undefined) void navigator.clipboard?.writeText(r.copy).catch(() => undefined);
  store.commit('Fix', r.project);
  store.toast(r.message);
}

export function reassign(trackId: string, channel: string): void {
  store.apply('Reassign track', (p) => reassignTrack(p, trackId, channel));
  store.ui({ dialog: null });
}

export function undo(): void { const l = store.undo(); syncCalibration(); if (l) store.toast(`Undone: ${l}`); pruneSelection(); }
export function redo(): void { const l = store.redo(); syncCalibration(); if (l) store.toast(`Redone: ${l}`); pruneSelection(); }

function pruneSelection(): void {
  const { project, ui } = store.get();
  if (!ui.selectedKeys.size) return;
  const alive = new Set<string>();
  for (const t of project.tracks) for (const k of edit.shownKeys(t)) if (ui.selectedKeys.has(k.id)) alive.add(k.id);
  if (alive.size !== ui.selectedKeys.size) store.ui({ selectedKeys: alive });
}

// ---------------------------------------------------------------- files

function describeError(e: unknown, fileName: string): { title: string; body: string } {
  if (e instanceof LegacyFileError) return { title: 'Legacy file', body: e.message };
  if (e instanceof XmlError) return { title: `${fileName} is damaged`, body: `The file is not well-formed XML: ${e.message}. Nothing was opened.` };
  return { title: `Could not open ${fileName}`, body: (e as Error).message };
}

function load(opened: Project, toast: string): void {
  play(false);
  // What the calibration confirmed on this computer applies to every project opened here.
  const project = calibrated(opened);
  const keep = store.ready ? store.get().ui : DEFAULT_UI;
  store.init(project, { sizes: keep.sizes, quality: keep.quality, overlays: keep.overlays, snap: keep.snap, autoKey: keep.autoKey, lanes: keep.lanes });
  // The tips were about the project that was open.
  endTips();
  store.toast(toast);
}

export async function openFile(file: File): Promise<void> {
  const name = file.name;
  try {
    if (/\.flamekeys$/i.test(name)) {
      load(parseProject(await file.text()), `Opened ${name}`);
      return;
    }
    const src = await readBinaryFile(file);
    const cf = parseChaos(src);
    if (cf.legacy) throw new LegacyFileError();
    if (cf.ifsNodes.length > 1) { store.ui({ dialog: { type: 'pickIfs', source: src, names: cf.ifsNames, fileName: name, purpose: 'open' } }); return; }
    load(newProject(src, 0, stem(name)), `Opened ${name}`);
  } catch (e) {
    store.ui({ dialog: { type: 'message', ...describeError(e, name) } });
  }
}

export function openSource(source: string, ifsIndex: number, fileName: string): void {
  try { load(newProject(source, ifsIndex, stem(fileName)), `Opened ${fileName}`); store.ui({ dialog: null }); } catch (e) { store.ui({ dialog: { type: 'message', ...describeError(e, fileName) } }); }
}

/** One of the flames written for Flamekeys (the first is the animated example of the first run). */
export function openExample(i: number): void {
  const f = EXAMPLE_FLAMES[i];
  if (!f) return;
  if (i === 0) load(exampleProject(), `Opened the example "${f.name}"`);
  else openSource(synthChaos(f), 0, f.name);
}

/** One of the animated flames of the gallery. */
export function openGallery(i: number): void {
  const g = GALLERY[i];
  if (g) load(parseProject(g.text), `Opened the example "${g.name}"`);
}

export async function openDialog(): Promise<void> {
  const [f] = await pickFiles('.chaos,.flamekeys');
  if (f) await openFile(f);
}

export async function updateBaseDialog(): Promise<void> {
  const [f] = await pickFiles('.chaos');
  if (!f) return;
  try {
    const src = await readBinaryFile(f);
    const cf = parseChaos(src);
    if (cf.legacy) throw new LegacyFileError();
    if (cf.ifsNodes.length > 1) { store.ui({ dialog: { type: 'pickIfs', source: src, names: cf.ifsNames, fileName: f.name, purpose: 'base' } }); return; }
    applyBase(src, 0, f.name);
  } catch (e) {
    store.ui({ dialog: { type: 'message', ...describeError(e, f.name) } });
  }
}

export function applyBase(source: string, ifsIndex: number, fileName: string): void {
  try {
    const r = updateBase(store.get().project, source, ifsIndex);
    // A morph: the new version must still fit the states, and gets the same repairs the old one had.
    const fit = refitStates(r.project);
    if (!fit.ok) {
      store.ui({ dialog: { type: 'message', title: 'The base was not updated', body: `${fileName} no longer fits the state "${fit.state}".

${fit.reason}

Nothing was changed. Remove the state first (Morph), or make the two flames fit in Chaotica.` } });
      return;
    }
    store.commit('Update base', fit.project);
    store.ui({ dialog: r.missing.length ? { type: 'message', title: 'Base updated', body: `${r.kept} track${r.kept === 1 ? '' : 's'} kept. ${r.missing.length} track${r.missing.length === 1 ? ' has' : 's have'} no parameter in the new file and ${r.missing.length === 1 ? 'is' : 'are'} kept disabled (see Problems):\n${r.missing.join('\n')}` } : null });
    store.toast(`Base updated from ${fileName}: ${r.kept} track${r.kept === 1 ? '' : 's'} kept.`);
  } catch (e) {
    store.ui({ dialog: { type: 'message', ...describeError(e, fileName) } });
  }
}

export function saveProject(): void {
  const { project } = store.get();
  download(`${safeName(project.name)}.flamekeys`, serializeProject(project), 'application/json');
  store.set({ saved: project });
  store.toast('Project saved.');
}

export function safeName(name: string): string {
  return (name || 'untitled').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'untitled';
}

export async function exportChaos(force = false): Promise<void> {
  try {
    const r = await runExport(force);
    if (!r.ok || !r.text) { store.ui({ dialog: { type: 'exportBlocked', problems: r.blockedBy } }); return; }
    const name = safeName(store.get().project.name);
    downloadBinary(`${name}.chaos`, r.text);
    lastExport = { name: `${name}.chaos`, text: r.text, report: r.reportText ?? '' };
    store.ui({ dialog: { type: 'exported', fileName: `${name}.chaos`, report: r.reportText ?? '' } });
  } catch (e) {
    store.ui({ dialog: { type: 'message', title: 'Export failed', body: (e as Error).message } });
  }
}

/** The last export, kept so the report can be downloaded and tests can read the file. */
export let lastExport: { name: string; text: string; report: string } | null = null;
export function downloadReport(): void {
  if (lastExport) download(lastExport.name.replace(/\.chaos$/, '.report.txt'), lastExport.report, 'text/plain');
}

// ---------------------------------------------------------------- autosave

interface Session { project: string; ui: Partial<UiState>; savedAt: number }
let lastSaved: Project | null = null;

export async function restoreSession(): Promise<boolean> {
  const s = await idbGet<Session>('session', 'current');
  if (!s) return false;
  try {
    const project = calibrated(parseProject(s.project));
    // Sessions kept by earlier versions carry the old coach mark counter.
    const { coach: _coach, ...kept } = s.ui as Partial<UiState> & { coach?: number };
    store.init(project, { ...kept, selectedKeys: new Set(), collapsed: new Set((kept.collapsed as unknown as string[]) ?? []), dialog: null, toast: null, playing: false, clipboard: [], clipboardRows: [] });
    lastSaved = project;
    return true;
  } catch {
    return false;
  }
}

export function startAutosave(): void {
  setInterval(() => {
    if (!store.ready || store.inGesture) return;
    const { project, ui } = store.get();
    if (project === lastSaved) return;
    lastSaved = project;
    const { selectedKeys: _k, dialog: _d, toast: _t, clipboard: _c, clipboardRows: _r, playing: _p, ...rest } = ui;
    void idbSet('session', 'current', { project: serializeProject(project), ui: { ...rest, collapsed: Array.from(ui.collapsed) }, savedAt: Date.now() } as unknown as Session);
  }, 3000);
}

export function projectTitle(): string {
  return decodeUtf8(store.get().project.name);
}

export function hasTrack(channel: string): boolean {
  return trackMap(store.get().project).has(channel);
}

// ---------------------------------------------------------------- markers, loop, view

export const MARKER_COLOURS = ['#e6ae4a', '#6fb0d6', '#6cc08b', '#f0625f', '#a48fe0', '#d98fc4'];

export function addMarker(t = store.get().ui.playhead): void {
  store.apply('Add marker', (p) => {
    if (p.markers.some((m) => Math.abs(m.t - t) < 1e-6)) return p;
    const n = p.markers.length;
    return { ...p, markers: [...p.markers, { id: newId('mk'), t, name: `Marker ${n + 1}`, color: MARKER_COLOURS[n % MARKER_COLOURS.length] }].sort((a, b) => a.t - b.t) };
  });
}

export function toggleLoop(): void {
  store.apply('Loop region', (p) => {
    const has = p.loop.end > p.loop.start;
    return { ...p, loop: has ? { ...p.loop, on: !p.loop.on } : { on: true, start: 0, end: p.settings.length } };
  });
}

export function toggleCollapsed(key: string): void {
  const c = new Set(store.get().ui.collapsed);
  if (c.has(key)) c.delete(key); else c.add(key);
  store.ui({ collapsed: c });
}

export function zoomView(factor: number, about: number): void {
  const { view } = store.get().ui;
  const len = lengthOf();
  const span = Math.min(Math.max((view.t1 - view.t0) * factor, 4 / fps()), len * 4 + 2);
  const f = (about - view.t0) / (view.t1 - view.t0);
  store.ui({ view: { t0: about - f * span, t1: about + (1 - f) * span } });
}

export function panView(dt: number): void {
  const { view } = store.get().ui;
  const len = lengthOf();
  const span = view.t1 - view.t0;
  const t0 = Math.min(Math.max(view.t0 + dt, -span * 0.9), len + span * 0.1 - span * 0.1);
  store.ui({ view: { t0, t1: t0 + span } });
}

export function setMuted(channel: string, muted: boolean): void {
  store.apply(muted ? 'Mute track' : 'Unmute track', (p) => edit.setTrackProps(p, channel, { muted }));
}
