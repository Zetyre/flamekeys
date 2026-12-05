/// <reference lib="webworker" />
/** The CPU walker along the timeline (spec 8.3): efficiency, NaN and empty pictures. */
import type { EfficiencySample } from '../../core/checks';
import { makeCtx } from '../../core/eval';
import { fillFrame, planOf, valuesAt } from '../../core/plan';
import type { Project } from '../../core/project';
import { walk } from '../../core/walker';
import { BUILTIN_TRANSFORMS } from '../../core/winter/builtins';
import { Library, TransformDef } from '../../core/winter/library';

export interface EfficiencyRequest {
  id: number;
  project: Project;
  defs: TransformDef[];
  times: number[];
}

export interface EfficiencyReply {
  id: number;
  samples: EfficiencySample[];
}

export function estimate(req: EfficiencyRequest): EfficiencyReply {
  const library = new Library(BUILTIN_TRANSFORMS);
  library.add(req.defs);
  const ctx = makeCtx(req.project);
  const plan = planOf(ctx, library);
  const threshold = req.project.settings.efficiencyThreshold;
  const seen = new Map<string, Omit<EfficiencySample, 't'>>();
  const samples: EfficiencySample[] = [];
  let frame;
  for (const t of req.times) {
    frame = fillFrame(plan, valuesAt(ctx, t), frame);
    // The same numbers give the same answer: a still flame is walked once.
    const key = `${Array.prototype.join.call(frame.P, ',')}|${Array.prototype.join.call(frame.cum, ',')}|${frame.camera.x},${frame.camera.y},${frame.camera.rotate},${frame.camera.sensor}`;
    let r = seen.get(key);
    if (!r) {
      let finite = Number.isFinite(frame.camera.sensor) && frame.camera.sensor > 0;
      for (let i = 0; i < frame.P.length && finite; i++) finite = Number.isFinite(frame.P[i]);
      if (!finite || !plan.iterators.length) r = { eff: 0, nan: !finite, zoomOut: 1 };
      else {
        const w = walk(plan, frame, { walkers: 1500, iters: 120, warm: 24, seed: 7 });
        const z = w.eff < threshold ? w.zoomOut(threshold) : 1;
        // Most of the walk leaving the plane means the picture is broken, not merely sparse.
        r = { eff: w.eff, nan: w.bad > 0.5, zoomOut: Number.isFinite(z) ? Math.max(1, Math.ceil(z * 20) / 20) : Infinity };
      }
      seen.set(key, r);
    }
    samples.push({ t, ...r });
  }
  return { id: req.id, samples };
}

if (typeof self !== 'undefined' && typeof (self as unknown as { importScripts?: unknown }).importScripts === 'function') {
  self.onmessage = (ev: MessageEvent<EfficiencyRequest>) => { (self as unknown as Worker).postMessage(estimate(ev.data)); };
}
