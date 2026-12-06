/** Music analysis (spec 7): band envelopes, onsets, tempo, MIDI. Sounds are made here; no audio file is needed. */
import { describe, expect, it } from 'vitest';
import { ENV_RATE, analyse, encodeBands, encodeWav, estimateTempo, mixdown, parseMidi, pickOnsets, pitchName } from '../src/core/audio';
import { channelValue, makeCtx } from '../src/core/eval';
import { clearMarkers, lengthForMusic, midiKeys, midiMarkers, onsetMarkers } from '../src/core/music';
import { basicProject, mod, track, withTracks } from './helpers/flames';

const SR = 22050;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** Short decaying bursts at the given times. */
function clicks(times: number[], seconds: number, freq = 1200, level = 0.8): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (const t of times) {
    const i0 = Math.round(t * SR);
    for (let i = 0; i < SR * 0.06 && i0 + i < out.length; i++) out[i0 + i] += level * Math.exp(-i / (SR * 0.012)) * Math.sin((2 * Math.PI * freq * i) / SR);
  }
  return out;
}

function tone(freq: number, seconds: number, level = 0.5): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  for (let i = 0; i < out.length; i++) out[i] = level * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
}

const beats = (bpm: number, offset: number, seconds: number) => { const out: number[] = []; for (let t = offset; t < seconds - 0.1; t += 60 / bpm) out.push(t); return out; };
const mean = (a: Uint8Array) => a.reduce((s, v) => s + v, 0) / a.length / 255;

describe('band envelopes', () => {
  it('a low tone is energy in the low band, a high tone in the high band', () => {
    const low = analyse(tone(70, 2), SR);
    expect(mean(low.bands.low)).toBeGreaterThan(0.8);
    expect(mean(low.bands.high)).toBeLessThan(0.1);
    const high = analyse(tone(6000, 2), SR);
    expect(mean(high.bands.high)).toBeGreaterThan(0.8);
    expect(mean(high.bands.low)).toBeLessThan(0.1);
    const mid = analyse(tone(700, 2), SR);
    expect(mean(mid.bands.mid)).toBeGreaterThan(0.8);
    expect(low.rate).toBe(ENV_RATE);
    expect(low.bands.full.length).toBe(200);
    expect(low.duration).toBeCloseTo(2, 3);
  });

  it('silence stays silent and the waveform peaks follow the sound', () => {
    const quiet = analyse(new Float32Array(SR), SR);
    expect(Math.max(...quiet.bands.full)).toBe(0);
    expect(estimateTempo(quiet.onset, quiet.rate)).toBeNull();
    const a = analyse(clicks([0.5], 1), SR);
    const at = Math.round(0.5 * a.peaks.rate);
    expect(a.peaks.max[at]).toBeGreaterThan(60);
    expect(a.peaks.max[at - 20]).toBe(0);
    expect(mixdown([new Float32Array([1, 0]), new Float32Array([0, 1])])).toEqual(new Float32Array([0.5, 0.5]));
  });

  it('feeds the audio follower modifier', () => {
    const a = analyse(clicks([1], 3), SR);
    const p0 = withTracks(basicProject(), track('camera.rotate', [[0, 10]], { modifiers: [mod('audio', { band: 'full', attack: 0, release: 0.2, amount: 90 })] }));
    const p = { ...p0, audio: { name: 'click.wav', duration: a.duration, rate: a.rate, bands: encodeBands(a) } };
    const v = (t: number) => channelValue(makeCtx(p), 'camera.rotate', t);
    expect(v(0.5)).toBeCloseTo(10, 6);
    expect(v(1.01)).toBeGreaterThan(60);
    expect(v(1.2)).toBeLessThan(v(1.01));
    expect(v(2.8)).toBeLessThan(11);
  });
});

describe('onsets', () => {
  it('finds each hit, close to where it is', () => {
    const times = [0.3, 0.71, 1.4, 1.52, 2.2, 3.05, 3.9];
    const a = analyse(clicks(times, 4.5), SR);
    const found = pickOnsets(a.onset, a.rate, 0.6);
    expect(found.length).toBe(times.length);
    found.forEach((t, i) => expect(Math.abs(t - times[i])).toBeLessThan(0.025));
  });

  it('a lower sensitivity keeps only the strong hits', () => {
    const loud = clicks([0.5, 1.5, 2.5], 3.2);
    const soft = clicks([1, 2], 3.2, 1200, 0.02);
    const a = analyse(loud.map((v, i) => v + soft[i]), SR);
    expect(pickOnsets(a.onset, a.rate, 1).length).toBe(5);
    expect(pickOnsets(a.onset, a.rate, 0.2).length).toBe(3);
  });
});

describe('tempo', () => {
  it.each([[128, 0.2], [90, 0.05], [174, 0.31], [100.5, 0.12]])('%d BPM from a click track', (bpm, offset) => {
    const a = analyse(clicks(beats(bpm, offset, 24), 24), SR);
    const g = estimateTempo(a.onset, a.rate)!;
    expect(Math.abs(g.bpm - bpm)).toBeLessThan(0.3);
    expect(g.confidence).toBeGreaterThan(0.6);
    // The offset is a beat: the same phase as the first click.
    const period = 60 / g.bpm;
    const d = (((g.offset - offset) % period) + period) % period;
    expect(Math.min(d, period - d)).toBeLessThan(0.03);
  });

  it('a kick with hats in between still reads as the beat, and noise has low confidence', () => {
    const r = rng(5);
    const kick = clicks(beats(120, 0.1, 20), 20, 60, 0.9);
    const hat = clicks(beats(240, 0.1, 20), 20, 7000, 0.15);
    const a = analyse(kick.map((v, i) => v + hat[i] + (r() - 0.5) * 0.01), SR);
    expect(estimateTempo(a.onset, a.rate)!.bpm).toBe(120);
    const noise = new Float32Array(SR * 12);
    for (let i = 0; i < noise.length; i++) noise[i] = (r() - 0.5) * 0.5;
    const n = analyse(noise, SR);
    const g = estimateTempo(n.onset, n.rate);
    expect(g === null || g.confidence < 0.3).toBe(true);
  });
});

describe('MIDI', () => {
  const vlq = (v: number): number[] => { const out = [v & 0x7f]; while ((v >>= 7)) out.unshift((v & 0x7f) | 0x80); return out; };
  const chunk = (id: string, body: number[]) => [...id].map((c) => c.charCodeAt(0)).concat([(body.length >>> 24) & 255, (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255], body);

  it('reads notes in seconds through a tempo change, with running status', () => {
    const header = chunk('MThd', [0, 1, 0, 2, 0, 96]);
    // Tempo track: 120 BPM, then 60 BPM from beat 2.
    const t0 = chunk('MTrk', [0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, ...vlq(192), 0xff, 0x51, 3, 0x0f, 0x42, 0x40, 0, 0xff, 0x2f, 0]);
    const t1 = chunk('MTrk', [
      0, 0xff, 0x03, 4, 0x4b, 0x69, 0x63, 0x6b,
      0, 0x90, 36, 100, ...vlq(48), 36, 0,            // note off by velocity 0, running status
      ...vlq(48), 0x90, 38, 64, ...vlq(96), 0x80, 38, 0, // beat 1 to beat 2
      ...vlq(96), 0x90, 36, 127, ...vlq(96), 0x80, 36, 0, // beat 3 (after the tempo change)
      0, 0xff, 0x2f, 0,
    ]);
    const f = parseMidi(new Uint8Array([...header, ...t0, ...t1]));
    expect(f.bpm).toBe(120);
    expect(f.tracks.length).toBe(1);
    expect(f.tracks[0].name).toBe('Kick');
    const n = f.tracks[0].notes;
    expect(n.map((x) => x.pitch)).toEqual([36, 38, 36]);
    expect(n[0].t).toBeCloseTo(0, 9);
    expect(n[0].dur).toBeCloseTo(0.25, 9);
    expect(n[1].t).toBeCloseTo(0.5, 9);
    expect(n[1].velocity).toBe(64);
    // Beat 3: one second of 120 BPM, then one beat at 60 BPM.
    expect(n[2].t).toBeCloseTo(2, 9);
    expect(n[2].dur).toBeCloseTo(1, 9);
    expect(pitchName(36)).toBe('C2');
    expect(pitchName(61)).toBe('C#4');
  });

  it('refuses what is not MIDI', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]))).toThrow(/not a MIDI/);
  });
});

describe('WAV writer', () => {
  it('writes a 16-bit mono file', () => {
    const w = encodeWav(new Float32Array([0, 1, -1, 0.5]), 8000);
    expect(w.length).toBe(44 + 8);
    expect(String.fromCharCode(...w.subarray(0, 4))).toBe('RIFF');
    const v = new DataView(w.buffer);
    expect(v.getUint32(24, true)).toBe(8000);
    expect(v.getInt16(46, true)).toBe(32767);
    expect(v.getInt16(48, true)).toBe(-32767);
  });
});

describe('music in the project', () => {
  it('the length from the music is a whole number of seconds, rounded up', () => {
    expect(lengthForMusic(183.2)).toBe(184);
    expect(lengthForMusic(60)).toBe(60);
    expect(lengthForMusic(0.3)).toBe(1);
  });

  it('onset markers replace the ones made before and leave hand-made markers alone', () => {
    const p0 = { ...basicProject(), markers: [{ id: 'a', t: 1, name: 'Drop', color: '#fff' }] };
    const p1 = onsetMarkers(p0, [0.5, 1, 2.5, 9]);
    // 1 s is taken by the hand-made marker, 9 s is after the end (6 s).
    expect(p1.markers.map((m) => [m.t, m.from])).toEqual([[0.5, 'onsets'], [1, undefined], [2.5, 'onsets']]);
    const p2 = onsetMarkers(p1, [3]);
    expect(p2.markers.map((m) => m.t)).toEqual([1, 3]);
    expect(clearMarkers(p2, 'onsets').markers.map((m) => m.name)).toEqual(['Drop']);
    expect(clearMarkers(p2).markers).toEqual([]);
  });

  it('MIDI notes become markers, or keys whose value follows the velocity', () => {
    const notes = [{ t: 1, dur: 0.5, pitch: 36, velocity: 127, channel: 9 }, { t: 2, dur: 0.25, pitch: 36, velocity: 64, channel: 9 }, { t: 7, dur: 0.5, pitch: 36, velocity: 100, channel: 9 }];
    expect(midiMarkers(basicProject(), notes).markers.map((m) => [m.t, m.from])).toEqual([[1, 'midi'], [2, 'midi']]);
    const ch = 'iterators[0].pre.offset.x';
    const v = (p: ReturnType<typeof basicProject>, t: number) => channelValue(makeCtx(p), ch, t);
    const plain = midiKeys(basicProject(), [ch], notes, 0, 1);
    expect(v(plain, 1)).toBeCloseTo(1, 9);
    expect(v(plain, 2)).toBeCloseTo(0.5, 9);
    expect(plain.tracks.find((t) => t.channel === ch)!.keys.length).toBe(2);
    // As pulses: up at the note, back to the softest value when it ends, flat until the next note.
    const pulse = midiKeys(basicProject(), [ch], notes, 0.2, 1.2, true);
    expect(v(pulse, 1)).toBeCloseTo(1.2, 9);
    expect(v(pulse, 1.25)).toBeLessThan(1.2);
    expect(v(pulse, 1.25)).toBeGreaterThan(0.2);
    expect(v(pulse, 1.5)).toBeCloseTo(0.2, 9);
    expect(v(pulse, 1.9)).toBeCloseTo(0.2, 9);
    expect(v(pulse, 2)).toBeCloseTo(0.7, 9);
  });
});
