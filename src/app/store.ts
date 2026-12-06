/** The app's state: the project with its undo history, and the interface state around it. */
import { useSyncExternalStore } from 'react';
import type { EfficiencySample, Problem } from '../core/checks';
import type { Project } from '../core/project';
import type { StateReport } from '../core/states';
import type { ClipKey } from '../core/edit';

export interface CurveInfo {
  mode: 'native' | 'curve' | 'static';
  comps: number;
  knots: number[];
  values: number[];
  cost: number;
  relax: number;
  tension?: 0 | 1;
}

export interface CompileInfo {
  totalCost: number;
  frames: number;
  relaxed: { path: string; factor: number }[];
  costList: { path: string; cost: number; knots: number }[];
  curves: Record<string, CurveInfo>;
  /** The project these numbers describe. */
  forProject: Project;
}

export type Dialog =
  | null
  | { type: 'help' }
  | { type: 'settings' }
  | { type: 'pickIfs'; source: string; names: string[]; fileName: string; purpose: 'open' | 'base' | 'state' }
  | { type: 'exportBlocked'; problems: Problem[] }
  | { type: 'exported'; fileName: string; report: string }
  | { type: 'connect' }
  | { type: 'calibrate' }
  | { type: 'reassign'; trackId: string }
  | { type: 'message'; title: string; body: string }
  | { type: 'morph' }
  | { type: 'midi'; fileName: string; data: ArrayBuffer };

export interface UiState {
  playhead: number;
  playing: boolean;
  speed: number;
  autoKey: boolean;
  /** Channels selected in the tree or the timeline, in the order they were picked. */
  selectedChannels: string[];
  selectedKeys: Set<string>;
  mode: 'dope' | 'graph';
  /** Visible time range of the timeline, seconds. */
  view: { t0: number; t1: number };
  snap: { frames: boolean; beats: boolean; markers: boolean; keys: boolean };
  collapsed: Set<string>;
  search: string;
  animatedOnly: boolean;
  sizes: { left: number; right: number; bottom: number };
  quality: 'draft' | 'normal' | 'fine';
  overlays: { gizmos: boolean; camera: boolean; paths: boolean; guides: boolean };
  /** Preview the exported curves instead of the tracks. */
  previewExported: boolean;
  /** Graph: draw what Chaotica will do over the tracks. */
  showExported: boolean;
  /** Graph: the value range on screen (fitted while `auto`), and one range per curve when normalised. */
  graph: { auto: boolean; lo: number; hi: number; normalise: boolean; normView: boolean };
  /** Dice: the noise seeds after each roll, and which of them is in use. */
  dice: { history: Record<string, number>[]; at: number };
  /** Play a short piece of the music at every new playhead position while scrubbing. */
  scrubSound: boolean;
  /** Timeline lanes. */
  lanes: { efficiency: boolean; waveform: boolean; bands: boolean };
  dialog: Dialog;
  toast: { text: string; at: number } | null;
  /** First-run coach marks still to show. */
  coach: number;
  clipboard: ClipKey[];
  /** The rows that were selected when the clipboard was filled (pasting elsewhere needs a new selection). */
  clipboardRows: string[];
  inspectorTab: 'inspect' | 'problems';
  /** The Morph panel: open or not, and what adding the last state reported. */
  morphOpen: boolean;
  stateReport: { name: string; report: StateReport } | null;
}

export interface AppState {
  project: Project;
  past: { project: Project; label: string }[];
  future: { project: Project; label: string }[];
  /** The project as last saved or opened (for the "unsaved" dot). */
  saved: Project | null;
  ui: UiState;
  problems: Problem[];
  compileInfo: CompileInfo | null;
  efficiency: EfficiencySample[] | null;
  /** Bumps when the transform library changes. */
  libraryVersion: number;
  /** Bumps when the music is linked or unlinked. */
  audioVersion: number;
}

export const DEFAULT_UI: UiState = {
  playhead: 0, playing: false, speed: 1, autoKey: true, selectedChannels: [], selectedKeys: new Set(), mode: 'dope',
  view: { t0: -0.25, t1: 10.25 }, snap: { frames: true, beats: false, markers: true, keys: false }, collapsed: new Set(),
  search: '', animatedOnly: false, sizes: { left: 288, right: 300, bottom: 300 }, quality: 'normal',
  overlays: { gizmos: true, camera: false, paths: true, guides: false }, previewExported: false, showExported: true, graph: { auto: true, lo: 0, hi: 1, normalise: true, normView: false }, dice: { history: [], at: 0 }, scrubSound: true,
  lanes: { efficiency: true, waveform: true, bands: false },
  dialog: null, toast: null, coach: 0, clipboard: [], clipboardRows: [], inspectorTab: 'inspect', morphOpen: false, stateReport: null,
};

type Listener = () => void;

class Store {
  private state!: AppState;
  private listeners = new Set<Listener>();
  private gestureBase: { project: Project; label: string } | null = null;

  init(project: Project, ui: Partial<UiState> = {}): void {
    this.state = {
      project, past: [], future: [], saved: project, ui: { ...DEFAULT_UI, ...ui, view: ui.view ?? { t0: -0.02 * project.settings.length, t1: project.settings.length * 1.02 } },
      problems: [], compileInfo: null, efficiency: null, libraryVersion: this.state?.libraryVersion ?? 0, audioVersion: this.state?.audioVersion ?? 0,
    };
    this.emit();
  }

  get ready(): boolean { return !!this.state; }
  get = (): AppState => this.state;
  subscribe = (l: Listener): (() => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  private emit(): void { for (const l of Array.from(this.listeners)) l(); }

  set(patch: Partial<AppState>): void { this.state = { ...this.state, ...patch }; this.emit(); }
  ui(patch: Partial<UiState>): void { this.state = { ...this.state, ui: { ...this.state.ui, ...patch } }; this.emit(); }

  /** One undoable change. */
  commit(label: string, project: Project): void {
    const s = this.state;
    if (project === s.project) return;
    if (this.gestureBase) { this.state = { ...s, project }; this.emit(); return; }
    this.state = { ...s, project, past: [...s.past, { project: s.project, label }], future: [] };
    this.emit();
  }
  apply(label: string, f: (p: Project) => Project): void { this.commit(label, f(this.state.project)); }

  /** A drag: many live changes, one undo step. */
  beginGesture(label: string): void {
    if (!this.gestureBase) this.gestureBase = { project: this.state.project, label };
  }
  /** The project as it was when the gesture began (drags compute from here, so they never accumulate error). */
  gestureStart(): Project { return this.gestureBase ? this.gestureBase.project : this.state.project; }
  endGesture(): void {
    const g = this.gestureBase;
    this.gestureBase = null;
    if (!g) return;
    const s = this.state;
    if (s.project !== g.project) { this.state = { ...s, past: [...s.past, g], future: [] }; this.emit(); }
  }
  cancelGesture(): void {
    const g = this.gestureBase;
    this.gestureBase = null;
    if (g) { this.state = { ...this.state, project: g.project }; this.emit(); }
  }
  get inGesture(): boolean { return !!this.gestureBase; }

  undo(): string | null {
    const s = this.state;
    const last = s.past[s.past.length - 1];
    if (!last) return null;
    this.gestureBase = null;
    this.state = { ...s, project: last.project, past: s.past.slice(0, -1), future: [...s.future, { project: s.project, label: last.label }] };
    this.emit();
    return last.label;
  }
  redo(): string | null {
    const s = this.state;
    const next = s.future[s.future.length - 1];
    if (!next) return null;
    this.state = { ...s, project: next.project, future: s.future.slice(0, -1), past: [...s.past, { project: s.project, label: next.label }] };
    this.emit();
    return next.label;
  }

  toast(text: string): void { this.ui({ toast: { text, at: Date.now() } }); }
}

export const store = new Store();

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/** Subscribe a component to a slice of the state (compared shallowly). */
export function useStore<T>(selector: (s: AppState) => T): T {
  let last: T | undefined;
  let has = false;
  const snap = () => {
    const next = selector(store.get());
    if (has && shallowEqual(last, next)) return last as T;
    last = next;
    has = true;
    return next;
  };
  return useSyncExternalStore(store.subscribe, snap, snap);
}
