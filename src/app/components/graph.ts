/**
 * Graph mode of the timeline (spec 5.3): the curves of the selected rows, their keys and handles, and over them what
 * Chaotica will compute from the exported knots. Pure drawing and hit testing; the gestures live in Timeline.tsx.
 */
import { splitChannel } from '../../core/chaos';
import * as edit from '../../core/edit';
import { Ctx, baseValue, channelValue } from '../../core/eval';
import { LawCurve, evalPrepared, prepared, writtenCurve } from '../../core/law';
import { Key, Track, evalKeys, handlePoints } from '../../core/tracks';
import { colourOf } from '../rows';
import type { CompileInfo, UiState } from '../store';

export interface GraphGeo { w: number; h: number; t0: number; t1: number; top: number }

export interface GraphCurve {
  channel: string;
  track: Track;
  colour: string;
  keys: Key[];
  /** The value on every sampled column: with modifiers, the keys alone (only when that differs), the exported curve, the file's own curve. */
  final: Float64Array;
  plain: Float64Array | null;
  exported: Float64Array | null;
  ghost: Float64Array | null;
  knots: ArrayLike<number> | null;
  /** Lowest and highest value in view. */
  lo: number;
  hi: number;
}

export interface GraphScene { curves: GraphCurve[]; step: number; n: number }

/** The value range on screen: one for all curves, or (normalised) one per curve. */
export interface GraphFit { lo: number; hi: number; ranges: Map<string, [number, number]> | null }

const STEP = 2;
const PAD = 14;
export const MAX_CURVES = 32;

const C = { grid: '#191c20', gridMajor: '#262b32', fg2: '#727985', fg3: '#4a5059', bg: '#101214', accent: '#ff9a3d', accentHi: '#ffc68a', exported: '#e4e6e9', ghost: '#6fb0d6' };
const MONO = '10px "Cascadia Mono", "JetBrains Mono", ui-monospace, Consolas, monospace';

/** Rows drawn as curves: the selected ones that are animated, or every animated track when none is. */
export function graphChannels(ui: UiState, tracks: Map<string, Track>): string[] {
  const usable = (ch: string) => { const t = tracks.get(ch); return !!t && !t.missing && (!!t.native || t.keys.length > 0 || t.modifiers.length > 0); };
  const picked = ui.selectedChannels.filter(usable);
  return (picked.length ? picked : Array.from(tracks.keys()).filter(usable)).slice(0, MAX_CURVES);
}

const fileCurves = new WeakMap<object, LawCurve>();

let cache: { key: unknown[]; scene: GraphScene } | null = null;

export function buildScene(ctx: Ctx, channels: string[], g: GraphGeo, info: CompileInfo | null, showExported: boolean): GraphScene {
  const fresh = info && info.forProject === ctx.project ? info : null;
  const key = [ctx.project, g.t0, g.t1, g.w, showExported ? fresh : null, channels.join('|')];
  if (cache && cache.key.length === key.length && cache.key.every((k, i) => k === key[i])) return cache.scene;
  const n = Math.floor(g.w / STEP) + 2;
  const span = g.t1 - g.t0;
  const tAt = (i: number) => g.t0 + ((i * STEP) / g.w) * span;
  const period = ctx.flame.anim.wrap && ctx.flame.anim.length && ctx.flame.anim.length > 0 ? ctx.flame.anim.length : null;
  const curves: GraphCurve[] = [];
  for (const channel of channels) {
    const track = ctx.trackOf.get(channel);
    const sp = splitChannel(ctx.flame, channel);
    if (!track || !sp) continue;
    const final = new Float64Array(n);
    const modded = !track.native && track.keys.length > 0 && track.modifiers.some((m) => m.on);
    const plain = modded ? new Float64Array(n) : null;
    const base = baseValue(ctx, sp.param, sp.comp);
    let exported: Float64Array | null = null;
    let knots: ArrayLike<number> | null = null;
    const ec = showExported && fresh ? fresh.curves[sp.param.path] : undefined;
    const law = ec && ec.mode === 'curve' && ec.knots.length ? prepared(writtenCurve(ec)) : null;
    if (law) { exported = new Float64Array(n); knots = ec!.knots; }
    let ghost: Float64Array | null = null;
    let fileLaw = null;
    if (sp.param.curve && !track.native) {
      let lc = fileCurves.get(sp.param.curve);
      if (!lc) { lc = { ...sp.param.curve, wrapPeriod: period }; fileCurves.set(sp.param.curve, lc); }
      fileLaw = prepared(lc);
      ghost = new Float64Array(n);
    }
    let lo = Infinity;
    let hi = -Infinity;
    const see = (v: number) => { if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } };
    for (let i = 0; i < n; i++) {
      const t = tAt(i);
      see(final[i] = channelValue(ctx, channel, t));
      if (plain) see(plain[i] = evalKeys(track, t, base));
      if (exported && law) exported[i] = evalPrepared(law, t, sp.comp);
      if (ghost && fileLaw) ghost[i] = evalPrepared(fileLaw, t, sp.comp);
    }
    const keys = edit.shownKeys(track);
    for (const k of keys) if (k.t >= g.t0 && k.t <= g.t1) see(k.v);
    if (!(hi >= lo)) { lo = 0; hi = 1; }
    curves.push({ channel, track, colour: colourOf(channel), keys, final, plain, exported, ghost, knots, lo, hi });
  }
  const scene = { curves, step: STEP, n };
  cache = { key, scene };
  return scene;
}

const NORMAL_VIEW: [number, number] = [0, 1];

/** Fit the values in view, with room above and below. */
export function fitScene(scene: GraphScene, graph: UiState['graph']): GraphFit {
  const widen = (lo: number, hi: number): [number, number] => {
    if (hi - lo < 1e-9) { const m = Math.max(Math.abs(lo) * 0.1, 0.05); return [lo - m, hi + m]; }
    return [lo, hi];
  };
  // One curve alone keeps its real scale: normalising is for comparing several.
  const norm = graph.normalise && scene.curves.length > 1;
  // A range the user set belongs to the kind of view it was set in.
  const auto = graph.auto || graph.normView !== norm;
  if (norm) {
    const ranges = new Map<string, [number, number]>();
    for (const c of scene.curves) ranges.set(c.channel, widen(c.lo, c.hi));
    const [lo, hi] = auto ? NORMAL_VIEW : [graph.lo, graph.hi];
    return { lo, hi, ranges };
  }
  if (!auto) return { lo: graph.lo, hi: graph.hi, ranges: null };
  let lo = Infinity;
  let hi = -Infinity;
  for (const c of scene.curves) { if (c.lo < lo) lo = c.lo; if (c.hi > hi) hi = c.hi; }
  if (!(hi >= lo)) { lo = 0; hi = 1; }
  [lo, hi] = widen(lo, hi);
  return { lo, hi, ranges: null };
}

const plotH = (g: GraphGeo) => Math.max(10, g.h - g.top - 2 * PAD);

/** Screen y of a value on a curve. */
export function yOf(g: GraphGeo, fit: GraphFit, channel: string, v: number): number {
  let u = v;
  if (fit.ranges) { const r = fit.ranges.get(channel); if (r) u = (v - r[0]) / (r[1] - r[0]); }
  return g.top + PAD + (1 - (u - fit.lo) / (fit.hi - fit.lo)) * plotH(g);
}

export function vOf(g: GraphGeo, fit: GraphFit, channel: string, y: number): number {
  const u = fit.lo + (1 - (y - g.top - PAD) / plotH(g)) * (fit.hi - fit.lo);
  const r = fit.ranges?.get(channel);
  return r ? r[0] + u * (r[1] - r[0]) : u;
}

/** Value change of one pixel upwards, for a track. */
export function valuePerPx(g: GraphGeo, fit: GraphFit, channel: string): number {
  const r = fit.ranges?.get(channel);
  return ((fit.hi - fit.lo) / plotH(g)) * (r ? r[1] - r[0] : 1);
}

/** The value range after dragging the view by dy pixels, or zooming it around a height. */
export function panValues(g: GraphGeo, fit: GraphFit, dy: number): { lo: number; hi: number } {
  const d = (dy * (fit.hi - fit.lo)) / plotH(g);
  return { lo: fit.lo + d, hi: fit.hi + d };
}

export function zoomValues(g: GraphGeo, fit: GraphFit, y: number, factor: number): { lo: number; hi: number } {
  const at = fit.lo + (1 - (y - g.top - PAD) / plotH(g)) * (fit.hi - fit.lo);
  return { lo: at + (fit.lo - at) * factor, hi: at + (fit.hi - at) * factor };
}

const xOf = (g: GraphGeo, t: number) => ((t - g.t0) / (g.t1 - g.t0)) * g.w;

function niceStep(span: number, target: number): number {
  const raw = span / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
}

function label(v: number, step: number): string {
  const d = Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));
  return (Math.abs(v) < step * 1e-6 ? 0 : v).toFixed(d);
}

export interface HandleHit { keyId: string; side: 'in' | 'out'; channel: string }

/** Handles of the selected keys, as screen points. */
export function handlesOf(scene: GraphScene, g: GraphGeo, fit: GraphFit, sel: Set<string>): { hit: HandleHit; kx: number; ky: number; x: number; y: number }[] {
  const out: { hit: HandleHit; kx: number; ky: number; x: number; y: number }[] = [];
  if (!sel.size) return out;
  for (const c of scene.curves) {
    if (c.track.native) continue;
    c.keys.forEach((k, i) => {
      if (!sel.has(k.id)) return;
      const hp = handlePoints(c.track, i);
      const kx = xOf(g, k.t);
      const ky = yOf(g, fit, c.channel, k.v);
      for (const side of ['in', 'out'] as const) {
        const p = hp[side];
        if (p) out.push({ hit: { keyId: k.id, side, channel: c.channel }, kx, ky, x: xOf(g, p[0]), y: yOf(g, fit, c.channel, p[1]) });
      }
    });
  }
  return out;
}

export function handleAt(scene: GraphScene, g: GraphGeo, fit: GraphFit, sel: Set<string>, x: number, y: number): HandleHit | null {
  let best: { d: number; hit: HandleHit } | null = null;
  for (const h of handlesOf(scene, g, fit, sel)) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d <= 7 && (!best || d < best.d)) best = { d, hit: h.hit };
  }
  return best ? best.hit : null;
}

export function keyAt(scene: GraphScene, g: GraphGeo, fit: GraphFit, x: number, y: number): { id: string; t: number; channel: string } | null {
  let best: { d: number; id: string; t: number; channel: string } | null = null;
  for (const c of scene.curves) {
    for (const k of c.keys) {
      const kx = xOf(g, k.t);
      if (Math.abs(kx - x) > 7) continue;
      const d = Math.hypot(kx - x, yOf(g, fit, c.channel, k.v) - y);
      if (d <= 7 && (!best || d < best.d)) best = { d, id: k.id, t: k.t, channel: c.channel };
    }
  }
  return best;
}

/** The curve under a point (its keys-alone line when modifiers ride on it). */
export function curveAt(scene: GraphScene, g: GraphGeo, fit: GraphFit, x: number, y: number): string | null {
  const i = Math.min(scene.n - 2, Math.max(0, Math.floor(x / scene.step)));
  const f = x / scene.step - i;
  let best: { d: number; channel: string } | null = null;
  for (const c of scene.curves) {
    for (const line of [c.plain ?? c.final, c.final]) {
      const v = line[i] + (line[i + 1] - line[i]) * f;
      const d = Math.abs(yOf(g, fit, c.channel, v) - y);
      if (d <= 6 && (!best || d < best.d)) best = { d, channel: c.channel };
    }
  }
  return best ? best.channel : null;
}

export function keysInBox(scene: GraphScene, g: GraphGeo, fit: GraphFit, x0: number, y0: number, x1: number, y1: number): string[] {
  const ids: string[] = [];
  for (const c of scene.curves) {
    for (const k of c.keys) {
      const kx = xOf(g, k.t);
      if (kx < x0 - 3 || kx > x1 + 3) continue;
      const ky = yOf(g, fit, c.channel, k.v);
      if (ky >= y0 - 3 && ky <= y1 + 3) ids.push(k.id);
    }
  }
  return ids;
}

function polyline(c: CanvasRenderingContext2D, g: GraphGeo, fit: GraphFit, channel: string, line: Float64Array, step: number): void {
  c.beginPath();
  let pen = false;
  const top = g.top - 40;
  const bottom = g.h + 40;
  for (let i = 0; i < line.length; i++) {
    const v = line[i];
    if (!Number.isFinite(v)) { pen = false; continue; }
    const y = Math.min(bottom, Math.max(top, yOf(g, fit, channel, v)));
    if (pen) c.lineTo(i * step, y); else { c.moveTo(i * step, y); pen = true; }
  }
  c.stroke();
}

export function drawGraph(c: CanvasRenderingContext2D, g: GraphGeo, scene: GraphScene, fit: GraphFit, ui: UiState, length: number): void {
  // Value grid.
  c.font = MONO;
  c.textBaseline = 'middle';
  if (fit.ranges) {
    for (const u of [0, 0.5, 1]) {
      const y = Math.round(g.top + PAD + (1 - (u - fit.lo) / (fit.hi - fit.lo)) * plotH(g));
      if (y < g.top || y > g.h) continue;
      c.fillStyle = u === 0.5 ? C.grid : C.gridMajor;
      c.fillRect(0, y, g.w, 1);
      c.fillStyle = C.fg3;
      c.fillText(u === 0 ? 'lowest' : u === 1 ? 'highest' : '', 6, y - 7);
    }
  } else {
    const step = niceStep(fit.hi - fit.lo, plotH(g) / 44);
    for (let v = Math.ceil(fit.lo / step - 1) * step; v <= fit.hi + step; v += step) {
      const y = Math.round(yOf(g, fit, '', v));
      if (y < g.top + 2 || y > g.h) continue;
      c.fillStyle = Math.abs(v) < step * 1e-6 ? C.gridMajor : C.grid;
      c.fillRect(0, y, g.w, 1);
      c.fillStyle = C.fg2;
      c.fillText(label(v, step), 6, y - 7);
    }
  }
  c.textBaseline = 'alphabetic';

  const selCh = new Set(ui.selectedChannels);
  const selKeys = ui.selectedKeys;
  const dimOthers = scene.curves.some((cv) => selCh.has(cv.channel)) && scene.curves.some((cv) => !selCh.has(cv.channel));
  c.lineJoin = 'round';
  for (const cv of scene.curves) {
    const alpha = (cv.track.muted ? 0.35 : 1) * (dimOthers && !selCh.has(cv.channel) ? 0.45 : 1);
    if (cv.ghost) {
      c.globalAlpha = 0.5 * alpha; c.strokeStyle = C.ghost; c.lineWidth = 1; c.setLineDash([1, 3]);
      polyline(c, g, fit, cv.channel, cv.ghost, scene.step);
      c.setLineDash([]);
    }
    if (cv.plain) {
      c.globalAlpha = 0.6 * alpha; c.strokeStyle = cv.colour; c.lineWidth = 1; c.setLineDash([3, 3]);
      polyline(c, g, fit, cv.channel, cv.plain, scene.step);
      c.setLineDash([]);
    }
    c.globalAlpha = alpha; c.strokeStyle = cv.colour; c.lineWidth = 1.6;
    polyline(c, g, fit, cv.channel, cv.final, scene.step);
    if (cv.exported) {
      // What Chaotica computes from the exported knots, drawn thin over the track.
      c.globalAlpha = 0.7 * alpha; c.strokeStyle = C.exported; c.lineWidth = 0.75;
      polyline(c, g, fit, cv.channel, cv.exported, scene.step);
      if (cv.knots && cv.knots.length * 3 < g.w) {
        c.fillStyle = C.exported;
        for (let i = 0; i < cv.knots.length; i++) {
          const t = cv.knots[i];
          if (t < g.t0 || t > g.t1) continue;
          const x = xOf(g, t);
          const col = Math.min(scene.n - 2, Math.max(0, Math.floor(x / scene.step)));
          const f = x / scene.step - col;
          const y = yOf(g, fit, cv.channel, cv.exported[col] + (cv.exported[col + 1] - cv.exported[col]) * f);
          c.fillRect(Math.round(x) - 0.5, y - 3.5, 1, 7);
        }
      }
    }
  }
  c.globalAlpha = 1;

  // Handles of the selected keys.
  c.lineWidth = 1;
  for (const h of handlesOf(scene, g, fit, selKeys)) {
    c.strokeStyle = C.accentHi; c.globalAlpha = 0.7;
    c.beginPath(); c.moveTo(h.kx, h.ky); c.lineTo(h.x, h.y); c.stroke();
    c.globalAlpha = 1;
    c.beginPath(); c.arc(h.x, h.y, 3.2, 0, Math.PI * 2);
    c.fillStyle = C.bg; c.fill(); c.strokeStyle = C.accentHi; c.stroke();
  }

  // Keys.
  for (const cv of scene.curves) {
    const dim = dimOthers && !selCh.has(cv.channel);
    let lastX = -10;
    for (const k of cv.keys) {
      if (k.t < g.t0 - 1e-9 || k.t > g.t1 + 1e-9) continue;
      const x = Math.round(xOf(g, k.t)) + 0.5;
      const sel = selKeys.has(k.id);
      if (!sel && x - lastX < 2) continue;
      lastX = x;
      const y = Math.round(yOf(g, fit, cv.channel, k.v)) + 0.5;
      if (y < g.top - 6 || y > g.h + 6) continue;
      c.beginPath();
      if (k.interp === 'hold') c.rect(x - 3, y - 3, 6, 6);
      else { c.moveTo(x, y - 4); c.lineTo(x + 4, y); c.lineTo(x, y + 4); c.lineTo(x - 4, y); c.closePath(); }
      c.globalAlpha = dim && !sel ? 0.55 : 1;
      if (sel) { c.fillStyle = C.accent; c.fill(); c.strokeStyle = C.accentHi; c.stroke(); } else if (cv.track.native) { c.fillStyle = C.bg; c.fill(); c.strokeStyle = C.ghost; c.stroke(); } else { c.fillStyle = cv.colour; c.fill(); c.strokeStyle = C.bg; c.stroke(); }
    }
  }
  c.globalAlpha = 1;

  if (!scene.curves.length) return;
  // Outside the animation the curves only show how they continue.
  c.fillStyle = 'rgba(11,12,14,0.55)';
  const xa = xOf(g, 0);
  const xb = xOf(g, length);
  if (xa > 0) c.fillRect(0, g.top, xa, g.h - g.top);
  if (xb < g.w) c.fillRect(xb, g.top, g.w - xb, g.h - g.top);
}
