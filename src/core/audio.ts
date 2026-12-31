/**
 * Music analysis (spec 7), all on plain sample arrays so it runs in a test as well as in the browser:
 * band envelopes for the audio follower and the lanes, waveform peaks, onsets, a tempo estimate, and a MIDI reader.
 */
import type { AudioRef } from './project';
import { encodeBand } from './eval';

/** Envelope samples per second. */
export const ENV_RATE = 100;
/** Waveform buckets per second. */
export const PEAK_RATE = 200;

export type Band = 'low' | 'mid' | 'high' | 'full';

export interface Analysis {
  duration: number;
  rate: number;
  /** Energy of each band, 0..255, where 255 is that band's loudest moment. */
  bands: Record<Band, Uint8Array>;
  /** How much the sound rose at each envelope sample (0 = no rise). */
  onset: Float32Array;
  peaks: { rate: number; min: Int8Array; max: Int8Array };
}

export function mixdown(channels: ArrayLike<number>[]): Float32Array {
  const n = channels.length ? channels[0].length : 0;
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i];
  if (channels.length > 1) for (let i = 0; i < n; i++) out[i] /= channels.length;
  return out;
}

const LOW_HZ = 200;
const HIGH_HZ = 2000;

export function analyse(mono: ArrayLike<number>, sampleRate: number): Analysis {
  const n = mono.length;
  const hop = sampleRate / ENV_RATE;
  const frames = Math.max(1, Math.ceil(n / hop));
  const rms: Record<Band, Float32Array> = { low: new Float32Array(frames), mid: new Float32Array(frames), high: new Float32Array(frames), full: new Float32Array(frames) };
  const count = new Float32Array(frames);
  // Two one-pole filters in a row at each crossover: low = below 200 Hz, high = above 2 kHz, mid = between.
  const aL = 1 - Math.exp((-2 * Math.PI * LOW_HZ) / sampleRate);
  const aH = 1 - Math.exp((-2 * Math.PI * HIGH_HZ) / sampleRate);
  let l1 = 0, l2 = 0, a1 = 0, a2 = 0, b1 = 0, b2 = 0, m1 = 0, m2 = 0;
  const pkHop = sampleRate / PEAK_RATE;
  const pkN = Math.max(1, Math.ceil(n / pkHop));
  const pmin = new Float32Array(pkN);
  const pmax = new Float32Array(pkN);
  for (let i = 0; i < n; i++) {
    const x = mono[i];
    l1 += aL * (x - l1); l2 += aL * (l1 - l2);
    const low = l2;
    // High: what two high-passes at 2 kHz leave.
    a1 += aH * (x - a1); const hp1 = x - a1;
    a2 += aH * (hp1 - a2); const high = hp1 - a2;
    // Mid: high-passed twice at 200 Hz, then low-passed twice at 2 kHz.
    b1 += aL * (x - b1); const q1 = x - b1;
    b2 += aL * (q1 - b2); const q2 = q1 - b2;
    m1 += aH * (q2 - m1); m2 += aH * (m1 - m2);
    const mid = m2;
    const f = Math.min(frames - 1, Math.floor(i / hop));
    rms.low[f] += low * low; rms.mid[f] += mid * mid; rms.high[f] += high * high; rms.full[f] += x * x;
    count[f]++;
    const p = Math.min(pkN - 1, Math.floor(i / pkHop));
    if (x < pmin[p]) pmin[p] = x;
    if (x > pmax[p]) pmax[p] = x;
  }
  const peakOf: Record<Band, number> = { low: 0, mid: 0, high: 0, full: 0 };
  for (const b of ['low', 'mid', 'high', 'full'] as Band[]) {
    const r = rms[b];
    for (let f = 0; f < frames; f++) { r[f] = count[f] ? Math.sqrt(r[f] / count[f]) : 0; if (r[f] > peakOf[b]) peakOf[b] = r[f]; }
  }
  // A band that is almost silent is not blown up into noise: it is measured against the whole sound at least.
  const floor = peakOf.full * 0.05;
  const bands = {} as Record<Band, Uint8Array>;
  for (const b of ['low', 'mid', 'high', 'full'] as Band[]) {
    const norm = Math.max(peakOf[b], floor, 1e-9);
    const out = new Uint8Array(frames);
    for (let f = 0; f < frames; f++) out[f] = Math.min(255, Math.round((rms[b][f] / norm) * 255));
    bands[b] = out;
  }
  // Onset strength: the rise of the (compressed) energy, summed over the three bands.
  const onset = new Float32Array(frames);
  const ref = Math.max(peakOf.full, 1e-9);
  const comp = (v: number) => Math.log(1 + (100 * v) / ref);
  for (let f = 1; f < frames; f++) {
    let s = 0;
    for (const b of ['low', 'mid', 'high'] as Band[]) { const d = comp(rms[b][f]) - comp(rms[b][f - 1]); if (d > 0) s += d; }
    onset[f] = s;
  }
  let top = 1e-9;
  for (let p = 0; p < pkN; p++) top = Math.max(top, -pmin[p], pmax[p]);
  const min = new Int8Array(pkN);
  const max = new Int8Array(pkN);
  for (let p = 0; p < pkN; p++) { min[p] = Math.round((pmin[p] / top) * 127); max[p] = Math.round((pmax[p] / top) * 127); }
  return { duration: n / sampleRate, rate: ENV_RATE, bands, onset, peaks: { rate: PEAK_RATE, min, max } };
}

export function encodeBands(a: Analysis): NonNullable<AudioRef['bands']> {
  return { low: encodeBand(a.bands.low), mid: encodeBand(a.bands.mid), high: encodeBand(a.bands.high), full: encodeBand(a.bands.full) };
}

/** Times where the sound starts something new. Sensitivity 0 keeps only the strongest hits, 1 nearly every rise. */
export function pickOnsets(onset: ArrayLike<number>, rate: number, sensitivity: number): number[] {
  const n = onset.length;
  if (n < 3) return [];
  let mean = 0;
  for (let i = 0; i < n; i++) mean += onset[i];
  mean /= n;
  let sd = 0;
  for (let i = 0; i < n; i++) sd += (onset[i] - mean) ** 2;
  sd = Math.sqrt(sd / n);
  if (!(sd > 0)) return [];
  const s = Math.min(1, Math.max(0, sensitivity));
  const k = 3.2 - 3 * s;
  const win = Math.round(rate * 0.5);
  // Running sum for the local mean.
  const acc = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) acc[i + 1] = acc[i] + onset[i];
  const gap = Math.max(1, Math.round(rate * 0.07));
  const out: number[] = [];
  let last = -gap;
  for (let i = 1; i < n - 1; i++) {
    const v = onset[i];
    if (v < onset[i - 1] || v <= onset[i + 1]) continue;
    const a = Math.max(0, i - win);
    const b = Math.min(n, i + win + 1);
    const local = (acc[b] - acc[a]) / (b - a);
    if (v < local + k * sd) continue;
    if (i - last < gap) { if (out.length && v > onset[last]) { out[out.length - 1] = i / rate; last = i; } continue; }
    out.push(i / rate);
    last = i;
  }
  return out;
}

export interface TempoGuess {
  bpm: number;
  /** 0..1: how regular the pulse is at this tempo. */
  confidence: number;
  /** Time of a beat near the start, seconds. */
  offset: number;
}

/** Tempo from the regularity of the onsets (autocorrelation over several beats). Null when there is nothing to hear. */
export function estimateTempo(onset: ArrayLike<number>, rate: number, minBpm = 60, maxBpm = 200): TempoGuess | null {
  const n = Math.min(onset.length, Math.round(rate * 180));
  if (n < rate * 4) return null;
  const o = new Float32Array(n);
  let mean = 0;
  for (let i = 0; i < n; i++) mean += onset[i];
  mean /= n;
  let energy = 0;
  for (let i = 0; i < n; i++) { o[i] = Math.max(0, onset[i] - mean); energy += o[i] * o[i]; }
  if (!(energy > 0)) return null;
  // Widen each onset a little (about 15 ms either side) so beats that fall between envelope samples still line up.
  for (let pass = 0; pass < 2; pass++) {
    let prev = 0;
    for (let i = 0; i < n; i++) { const cur = o[i]; const next = i + 1 < n ? o[i + 1] : 0; o[i] = 0.25 * prev + 0.5 * cur + 0.25 * next; prev = cur; }
  }
  energy = 0;
  for (let i = 0; i < n; i++) energy += o[i] * o[i];
  const at = (x: number) => { const i = Math.floor(x); if (i < 0 || i >= n - 1) return 0; const f = x - i; return o[i] + (o[i + 1] - o[i]) * f; };
  /** Correlation of the onsets with themselves one beat later (averaged over `beats` beats), 0..1. */
  const corr = (bpm: number, beats: number): number => {
    const lag = (60 / bpm) * rate;
    let s = 0;
    for (let k = 1; k <= beats; k++) for (let i = 0; i < n; i++) if (o[i] > 0) s += o[i] * at(i + k * lag);
    return s / (beats * energy);
  };
  const prior = (bpm: number) => Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2);
  let best = { bpm: 0, score: -1 };
  for (let bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
    const score = corr(bpm, 4) * prior(bpm);
    if (score > best.score) best = { bpm, score };
  }
  // A pulse at twice the tempo that is as regular is the beat itself (half its tempo always fits too).
  if (best.bpm * 2 <= maxBpm && corr(best.bpm * 2, 4) >= 0.85 * corr(best.bpm, 4)) best = { bpm: best.bpm * 2, score: best.score };
  // Refine: more beats make the peak narrow.
  let fine = { bpm: best.bpm, score: -1 };
  for (let bpm = best.bpm - 0.6; bpm <= best.bpm + 0.6; bpm += 0.02) {
    const score = corr(bpm, 8);
    if (score > fine.score) fine = { bpm, score };
  }
  let bpm = Math.round(fine.bpm * 10) / 10;
  if (Math.abs(fine.bpm - Math.round(fine.bpm)) <= 0.15) bpm = Math.round(fine.bpm);
  // What unrelated onsets would score by chance is taken off, so steady noise reads as no pulse.
  let sum = 0;
  for (let i = 0; i < n; i++) sum += o[i];
  const chance = (sum * sum) / (n * energy);
  const confidence = Math.min(1, Math.max(0, (corr(bpm, 4) - chance) / Math.max(1e-9, 1 - chance)));
  // Phase: where a comb of beats collects the most onsets.
  const period = (60 / bpm) * rate;
  let bestPhase = 0;
  let bestSum = -1;
  for (let ph = 0; ph < period; ph += 0.5) {
    let s = 0;
    for (let x = ph; x < n - 1; x += period) s += at(x);
    if (s > bestSum) { bestSum = s; bestPhase = ph; }
  }
  return { bpm, confidence, offset: bestPhase / rate };
}

// ---------------------------------------------------------------- MIDI

export interface MidiNote { t: number; dur: number; pitch: number; velocity: number; channel: number }
export interface MidiTrack { name: string; notes: MidiNote[] }
export interface MidiFile { tracks: MidiTrack[]; bpm: number }

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function pitchName(pitch: number): string { return `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${Math.floor(pitch / 12) - 1}`; }

/** Read a standard MIDI file: the notes of every track, in seconds (the tempo map is followed). */
export function parseMidi(data: ArrayBuffer | Uint8Array): MidiFile {
  const b = data instanceof Uint8Array ? data : new Uint8Array(data);
  let p = 0;
  const need = (k: number) => { if (p + k > b.length) throw new Error('This MIDI file ends too early.'); };
  const u8 = () => { need(1); return b[p++]; };
  const u16 = () => { need(2); const v = (b[p] << 8) | b[p + 1]; p += 2; return v; };
  const u32 = () => { need(4); const v = b[p] * 16777216 + ((b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]); p += 4; return v; };
  const tag = () => { need(4); const s = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]); p += 4; return s; };
  const vlq = () => { let v = 0; for (let i = 0; i < 4; i++) { const c = u8(); v = (v << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return v; };
  if (tag() !== 'MThd') throw new Error('This is not a MIDI file.');
  const hlen = u32();
  u16();
  const ntrks = u16();
  const division = u16();
  p += hlen - 6;
  if (!division) throw new Error('This MIDI file has no time base.');
  if (division & 0x8000) throw new Error('MIDI files timed in film frames (SMPTE) are not supported.');
  const tempos: { tick: number; us: number }[] = [];
  const raw: { name: string; notes: { tick: number; end: number; pitch: number; velocity: number; channel: number }[] }[] = [];
  for (let t = 0; t < ntrks && p < b.length; t++) {
    const id = tag();
    const len = u32();
    const end = p + len;
    if (id !== 'MTrk') { p = end; t--; continue; }
    let tick = 0;
    let status = 0;
    let name = '';
    const notes: (typeof raw)[number]['notes'] = [];
    const open = new Map<number, number>();
    while (p < end) {
      tick += vlq();
      let st = u8();
      if (st < 0x80) { p--; st = status; } else if (st < 0xf0) status = st;
      const hi = st & 0xf0;
      const ch = st & 0x0f;
      if (st === 0xff) {
        const type = u8();
        const l = vlq();
        if (type === 0x51 && l === 3) tempos.push({ tick, us: (b[p] << 16) | (b[p + 1] << 8) | b[p + 2] });
        else if (type === 0x03 && !name) name = String.fromCharCode(...b.subarray(p, p + l));
        p += l;
      } else if (st === 0xf0 || st === 0xf7) { p += vlq(); } else if (hi === 0x90 || hi === 0x80) {
        const pitch = u8();
        const vel = u8();
        const key = ch * 128 + pitch;
        const prev = open.get(key);
        if (prev !== undefined) { notes[prev].end = tick; open.delete(key); }
        if (hi === 0x90 && vel > 0) { open.set(key, notes.length); notes.push({ tick, end: tick, pitch, velocity: vel, channel: ch }); }
      } else if (hi === 0xc0 || hi === 0xd0) p += 1; else p += 2;
    }
    p = end;
    raw.push({ name, notes });
  }
  tempos.sort((a, c) => a.tick - c.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
  // Seconds at the start of each tempo stretch.
  const starts: number[] = [0];
  for (let i = 1; i < tempos.length; i++) starts.push(starts[i - 1] + ((tempos[i].tick - tempos[i - 1].tick) / division) * (tempos[i - 1].us / 1e6));
  const sec = (tick: number) => {
    let i = tempos.length - 1;
    while (i > 0 && tempos[i].tick > tick) i--;
    return starts[i] + ((tick - tempos[i].tick) / division) * (tempos[i].us / 1e6);
  };
  const tracks = raw.filter((r) => r.notes.length).map((r, i) => ({
    name: r.name || `Track ${i + 1}`,
    notes: r.notes.map((nt) => ({ t: sec(nt.tick), dur: sec(nt.end) - sec(nt.tick), pitch: nt.pitch, velocity: nt.velocity, channel: nt.channel })).sort((a, c) => a.t - c.t),
  }));
  return { tracks, bpm: Math.round((60e6 / tempos[0].us) * 1000) / 1000 };
}

// ---------------------------------------------------------------- WAV

/** A 16-bit PCM WAV file from samples in -1..1 (tests and the calibration of the audio path). */
export function encodeWav(mono: ArrayLike<number>, sampleRate: number): Uint8Array {
  const n = mono.length;
  const out = new Uint8Array(44 + n * 2);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => { for (let i = 0; i < s.length; i++) out[o + i] = s.charCodeAt(i); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, mono[i])) * 32767), true);
  return out;
}
