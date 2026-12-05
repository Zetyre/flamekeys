/** Keeps the efficiency estimate along the timeline current (spec 8.3): at keys and once per second. */
import { makeCtx } from '../core/eval';
import type { Project } from '../core/project';
import { defsUsedBy } from './library';
import { store } from './store';
import EfficiencyWorker from './workers/efficiency.worker?worker&inline';
import { EfficiencyReply, EfficiencyRequest, estimate } from './workers/efficiency.worker';

const MAX_SAMPLES = 160;

export function sampleTimes(project: Project): number[] {
  const { length, fps } = project.settings;
  const secs: number[] = [];
  for (let t = 0; t <= length + 1e-9; t++) secs.push(Math.min(length, t));
  const keys = new Set<number>();
  for (const tr of project.tracks) {
    if (tr.muted || tr.missing) continue;
    for (const k of tr.keys) if (k.t > 0 && k.t < length) keys.add(Math.round(k.t * fps) / fps);
    if (tr.native) for (const t of tr.native.knots) if (t > 0 && t < length) keys.add(Math.round(t * fps) / fps);
  }
  for (const k of project.stateKeys ?? []) if (k.t > 0 && k.t < length) keys.add(k.t);
  for (const s of secs) keys.delete(s);
  let extra = Array.from(keys).sort((a, b) => a - b);
  const room = Math.max(0, MAX_SAMPLES - secs.length);
  if (extra.length > room) { const step = extra.length / Math.max(1, room); extra = Array.from({ length: room }, (_v, i) => extra[Math.floor(i * step)]); }
  return Array.from(new Set([...secs, ...extra])).sort((a, b) => a - b);
}

let worker: Worker | null = null;
let broken = false;
let seq = 0;
let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastProject: Project | null = null;
let lastLibrary = -1;

function finish(r: EfficiencyReply): void {
  running = false;
  if (r.id === seq) store.set({ efficiency: r.samples });
  if (again) { again = false; schedule(); }
}

function run(): void {
  if (running) { again = true; return; }
  const s = store.get();
  lastProject = s.project;
  lastLibrary = s.libraryVersion;
  const ctx = makeCtx(s.project);
  const req: EfficiencyRequest = { id: ++seq, project: s.project, defs: defsUsedBy(ctx.flame), times: sampleTimes(s.project) };
  running = true;
  if (!worker && !broken) {
    try {
      worker = new EfficiencyWorker();
      worker.onmessage = (ev: MessageEvent<EfficiencyReply>) => finish(ev.data);
      worker.onerror = () => { broken = true; worker = null; running = false; };
    } catch { broken = true; }
  }
  if (worker) worker.postMessage(req);
  else setTimeout(() => finish(estimate(req)), 0);
}

function schedule(): void {
  if (!store.ready) return;
  const s = store.get();
  if (s.project === lastProject && s.libraryVersion === lastLibrary) return;
  if (timer) clearTimeout(timer);
  // Not while a drag is in progress or the film is playing: the walker waits for the hand to rest.
  timer = setTimeout(() => { timer = null; if (store.inGesture || store.get().ui.playing) schedule(); else run(); }, store.inGesture ? 500 : 350);
}

export function startEfficiency(): void {
  store.subscribe(schedule);
  schedule();
}
