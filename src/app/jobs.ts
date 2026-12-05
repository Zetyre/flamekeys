/** Talks to the compile worker; falls back to the main thread where workers are not available. */
import type { EfficiencySample } from '../core/checks';
import type { Project } from '../core/project';
import { store } from './store';
import CompileWorker from './workers/compile.worker?worker&inline';
import { handle } from './workers/compile.worker';
import type { ExportReply, LibrarySummary, Reply, Request } from './workers/protocol';

type Pending = { resolve: (r: Reply) => void };
let worker: Worker | null = null;
let workerBroken = false;
let seq = 0;
const pending = new Map<number, Pending>();

function getWorker(): Worker | null {
  if (worker || workerBroken) return worker;
  try {
    worker = new CompileWorker();
    worker.onmessage = (ev: MessageEvent<Reply>) => { const p = pending.get(ev.data.id); if (p) { pending.delete(ev.data.id); p.resolve(ev.data); } };
    worker.onerror = () => {
      workerBroken = true;
      worker = null;
      for (const [id, p] of pending) p.resolve({ id, type: 'error', message: 'The background worker stopped.' });
      pending.clear();
    };
  } catch {
    workerBroken = true;
    worker = null;
  }
  return worker;
}

// Sets are not part of the project, but make sure nothing un-clonable ever slips in.
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
function send(req: DistributiveOmit<Request, 'id'>): Promise<Reply> {
  const id = ++seq;
  const full = { ...req, id } as Request;
  const w = getWorker();
  if (!w) return new Promise((resolve) => setTimeout(() => resolve(handle(full)), 0));
  return new Promise((resolve) => { pending.set(id, { resolve }); w.postMessage(full); });
}

let librarySummary: LibrarySummary | null = null;
export function setLibrarySummary(s: LibrarySummary | null): void { librarySummary = s; schedule(true); }
export function getLibrarySummary(): LibrarySummary | null { return librarySummary; }

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let again = false;
let lastProject: Project | null = null;
let lastEff: EfficiencySample[] | null = null;

async function analyze(): Promise<void> {
  if (running) { again = true; return; }
  running = true;
  const { project, efficiency } = store.get();
  lastProject = project;
  lastEff = efficiency;
  const r = await send({ type: 'analyze', project, library: librarySummary, efficiency });
  running = false;
  if (r.type === 'analyze') {
    store.set({ problems: r.problems, compileInfo: { totalCost: r.totalCost, frames: r.frames, relaxed: r.relaxed, costList: r.costList, curves: r.curves, forProject: project } });
  }
  if (again) { again = false; schedule(); }
}

function schedule(force = false): void {
  if (!store.ready) return;
  const s = store.get();
  if (!force && s.project === lastProject && s.efficiency === lastEff) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void analyze(); }, store.inGesture ? 220 : 90);
}

/** Start watching the project: every change is compiled and checked in the background. */
export function startJobs(): void {
  store.subscribe(() => schedule());
  schedule(true);
}

export async function runExport(force: boolean): Promise<ExportReply> {
  const { project, efficiency } = store.get();
  const r = await send({ type: 'export', project, library: librarySummary, efficiency, force });
  if (r.type === 'export') return r;
  throw new Error(r.type === 'error' ? r.message : 'Export failed.');
}
