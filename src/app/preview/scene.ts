/** What the preview draws at a time: the plan of the flame, the numbers of the frame, the tone settings. */
import type { Flame } from '../../core/chaos';
import { Ctx, makeCtx } from '../../core/eval';
import { evalPrepared, prepared, writtenCurve } from '../../core/law';
import { Frame, Plan, ValueOf, fillFrame, planOf, valuesAt } from '../../core/plan';
import { getLibrary } from '../library';
import type { AppState, CompileInfo } from '../store';
import type { Tone } from './renderer';

let cache: { flame: Flame; version: number; w: number; h: number; plan: Plan } | null = null;

export function planFor(ctx: Ctx, libraryVersion: number): Plan {
  const s = ctx.project.settings;
  const w = s.imageWidth ?? ctx.flame.imaging.width;
  const h = s.imageHeight ?? ctx.flame.imaging.height;
  if (cache && cache.flame === ctx.flame && cache.version === libraryVersion && cache.w === w && cache.h === h) return cache.plan;
  const plan = planOf(ctx, getLibrary());
  cache = { flame: ctx.flame, version: libraryVersion, w, h, plan };
  return plan;
}

/** The numbers Chaotica will compute from the exported curves, instead of the tracks. */
function exportedValues(ctx: Ctx, info: CompileInfo, t: number): ValueOf {
  const live = valuesAt(ctx, t);
  return (path, comp, fallback) => {
    const c = info.curves[path];
    // A native curve is already evaluated by the law, with its own tension tables.
    if (!c || c.mode !== 'curve' || !c.knots.length) return live(path, comp, fallback);
    return evalPrepared(prepared(writtenCurve(c)), t, comp);
  };
}

export function frameAt(state: AppState, plan: Plan, t: number, frame?: Frame): Frame {
  const ctx = makeCtx(state.project);
  const info = state.compileInfo;
  const exported = state.ui.previewExported && info && info.forProject === state.project;
  return fillFrame(plan, exported ? exportedValues(ctx, info, t) : valuesAt(ctx, t), frame);
}

export function toneOf(flame: Flame): Tone {
  const v = flame.imaging.values;
  const num = (name: string, d: number) => { const x = Number(v[name]); return Number.isFinite(x) ? x : d; };
  const bg = (v.background_colour ?? '0 0 0 1').trim().split(/\s+/).map(Number);
  return {
    brightness: num('brightness', 4), gamma: num('flam3_gamma', 4), vibrancy: Math.min(1, Math.max(0, num('flam3_vibrancy', 1))),
    background: [bg[0] || 0, bg[1] || 0, bg[2] || 0],
  };
}

// ---------------------------------------------------------------- picture space

export interface View {
  /** Size of the picture on screen, CSS pixels. */
  w: number;
  h: number;
  cx: number;
  cy: number;
  cos: number;
  sin: number;
  /** Screen pixels per flame unit. */
  k: number;
}

export function viewOf(frame: Frame, plan: Plan, w: number, h: number): View {
  const rot = (frame.camera.rotate * Math.PI) / 180;
  // Trap 10: sensor_width spans (image width + 8) pixels.
  const k = (w * (plan.width + 8)) / (plan.width * Math.max(1e-9, frame.camera.sensor));
  return { w, h, cx: frame.camera.x, cy: frame.camera.y, cos: Math.cos(rot), sin: Math.sin(rot), k };
}

/** Flame plane to screen (trap 11: y points down; the camera's y is flipped). */
export function toScreen(v: View, x: number, y: number): [number, number] {
  const qx = x - v.cx;
  const qy = y + v.cy;
  return [v.w / 2 + (qx * v.cos - qy * v.sin) * v.k, v.h / 2 + (qx * v.sin + qy * v.cos) * v.k];
}

export function toWorld(v: View, px: number, py: number): [number, number] {
  const rx = (px - v.w / 2) / v.k;
  const ry = (py - v.h / 2) / v.k;
  return [rx * v.cos + ry * v.sin + v.cx, -rx * v.sin + ry * v.cos - v.cy];
}
