/// <reference lib="webworker" />
/** Compiling, checking and exporting, off the main thread. */
import { exportProject, runChecks } from '../../core/checks';
import { compile } from '../../core/compile';
import { makeCtx } from '../../core/eval';
import { reportText } from '../../core/export';
import type { CurveInfo } from '../store';
import { Reply, Request, libraryInfo } from './protocol';

export function handle(req: Request): Reply {
  try {
    const library = libraryInfo(req.library);
    if (req.type === 'analyze') {
      const ctx = makeCtx(req.project);
      const compiled = compile(ctx);
      const problems = runChecks(ctx, { compiled, library, efficiency: req.efficiency });
      const curves: Record<string, CurveInfo> = {};
      for (const c of compiled.params) curves[c.path] = { mode: c.mode, comps: c.comps, knots: c.knots, values: c.values, cost: c.cost, relax: c.relax, tension: c.tension };
      return { id: req.id, type: 'analyze', problems, totalCost: compiled.totalCost, frames: compiled.frames, relaxed: compiled.relaxed, costList: compiled.costList, curves };
    }
    const res = exportProject(req.project, { library, efficiency: req.efficiency, force: req.force });
    return {
      id: req.id, type: 'export', ok: res.ok, text: res.text, report: res.built?.report,
      reportText: res.built ? reportText(res.built.report) : undefined, problems: res.problems, blockedBy: res.blockedBy,
    };
  } catch (e) {
    return { id: req.id, type: 'error', message: (e as Error).message };
  }
}

if (typeof self !== 'undefined' && typeof (self as unknown as { importScripts?: unknown }).importScripts === 'function') {
  self.onmessage = (ev: MessageEvent<Request>) => { (self as unknown as Worker).postMessage(handle(ev.data)); };
}
