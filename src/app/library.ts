/**
 * The transform library of this browser: the built-in set, plus whatever the user connected from their own
 * Chaotica installation (kept in IndexedDB, never sent anywhere).
 */
import type { Flame, Param } from '../core/chaos';
import { BUILTIN_TRANSFORMS } from '../core/winter/builtins';
import { Library, ParamMeta, TransformDef } from '../core/winter/library';
import { setLibrarySummary } from './jobs';
import { idbDelete, idbGet, idbSet } from './persist';
import { store } from './store';
import type { LibrarySummary } from './workers/protocol';

export interface StoredLibrary {
  defs: TransformDef[];
  /** When it was connected (ms since 1970). */
  at: number;
  /** The files it was read from, with the number of definitions in each. */
  files: { name: string; origin: 'stock' | 'user'; count: number }[];
  problems: string[];
}

let library = new Library(BUILTIN_TRANSFORMS);
let stored: StoredLibrary | null = null;

export function getLibrary(): Library { return library; }
export function connectedLibrary(): StoredLibrary | null { return stored; }

function summary(): LibrarySummary {
  const user: Record<string, string> = {};
  const divides: string[] = [];
  for (const d of library.all()) {
    if (d.origin === 'user') user[d.name] = d.file;
    if (library.get(d.name)?.dividesByWeight) divides.push(d.name);
  }
  return { connected: library.connected, names: library.names(), user, divides };
}

function install(next: StoredLibrary | null): void {
  stored = next;
  library = new Library(BUILTIN_TRANSFORMS);
  if (next) { library.add(next.defs); library.connected = true; }
  setLibrarySummary(summary());
  if (store.ready) store.set({ libraryVersion: store.get().libraryVersion + 1 });
}

/** At start: bring back the connected library, if there is one. */
export async function loadLibrary(): Promise<void> {
  const s = await idbGet<StoredLibrary>('library', 'connected');
  install(s && Array.isArray(s.defs) ? s : null);
}

export async function connectLibrary(next: StoredLibrary): Promise<boolean> {
  install(next);
  return idbSet('library', 'connected', next);
}

export async function disconnectLibrary(): Promise<void> {
  install(null);
  await idbDelete('library', 'connected');
}

/** The definitions a flame uses (plain data: this is what a worker gets). */
export function defsUsedBy(flame: Flame): TransformDef[] {
  const out = new Map<string, TransformDef>();
  const visit = (xf: Flame['camera']['lens']) => {
    if (!xf) return;
    for (const list of Object.values(xf.lists)) for (const v of list.items) { const d = library.def(v.name); if (d) out.set(d.name, d); }
  };
  visit(flame.camera.lens);
  for (const it of flame.iterators) visit(it.transform);
  return Array.from(out.values());
}

/** What the library knows about a variation's parameter: default, range, note. */
export function paramMeta(p: Param): ParamMeta | undefined {
  if (!p.variation || !p.paramName) return undefined;
  return library.def(p.variation)?.inputs.find((i) => i.name === p.paramName);
}

export function metaText(m: ParamMeta | undefined): string | undefined {
  if (!m) return undefined;
  const parts = [`Default ${m.def}`];
  if (m.min !== undefined || m.max !== undefined) parts.push(`range in Chaotica's editor ${m.min ?? '…'} to ${m.max ?? '…'}`);
  return `${m.notes ? `${m.notes}\n` : ''}${parts.join(', ')}`;
}
