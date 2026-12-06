/** The music lane of the timeline (spec 7): the waveform, or the energy of three bands. */
import { decodeBand } from '../../core/eval';
import type { AudioRef, Project } from '../../core/project';
import { music } from '../audio';
import type { UiState } from '../store';

export const LANE_HEIGHT = 40;

export function laneOn(project: Project, ui: UiState): boolean {
  return !!project.audio && (ui.lanes.waveform || ui.lanes.bands);
}

type Decoded = { low: Uint8Array; mid: Uint8Array; high: Uint8Array; full: Uint8Array };
const decoded = new WeakMap<AudioRef, Decoded>();
function bandsOf(a: AudioRef): Decoded | null {
  if (!a.bands) return null;
  let d = decoded.get(a);
  if (!d) { d = { low: decodeBand(a.bands.low), mid: decodeBand(a.bands.mid), high: decodeBand(a.bands.high), full: decodeBand(a.bands.full) }; decoded.set(a, d); }
  return d;
}

const BAND_COLOURS = { low: '#c9743a', mid: '#b3a98c', high: '#6fb0d6' } as const;

interface Geo { w: number; t0: number; t1: number }

/** Highest value of an envelope between two times. */
function peak(env: ArrayLike<number>, rate: number, ta: number, tb: number): number {
  const a = Math.max(0, Math.floor(ta * rate));
  const b = Math.min(env.length - 1, Math.max(a, Math.ceil(tb * rate) - 1));
  let m = 0;
  for (let i = a; i <= b; i++) if (env[i] > m) m = env[i];
  return m;
}

export function drawAudioLane(c: CanvasRenderingContext2D, g: Geo, y0: number, h: number, project: Project, ui: UiState): void {
  const a = project.audio;
  if (!a) return;
  c.fillStyle = 'rgba(8,9,10,0.72)';
  c.fillRect(0, y0, g.w, h);
  const span = g.t1 - g.t0;
  const x0 = Math.max(0, Math.floor(((0 - g.t0) / span) * g.w));
  const x1 = Math.min(g.w, Math.ceil(((Math.min(a.duration, project.settings.length) - g.t0) / span) * g.w));
  const tAt = (x: number) => g.t0 + (x / g.w) * span;
  const linked = music();
  const bands = bandsOf(a);
  if (ui.lanes.bands && bands) {
    const sh = (h - 4) / 3;
    (['high', 'mid', 'low'] as const).forEach((b, k) => {
      const base = y0 + 2 + (k + 1) * sh;
      c.fillStyle = BAND_COLOURS[b];
      for (let x = x0; x < x1; x++) {
        const v = peak(bands[b], a.rate, tAt(x), tAt(x + 1)) / 255;
        if (v > 0.004) { const bh = Math.max(1, v * (sh - 1)); c.fillRect(x, base - bh, 1, bh); }
      }
    });
    return;
  }
  const mid = y0 + h / 2;
  const hh = h / 2 - 2;
  if (linked) {
    const { rate, min, max } = linked.analysis.peaks;
    c.fillStyle = '#8b93a0';
    for (let x = x0; x < x1; x++) {
      const i0 = Math.max(0, Math.floor(tAt(x) * rate));
      const i1 = Math.min(min.length - 1, Math.max(i0, Math.ceil(tAt(x + 1) * rate) - 1));
      let lo = 127;
      let hi = -127;
      for (let i = i0; i <= i1; i++) { if (min[i] < lo) lo = min[i]; if (max[i] > hi) hi = max[i]; }
      if (hi < lo) continue;
      const top = mid - (hi / 127) * hh;
      const bottom = mid - (lo / 127) * hh;
      c.fillRect(x, top, 1, Math.max(1, bottom - top));
    }
  } else if (bands) {
    // The sound is not linked in this browser: the loudness the project carries stands in for the waveform.
    c.fillStyle = '#5b626d';
    for (let x = x0; x < x1; x++) {
      const v = (peak(bands.full, a.rate, tAt(x), tAt(x + 1)) / 255) * hh;
      c.fillRect(x, mid - v, 1, Math.max(1, 2 * v));
    }
  }
}
