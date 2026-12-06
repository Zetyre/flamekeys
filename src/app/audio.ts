/**
 * The project's music in the browser (spec 7): decoding, analysis, playback locked to the playhead, grains while
 * scrubbing. The file is kept in this browser's storage so it is still linked after a reload; it is never sent anywhere.
 */
import { Analysis, TempoGuess, analyse, encodeBands, estimateTempo, mixdown } from '../core/audio';
import { onPlayback, setPlaybackClock } from './actions';
import { idbDelete, idbGet, idbSet } from './persist';
import { store } from './store';

interface Loaded { name: string; buffer: AudioBuffer; analysis: Analysis; guess: TempoGuess | null | undefined }
interface Stored { name: string; data: ArrayBuffer }

let ctx: AudioContext | null = null;
let loaded: Loaded | null = null;
let source: AudioBufferSourceNode | null = null;
let gain: GainNode | null = null;
/** Where the running source was started: context time, position in the music, speed. */
let started = { at: 0, offset: 0, rate: 1 };

function context(): AudioContext {
  if (!ctx) ctx = new AudioContext();
  return ctx;
}

/** The linked music, when it belongs to the open project. */
export function music(): Loaded | null {
  const ref = store.get().project.audio;
  return loaded && ref && ref.name === loaded.name ? loaded : null;
}

function bump(): void { store.set({ audioVersion: store.get().audioVersion + 1 }); }

async function decode(name: string, data: ArrayBuffer): Promise<Loaded> {
  // decodeAudioData takes the buffer away, so it gets a copy.
  const buffer = await context().decodeAudioData(data.slice(0));
  const chans: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  return { name, buffer, analysis: analyse(mixdown(chans), buffer.sampleRate), guess: undefined };
}

/** Load a music file into the project (one undo step). */
export async function loadAudioFile(file: File): Promise<boolean> {
  let data: ArrayBuffer;
  let next: Loaded;
  try {
    data = await file.arrayBuffer();
    next = await decode(file.name, data);
  } catch {
    store.ui({ dialog: { type: 'message', title: 'This file could not be read as audio', body: `${file.name}\n\nThe browser decodes WAV, MP3, OGG and FLAC. Nothing was changed.` } });
    return false;
  }
  stopSound();
  loaded = next;
  const a = next.analysis;
  store.apply('Load music', (p) => ({ ...p, audio: { name: file.name, duration: a.duration, rate: a.rate, bands: encodeBands(a) } }));
  void idbSet('session', 'audio', { name: file.name, data } satisfies Stored);
  bump();
  store.toast(`${file.name}: ${formatDuration(a.duration)}.`);
  return true;
}

/** After a reload or after opening a project: find the project's music in this browser again. */
export async function relinkAudio(): Promise<void> {
  const ref = store.get().project.audio;
  if (!ref || (loaded && loaded.name === ref.name)) return;
  const kept = await idbGet<Stored>('session', 'audio');
  if (!kept || kept.name !== ref.name) return;
  try {
    const next = await decode(kept.name, kept.data);
    if (store.get().project.audio?.name === next.name) { loaded = next; bump(); }
  } catch { /* the stored copy is unreadable: the project keeps its envelopes, the sound stays unlinked */ }
}

export function removeAudio(): void {
  stopSound();
  store.apply('Remove music', (p) => ({ ...p, audio: null }));
  void idbDelete('session', 'audio');
  bump();
}

/** The tempo the onsets suggest (computed once per file). */
export function tempoGuess(): TempoGuess | null {
  const m = music();
  if (!m) return null;
  if (m.guess === undefined) m.guess = estimateTempo(m.analysis.onset, m.analysis.rate);
  return m.guess;
}

export function formatDuration(s: number): string {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- playback

function stopSound(): void {
  if (source) { try { source.stop(); } catch { /* not started */ } source.disconnect(); source = null; }
}

function startSound(t: number, rate: number): void {
  const m = music();
  if (!m || t >= m.buffer.duration) { stopSound(); return; }
  const ac = context();
  if (ac.state === 'suspended') void ac.resume();
  stopSound();
  if (!gain) { gain = ac.createGain(); gain.connect(ac.destination); }
  gain.gain.cancelScheduledValues(ac.currentTime);
  gain.gain.setValueAtTime(1, ac.currentTime);
  source = ac.createBufferSource();
  source.buffer = m.buffer;
  source.playbackRate.value = rate;
  source.connect(gain);
  source.start(0, Math.max(0, t));
  started = { at: ac.currentTime, offset: t, rate };
}

/** Where the running sound is, in seconds of music. */
function soundPosition(): number {
  return started.offset + (context().currentTime - started.at) * started.rate;
}

let lastGrain = 0;
function grain(t: number): void {
  const m = music();
  if (!m || t < 0 || t >= m.buffer.duration) return;
  const now = performance.now();
  if (now - lastGrain < 45) return;
  lastGrain = now;
  const ac = context();
  if (ac.state === 'suspended') void ac.resume();
  const g = ac.createGain();
  const src = ac.createBufferSource();
  src.buffer = m.buffer;
  src.connect(g);
  g.connect(ac.destination);
  const at = ac.currentTime;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.9, at + 0.008);
  g.gain.setValueAtTime(0.9, at + 0.06);
  g.gain.linearRampToValueAtTime(0, at + 0.085);
  src.start(at, t, 0.09);
  src.onended = () => { src.disconnect(); g.disconnect(); };
}

/** For tests: whether a sound is running and where it is. */
export function soundState(): { running: boolean; position: number; linked: boolean } {
  return { running: !!source, position: source ? soundPosition() : 0, linked: !!music() };
}

export function startAudio(): void {
  setPlaybackClock(() => {
    const m = music();
    if (!m || !source) return null;
    const t = soundPosition();
    return t < m.buffer.duration ? t : null;
  });
  onPlayback((t, playing) => {
    if (!playing) { stopSound(); return; }
    if (!music()) return;
    const rate = store.get().ui.speed;
    // A loop wrap, a jump or a change of speed: start again from where the playhead is.
    if (!source || started.rate !== rate || Math.abs(soundPosition() - t) > 0.09) startSound(t, rate);
  });
  let prev = store.get();
  store.subscribe(() => {
    const s = store.get();
    const was = prev;
    prev = s;
    if (s.project.audio?.name !== was.project.audio?.name) { if (!music()) stopSound(); void relinkAudio(); }
    // Scrubbing: a short piece of the sound at every new playhead position.
    if (!s.ui.playing && !was.ui.playing && s.ui.scrubSound && s.ui.playhead !== was.ui.playhead && music()) grain(s.ui.playhead);
  });
  void relinkAudio();
}
