/**
 * The tips: short chapters of coach marks that together teach the whole editor. One mark at a time, each anchored
 * to the real control. A chapter is offered once, the first time its panel or feature is opened; the tour runs
 * them all in order. Which chapters were seen and whether tips are on is kept in this browser, outside undo.
 */
import { useSyncExternalStore } from 'react';
import { idbGet, idbSet } from './persist';
import { AppState, store } from './store';

/** What the user did. A mark that waits for one of these moves on when it happens. */
export type TipEvent =
  | 'scrub' | 'value' | 'export' | 'keys-selected' | 'graph' | 'select' | 'modifier'
  | 'music-open' | 'morph-open' | 'state' | 'problems' | 'connect' | 'calibrate';

export interface Mark {
  /** CSS selectors of the control the mark points at; the first one on screen is used. */
  anchors: string[];
  /** The words in bold, then the rest of the sentence. */
  b: string;
  text: string;
  /** Doing this moves on to the next mark (there is always a Next button too). */
  on?: TipEvent;
  /** Drawn under menus: the mark points at a button whose menu opens over it. */
  under?: boolean;
}

export interface Chapter { id: string; title: string; marks: Mark[] }

const id = (testId: string) => `[data-testid="${testId}"]`;
const TIMELINE = id('timeline');
const INSPECTOR = '.panel-right';
const MUSIC = id('music');
const MORPH = id('morph');
const MORE = id('more');

export const CHAPTERS: Chapter[] = [
  {
    id: 'basics', title: 'Basics', marks: [
      { anchors: [TIMELINE], b: 'Drag in the ruler', text: 'to move through time. The picture follows.', on: 'scrub' },
      { anchors: ['.panel-left .num'], b: 'Drag any number.', text: 'A key appears at the playhead and the motion changes.', on: 'value' },
      { anchors: [id('ov-gizmos')], b: 'The triangles are the iterators.', text: 'Drag one in the preview to move, turn or scale it.' },
      { anchors: [id('export')], b: 'Export', text: 'writes the .chaos file. Open it in Chaotica and render the animation.', on: 'export' },
    ],
  },
  {
    id: 'keys', title: 'Keys', marks: [
      { anchors: [TIMELINE], b: 'Drag a key', text: 'to move it in time. Drag on empty space to select several with a box.' },
      { anchors: ['[aria-label="Snap to"]'], b: 'Keys snap', text: 'to frames, beats, markers or other keys. Hold Alt to move freely.' },
      { anchors: [TIMELINE], b: 'Ctrl+C, Ctrl+V', text: 'pastes keys at the playhead, or onto another parameter when its row is selected. Press ? for every shortcut.' },
    ],
  },
  {
    id: 'curves', title: 'Curves and easing', marks: [
      { anchors: [id('mode-graph')], b: 'Curves', text: 'draws the selected rows as curves. G switches back and forth.', on: 'graph' },
      { anchors: [TIMELINE], b: 'Select a key and drag a handle', text: 'to shape the curve. Alt moves one side alone.' },
      { anchors: [id('key-interp'), INSPECTOR], b: 'To next key', text: 'sets how a selected key travels on: smooth, linear, hold, Bezier or an ease.' },
      { anchors: [id('graph-exported'), id('mode-graph')], b: 'Exported', text: 'draws what Chaotica will compute over your curve. The two should match.' },
    ],
  },
  {
    id: 'motions', title: 'Motions and loops', marks: [
      { anchors: ['[aria-label="Add a modifier"]', '[aria-label="Add a modifier to all"]', '.panel-left .num'], b: 'Select a parameter', text: 'and add a modifier in the inspector: an oscillator, noise, or a link to another parameter. It plays on top of the keys.', on: 'modifier' },
      { anchors: [id('motions'), INSPECTOR], b: 'Motions', text: 'are ready-made moves for what is selected, such as spin, orbit, breathe and drift. Set the numbers, then apply.' },
      { anchors: [id('make-loop'), INSPECTOR], b: 'Make it loop,', text: 'shown when nothing is selected, ends every track on its first value and fits oscillators and noise to the length.' },
      { anchors: [id('dice-roll'), id('add-noise'), INSPECTOR], b: 'The dice', text: 'appears once a track has noise. It rolls a new random motion and keeps the earlier rolls.' },
    ],
  },
  {
    id: 'music', title: 'Music', marks: [
      { anchors: [id('load-music'), id('music-file'), MUSIC], b: 'Load a track in Music,', text: 'or drop the file on the window. Playback then follows the sound.' },
      { anchors: [id('bpm'), MUSIC], b: 'Set the tempo:', text: 'type it, tap it or estimate it from the track. With Beats on in the timeline header, keys snap to beats.' },
      { anchors: [id('import-midi'), MUSIC], b: 'Import MIDI', text: 'turns notes into markers, or into keys on the selected parameters.' },
      { anchors: [id('add-audio'), INSPECTOR], b: 'An audio follower', text: 'is a modifier that drives the selected parameter from the loudness of the lows, mids or highs.' },
    ],
  },
  {
    id: 'morph', title: 'Morph', marks: [
      { anchors: [MORPH], b: 'Morph', text: 'turns a second flame into a state of this one. Open it.', on: 'morph-open' },
      { anchors: [id('add-state'), MORPH], b: 'Add a state', text: 'from a .chaos file or an example. Flamekeys repairs what is safe and tells you, or refuses and says why.', on: 'state' },
      { anchors: [id('state-keys'), id('morph-panel'), MORPH], b: 'Between two state keys', text: 'every parameter travels from one flame to the other. Key here adds one at the playhead.' },
      { anchors: [TIMELINE], b: 'State keys have their own lane', text: 'above the rows. Drag one to retime it.' },
    ],
  },
  {
    id: 'export', title: 'Checks and export', marks: [
      { anchors: [id('problems-badge')], b: 'The checks run while you work.', text: 'Green means nothing is wrong. Click for the list.', on: 'problems' },
      { anchors: [id('tab-problems')], b: 'Red blocks the export,', text: 'amber warns, blue is a note. Many come with a fix.' },
      { anchors: [id('meter')], b: 'Curve data.', text: 'Chaotica keeps every curve in one table of 65,536 numbers. This shows how full it is.' },
      { anchors: [id('export')], b: 'Export', text: 'writes the file and a report: knots and worst frame error for every curve.', on: 'export' },
    ],
  },
  {
    id: 'chaotica', title: 'Your Chaotica', marks: [
      { anchors: [MORE], under: true, b: 'More › Connect Chaotica', text: 'reads your transforms once, so the preview can draw them.', on: 'connect' },
      { anchors: [MORE], under: true, b: 'More › Calibrate', text: "checks two details of Chaotica's curve law against a short render of yours. Optional.", on: 'calibrate' },
      { anchors: [MORE], under: true, b: 'More › Update base from Chaotica', text: 'takes a newer version of the flame and keeps your tracks.' },
    ],
  },
];

/** The chapter that is offered the first time each of these happens. */
const OFFERS: Partial<Record<TipEvent, string>> = {
  'keys-selected': 'keys', graph: 'curves', select: 'motions', 'music-open': 'music', 'morph-open': 'morph', problems: 'export',
};

export interface TipsState {
  /** Offer a chapter when its feature is first opened. */
  on: boolean;
  /** Chapters that were shown at least once. */
  seen: string[];
  /** The mark on screen. `tour`: the next chapter follows when this one ends. */
  active: { chapter: string; step: number; tour: boolean } | null;
}

let state: TipsState = { on: true, seen: [], active: null };
/** `?fresh`: nothing is read or kept, and nothing is offered unasked. */
let quiet = false;
const listeners = new Set<() => void>();

export const getTips = (): TipsState => state;
export const chapterOf = (chapter: string): Chapter | undefined => CHAPTERS.find((c) => c.id === chapter);

function set(patch: Partial<TipsState>): void {
  const keep = patch.on !== undefined || patch.seen !== undefined;
  state = { ...state, ...patch };
  if (keep && !quiet) void idbSet('settings', 'tips', { on: state.on, seen: state.seen });
  for (const l of Array.from(listeners)) l();
}

export function useTips(): TipsState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, getTips, getTips);
}

function begin(chapter: string, tour: boolean, since?: TipEvent): void {
  const c = chapterOf(chapter);
  if (!c) return;
  // A chapter opened by what the user just did starts after the marks that ask for exactly that.
  let step = 0;
  if (since) while (step < c.marks.length - 1 && c.marks[step].on === since) step++;
  set({ active: { chapter, step, tour }, seen: state.seen.includes(chapter) ? state.seen : [...state.seen, chapter] });
}

/** Start one chapter (from the Tips window), whether or not it was seen before. */
export function startChapter(chapter: string): void { begin(chapter, false); }
/** Every chapter, in order. */
export function startTour(): void { begin(CHAPTERS[0].id, true); }
export function endTips(): void { if (state.active) set({ active: null }); }

/** In a tour: leave this chapter for the next one. */
export function nextChapter(): void {
  const a = state.active;
  if (!a) return;
  const next = CHAPTERS[CHAPTERS.findIndex((c) => c.id === a.chapter) + 1];
  if (a.tour && next) begin(next.id, true); else endTips();
}

export function nextTip(): void {
  const a = state.active;
  const c = a && chapterOf(a.chapter);
  if (!a || !c) return;
  if (a.step + 1 < c.marks.length) set({ active: { ...a, step: a.step + 1 } }); else nextChapter();
}

/** True when the mark on screen is the last one there will be. */
export function isLastTip(): boolean {
  const a = state.active;
  const c = a && chapterOf(a.chapter);
  if (!a || !c) return false;
  return a.step + 1 >= c.marks.length && !(a.tour && CHAPTERS[CHAPTERS.length - 1].id !== a.chapter);
}

export function setTipsOn(on: boolean): void { set(on ? { on } : { on, active: null }); }

/** Something the user did: the mark that waited for it moves on, or the chapter about it is offered, once. */
export function tipEvent(e: TipEvent): void {
  const a = state.active;
  if (a) {
    if (chapterOf(a.chapter)?.marks[a.step]?.on === e) nextTip();
    return;
  }
  const offer = OFFERS[e];
  if (!offer || quiet || !state.on || state.seen.includes(offer)) return;
  // Never over a dialog: the chapter stays unseen and is offered the next time.
  if (store.ready && store.get().ui.dialog) return;
  begin(offer, false, e);
}

function countModifiers(s: AppState): number {
  let n = 0;
  for (const t of s.project.tracks) n += t.modifiers.length;
  return n;
}

/** What changed between two states of the app, as events. */
function eventsOf(a: AppState, b: AppState): TipEvent[] {
  const out: TipEvent[] = [];
  if (a.ui !== b.ui) {
    if (a.ui.mode !== 'graph' && b.ui.mode === 'graph') out.push('graph');
    if (!a.ui.selectedKeys.size && b.ui.selectedKeys.size) out.push('keys-selected');
    if (!a.ui.selectedChannels.length && b.ui.selectedChannels.length) out.push('select');
    if (!a.ui.morphOpen && b.ui.morphOpen) out.push('morph-open');
    if (a.ui.inspectorTab !== 'problems' && b.ui.inspectorTab === 'problems') out.push('problems');
    const was = a.ui.dialog?.type;
    const is = b.ui.dialog?.type;
    if (is !== was && (is === 'connect' || is === 'calibrate')) out.push(is);
    if (is !== was && is === 'exported') out.push('export');
  }
  if (a.project !== b.project) {
    if (b.project.states.length > a.project.states.length) out.push('state');
    if (a.project.tracks !== b.project.tracks && countModifiers(b) > countModifiers(a)) out.push('modifier');
  }
  return out;
}

/** Read what this browser remembers and start watching the app. Call once, after the store has a project. */
export async function startTips(fresh: boolean): Promise<void> {
  quiet = fresh;
  if (!fresh) {
    const kept = await idbGet<{ on?: unknown; seen?: unknown }>('settings', 'tips');
    if (kept) state = { ...state, on: kept.on !== false, seen: Array.isArray(kept.seen) ? kept.seen.filter((x): x is string => typeof x === 'string') : [] };
  }
  let last = store.get();
  store.subscribe(() => {
    const now = store.get();
    const prev = last;
    last = now;
    if (prev === now) return;
    for (const e of eventsOf(prev, now)) tipEvent(e);
  });
}
