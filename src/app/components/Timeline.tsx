/**
 * Bottom panel: ruler, marker lane and one row per animated parameter. Everything right of the labels is one
 * Canvas 2D surface that only draws what is in view, so thousands of keys stay smooth.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as edit from '../../core/edit';
import { makeCtx } from '../../core/eval';
import type { Project, StateKey } from '../../core/project';
import { stateName, updateStateKey } from '../../core/states';
import type { Key, Track } from '../../core/tracks';
import { fps, frameAll, keyWindow, lengthOf, panView, selectChannels, setMuted, setPlayhead, snapFrame, snapTime, toggleCollapsed, zoomView } from '../actions';
import { Row, colourOf, flatten, trackMap } from '../rows';
import { store, useStore } from '../store';
import { IconButton } from './controls';
import { stateColour } from './stateColour';
import { Icon } from './icons';
import { LANE_HEIGHT, drawAudioLane, laneOn } from './audioLane';
import { GraphFit, HandleHit, buildScene, curveAt, drawGraph, fitScene, graphChannels, handleAt, handlesOf, keyAt, keysInBox, panValues, valuePerPx, vOf, zoomValues } from './graph';

const RULER = 26;
const MARK = 14;
const SELBAR = 10;
const SEL_END = RULER + MARK + SELBAR;
/** Where the rows begin: below the header and, when music is shown, its lane. */
let HEAD = SEL_END;
/** The state lane (morph) sits under the header when the project has state keys; the music lane under that. */
const STATE_LANE = 18;
let AUDIO_Y = SEL_END;
function syncHead(): void {
  const { project, ui } = store.get();
  AUDIO_Y = SEL_END + (project.stateKeys.length ? STATE_LANE : 0);
  HEAD = AUDIO_Y + (laneOn(project, ui) ? LANE_HEIGHT : 0);
}
const ROW = 22;
const LOOP_STRIP = 7;
const TL_PREFIX = 'tl:';

const C = {
  bg: '#101214', bgOut: '#0b0c0e', bgGroup: '#14171a', line: '#20242a', lineStrong: '#30363e', grid: '#191c20', gridMajor: '#22262c',
  fg0: '#e4e6e9', fg1: '#a9afb8', fg2: '#727985', fg3: '#4a5059', accent: '#ff9a3d', accentHi: '#ffc68a', accentLo: '#7d4a1c',
  wash: 'rgba(255,154,61,0.10)', info: '#6fb0d6', beat: 'rgba(111,176,214,0.16)', bar: 'rgba(111,176,214,0.34)',
};
const MONO = '10px "Cascadia Mono", "JetBrains Mono", ui-monospace, Consolas, monospace';

interface Geo { w: number; h: number; t0: number; t1: number }
const xOf = (g: Geo, t: number) => ((t - g.t0) / (g.t1 - g.t0)) * g.w;
const tOf = (g: Geo, x: number) => g.t0 + (x / g.w) * (g.t1 - g.t0);

/** Ruler steps: frames below a second, then round numbers of seconds. */
export function tickSteps(pxPerSec: number, f: number): { major: number; minor: number } {
  const c: number[] = [];
  for (const n of [1, 2, 5, 10, 15, 30]) if (n < f && Number.isInteger(f / n)) c.push(n / f);
  if (!c.length) c.push(1 / f);
  c.push(1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600);
  const major = c.find((s) => s * pxPerSec >= 84) ?? c[c.length - 1];
  let minor = 0;
  for (const s of c) {
    if (s >= major) break;
    const ratio = major / s;
    if (s * pxPerSec >= 7 && Math.abs(ratio - Math.round(ratio)) < 1e-6) { minor = s; break; }
  }
  return { major, minor };
}

function timeLabel(t: number, f: number, major: number): string {
  if (major >= 60) return `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
  if (major >= 1) return `${Math.round(t)}s`;
  const s = Math.floor(t + 1e-6);
  const fr = Math.round((t - s) * f);
  return fr === 0 ? `${s}s` : `${s}s ${fr}f`;
}

/** Index of the first key at or after t. */
function lowerBound(keys: Key[], t: number): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (keys[m].t < t) lo = m + 1; else hi = m; }
  return lo;
}

function diamond(c: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  c.beginPath();
  c.moveTo(x, y - r); c.lineTo(x + r, y); c.lineTo(x, y + r); c.lineTo(x - r, y); c.closePath();
}

interface RowData { rows: Row[]; tracks: Map<string, Track> }

type Drag =
  | { kind: 'scrub' }
  | { kind: 'loop'; t0: number; moved: boolean }
  | { kind: 'marker'; id: string }
  | { kind: 'state'; id: string; x0: number; moved: boolean }
  | { kind: 'move'; grabT: number; x0: number; moved: boolean; ids: Set<string>; minT: number; clicked: string[] | null }
  | { kind: 'scale'; pivot: number; edge: number; ids: Set<string> }
  | { kind: 'box'; x0: number; y0: number; x1: number; y1: number; base: Set<string>; moved: boolean; row: Row | null; ctrl: boolean }
  | { kind: 'gkey'; x0: number; y0: number; grabT: number; moved: boolean; ids: Set<string>; minT: number; clicked: string[] | null }
  | { kind: 'ghandle'; hit: HandleHit }
  | { kind: 'gbox'; x0: number; y0: number; x1: number; y1: number; base: Set<string>; moved: boolean }
  | { kind: 'pan'; x: number; y: number };

function stateKeyAt(p: Project, g: Geo, x: number): StateKey | null {
  let best: StateKey | null = null;
  for (const k of p.stateKeys) { const d = Math.abs(xOf(g, k.t) - x); if (d <= 7 && (!best || d < Math.abs(xOf(g, best.t) - x))) best = k; }
  return best;
}

/** The state track: a bar that blends from one state's colour to the next between two keys, a diamond and a name at each key. */
function drawStateLane(c: CanvasRenderingContext2D, g: Geo, p: Project): void {
  const y0 = SEL_END;
  const mid = y0 + STATE_LANE / 2 - 0.5;
  const keys = p.stateKeys;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const x = xOf(g, k.t);
    const col = stateColour(p, k.state);
    const next = keys[i + 1];
    const x1 = next ? xOf(g, next.t) : g.w;
    if (i === 0 && x > 0) { c.fillStyle = col; c.globalAlpha = 0.35; c.fillRect(0, mid - 1.5, x, 3); }
    if (x1 > 0 && x < g.w) {
      if (next && k.interp !== 'hold') { const gr = c.createLinearGradient(x, 0, x1, 0); gr.addColorStop(0, col); gr.addColorStop(1, stateColour(p, next.state)); c.fillStyle = gr; c.globalAlpha = 0.8; }
      else { c.fillStyle = col; c.globalAlpha = 0.35; }
      c.fillRect(x, mid - 1.5, x1 - x, 3);
    }
    c.globalAlpha = 1;
  }
  c.font = '10px system-ui, sans-serif';
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const x = Math.round(xOf(g, k.t));
    if (x < -120 || x > g.w + 8) continue;
    c.fillStyle = C.bg;
    c.beginPath(); c.moveTo(x, mid - 6); c.lineTo(x + 6, mid); c.lineTo(x, mid + 6); c.lineTo(x - 6, mid); c.closePath(); c.fill();
    c.fillStyle = stateColour(p, k.state);
    c.beginPath(); c.moveTo(x, mid - 4.5); c.lineTo(x + 4.5, mid); c.lineTo(x, mid + 4.5); c.lineTo(x - 4.5, mid); c.closePath(); c.fill();
    const name = stateName(p, k.state, p.name || 'First flame');
    const room = (keys[i + 1] ? xOf(g, keys[i + 1].t) : g.w) - x - 18;
    // The name goes right of the key; the last key at the end of the view carries it on its left.
    const left = room <= 24 && !keys[i + 1];
    const space = left ? x - (i ? xOf(g, keys[i - 1].t) : 0) - 100 : room;
    if (space > 24) {
      let text = name;
      while (text.length > 1 && c.measureText(text).width > space) text = text.slice(0, -2) + '…';
      const w = c.measureText(text).width;
      const tx = left ? x - 10 - w : x + 10;
      c.fillStyle = C.bg; c.globalAlpha = 0.75; c.fillRect(tx - 2, mid - 6, w + 4, 12); c.globalAlpha = 1;
      c.fillStyle = C.fg1; c.fillText(text, tx, mid + 3.5);
    }
  }
}

function selectionRange(tracks: Iterable<Track>, sel: Set<string>): { lo: number; hi: number; n: number } | null {
  if (!sel.size) return null;
  let lo = Infinity;
  let hi = -Infinity;
  let n = 0;
  for (const t of tracks) for (const k of edit.shownKeys(t)) if (sel.has(k.id)) { n++; if (k.t < lo) lo = k.t; if (k.t > hi) hi = k.t; }
  return n ? { lo, hi, n } : null;
}

export function Timeline() {
  const { project, collapsed, selected, snap, mode, graph, showExported, lane } = useStore((s) => ({ project: s.project, collapsed: s.ui.collapsed, selected: s.ui.selectedChannels, snap: s.ui.snap, mode: s.ui.mode, graph: s.ui.graph, showExported: s.ui.showExported, lane: laneOn(s.project, s.ui), audioVersion: s.audioVersion }));
  syncHead();
  const flame = makeCtx(project).flame;
  const data: RowData = useMemo(() => {
    const tracks = trackMap(project);
    return { rows: flatten(flame, collapsed, (ch) => tracks.has(ch), TL_PREFIX), tracks };
  }, [project, flame, collapsed]);
  const dataRef = useRef(data);
  dataRef.current = data;

  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const scroll = useRef(0);
  const [bodyH, setBodyH] = useState(200);
  const size = useRef({ w: 600, h: 250 });
  const drag = useRef<Drag | null>(null);
  const raf = useRef(0);
  const lastRowClick = useRef<string | null>(null);
  /** Graph mode: the value range in use, held still while a key or handle is dragged so the curve does not rescale under the pointer. */
  const fitRef = useRef<GraphFit | null>(null);
  const freeze = useRef(false);

  const geo = (): Geo => { const v = store.get().ui.view; return { w: size.current.w, h: size.current.h, t0: v.t0, t1: v.t1 }; };
  const maxScroll = () => Math.max(0, dataRef.current.rows.length * ROW - (size.current.h - HEAD));
  const setScroll = (y: number) => { const v = Math.min(maxScroll(), Math.max(0, y)); if (v !== scroll.current) { scroll.current = v; setScrollTop(v); schedule(); } };

  const rowAt = (y: number): { row: Row; index: number } | null => {
    if (y < HEAD) return null;
    const i = Math.floor((y - HEAD + scroll.current) / ROW);
    const row = dataRef.current.rows[i];
    return row ? { row, index: i } : null;
  };

  /** Keys under a point: one key on a parameter row; on a group row, every key below it at that time. */
  const keysAt = (x: number, y: number): { ids: string[]; t: number; row: Row } | null => {
    const hit = rowAt(y);
    if (!hit) return null;
    const g = geo();
    const t = tOf(g, x);
    const tol = (6 / g.w) * (g.t1 - g.t0);
    let best: { d: number; t: number } | null = null;
    const near: { id: string; t: number }[] = [];
    for (const ch of hit.row.channels) {
      const tr = dataRef.current.tracks.get(ch);
      if (!tr) continue;
      const keys = edit.shownKeys(tr);
      const i = lowerBound(keys, t);
      for (const j of [i - 1, i]) {
        const k = keys[j];
        if (!k) continue;
        const d = Math.abs(k.t - t);
        if (d <= tol) { near.push({ id: k.id, t: k.t }); if (!best || d < best.d) best = { d, t: k.t }; }
      }
    }
    if (!best) return null;
    const bt = best.t;
    return { ids: near.filter((k) => Math.abs(k.t - bt) < 1e-6).map((k) => k.id), t: bt, row: hit.row };
  };

  const graphNow = () => {
    const { project: p, ui, compileInfo } = store.get();
    const gg = { ...geo(), top: HEAD };
    const scene = buildScene(makeCtx(p), graphChannels(ui, trackMap(p)), gg, compileInfo, ui.showExported);
    if (!freeze.current || !fitRef.current) fitRef.current = fitScene(scene, ui.graph);
    return { gg, scene, fit: fitRef.current };
  };

  // For the end-to-end tests: where things are on screen (client pixels).
  probe = {
    key(channel, t) {
      const i = dataRef.current.rows.findIndex((r) => r.kind === 'channel' && r.id === channel);
      const r = wrap.current?.getBoundingClientRect();
      if (i < 0 || !r) return null;
      return { x: r.left + xOf(geo(), t), y: r.top + HEAD + i * ROW - scroll.current + ROW / 2 };
    },
    handles() {
      const r = wrap.current?.getBoundingClientRect();
      if (!r) return [];
      const now = graphNow();
      return handlesOf(now.scene, now.gg, now.fit, store.get().ui.selectedKeys).map((h) => ({ keyId: h.hit.keyId, side: h.hit.side, x: r.left + h.x, y: r.top + h.y, kx: r.left + h.kx, ky: r.top + h.ky }));
    },
  };

  const draw = () => {
    raf.current = 0;
    syncHead();
    const cv = canvas.current;
    if (!cv) return;
    const { project: p, ui } = store.get();
    const { rows, tracks } = dataRef.current;
    const g = geo();
    const dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(g.w * dpr) || cv.height !== Math.round(g.h * dpr)) { cv.width = Math.round(g.w * dpr); cv.height = Math.round(g.h * dpr); }
    const c = cv.getContext('2d')!;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    const f = p.settings.fps;
    const len = p.settings.length;
    const pxPerSec = g.w / (g.t1 - g.t0);
    const xa = xOf(g, 0);
    const xb = xOf(g, len);

    c.fillStyle = C.bgOut;
    c.fillRect(0, 0, g.w, g.h);
    c.fillStyle = C.bg;
    c.fillRect(Math.max(0, xa), 0, Math.min(g.w, xb) - Math.max(0, xa), g.h);

    // Grid.
    const { major, minor } = tickSteps(pxPerSec, f);
    const line = (x: number, y0: number, y1: number, col: string) => { c.fillStyle = col; c.fillRect(Math.round(x), y0, 1, y1 - y0); };
    if (minor) for (let t = Math.ceil(g.t0 / minor) * minor; t <= g.t1; t += minor) if (t >= -1e-9 && t <= len + 1e-9) line(xOf(g, t), RULER - 4, g.h, C.grid);
    const showBeats = p.tempo.bpm > 0 && (ui.snap.beats || !!p.audio);
    if (showBeats) {
      const beat = 60 / p.tempo.bpm;
      const pxBeat = beat * pxPerSec;
      const every = pxBeat >= 9 ? 1 : p.tempo.beatsPerBar;
      if (pxBeat * every >= 5) {
        const first = Math.ceil((Math.max(0, g.t0) - p.tempo.offset) / beat);
        for (let k = first; ; k++) {
          const t = p.tempo.offset + k * beat;
          if (t > Math.min(len, g.t1) + 1e-9) break;
          const isBar = ((k % p.tempo.beatsPerBar) + p.tempo.beatsPerBar) % p.tempo.beatsPerBar === 0;
          if (!isBar && every !== 1) continue;
          line(xOf(g, t), RULER, g.h, isBar ? C.bar : C.beat);
          if (isBar && pxBeat * p.tempo.beatsPerBar >= 26) {
            c.font = '9px system-ui, sans-serif'; c.fillStyle = C.info; c.globalAlpha = 0.8;
            c.fillText(String(Math.floor(k / p.tempo.beatsPerBar) + 1), xOf(g, t) + 3, RULER - 3);
            c.globalAlpha = 1;
          }
        }
      }
    }
    c.font = MONO;
    c.textBaseline = 'alphabetic';
    for (let t = Math.ceil(g.t0 / major - 1e-9) * major; t <= g.t1; t += major) {
      if (t < -1e-9 || t > len + 1e-9) continue;
      const x = xOf(g, t);
      line(x, LOOP_STRIP + 2, g.h, C.gridMajor);
      c.fillStyle = C.fg2;
      c.fillText(timeLabel(Math.abs(t) < 1e-9 ? 0 : t, f, major), x + 4, showBeats ? 16 : 18);
    }

    // Rows.
    const selKeys = ui.selectedKeys;
    const selCh = new Set(ui.selectedChannels);
    c.save();
    c.beginPath();
    c.rect(0, HEAD, g.w, g.h - HEAD);
    c.clip();
    const first = Math.max(0, Math.floor(scroll.current / ROW));
    const last = Math.min(rows.length, Math.ceil((scroll.current + g.h - HEAD) / ROW));
    const padT = (8 / g.w) * (g.t1 - g.t0);
    if (ui.mode === 'graph') {
      const now = graphNow();
      drawGraph(c, now.gg, now.scene, now.fit, ui, len);
    } else for (let i = first; i < last; i++) {
      const row = rows[i];
      const y = HEAD + i * ROW - scroll.current;
      const mid = y + ROW / 2;
      if (row.kind === 'group') {
        c.fillStyle = C.bgGroup;
        c.fillRect(0, y, g.w, ROW);
        let lastX = -10;
        const xs: number[] = [];
        for (const ch of row.channels) {
          const tr = tracks.get(ch);
          if (!tr) continue;
          const keys = edit.shownKeys(tr);
          for (let j = lowerBound(keys, g.t0 - padT); j < keys.length && keys[j].t <= g.t1 + padT; j++) xs.push(Math.round(xOf(g, keys[j].t)));
        }
        xs.sort((a, b) => a - b);
        c.fillStyle = C.fg2;
        for (const x of xs) { if (x === lastX) continue; lastX = x; diamond(c, x + 0.5, mid, 3.2); c.fill(); }
      } else {
        const tr = tracks.get(row.id);
        if (selCh.has(row.id)) { c.fillStyle = C.wash; c.fillRect(0, y, g.w, ROW); }
        if (tr) {
          const keys = edit.shownKeys(tr);
          c.globalAlpha = tr.muted ? 0.35 : 1;
          if (tr.modifiers.some((m) => m.on)) {
            c.strokeStyle = colourOf(row.id); c.globalAlpha *= 0.55; c.setLineDash([2, 3]); c.beginPath();
            c.moveTo(Math.max(0, xa), mid + 0.5); c.lineTo(Math.min(g.w, xb), mid + 0.5); c.stroke(); c.setLineDash([]);
            c.globalAlpha = tr.muted ? 0.35 : 1;
          }
          if (keys.length > 1) { c.fillStyle = C.lineStrong; const x0 = Math.max(-2, xOf(g, keys[0].t)); const x1 = Math.min(g.w + 2, xOf(g, keys[keys.length - 1].t)); if (x1 > x0) c.fillRect(x0, Math.round(mid) - 0.5, x1 - x0, 1); }
          const native = !!tr.native;
          let lastX = -10;
          for (let j = lowerBound(keys, g.t0 - padT); j < keys.length && keys[j].t <= g.t1 + padT; j++) {
            const k = keys[j];
            const x = Math.round(xOf(g, k.t)) + 0.5;
            const sel = selKeys.has(k.id);
            if (!sel && x - lastX < 1.5) continue;
            lastX = x;
            if (k.interp === 'hold') { c.beginPath(); c.rect(x - 3.5, mid - 3.5, 7, 7); } else diamond(c, x, mid, 4.5);
            if (sel) { c.fillStyle = C.accent; c.fill(); c.strokeStyle = C.accentHi; c.lineWidth = 1; c.stroke(); }
            else if (native) { c.fillStyle = C.bg; c.fill(); c.strokeStyle = C.info; c.lineWidth = 1.2; c.stroke(); }
            else { c.fillStyle = k.interp === 'linear' ? C.fg2 : C.fg1; c.fill(); }
          }
          c.globalAlpha = 1;
        }
      }
      c.fillStyle = C.line;
      c.fillRect(0, y + ROW - 1, g.w, 1);
    }
    // Loop region tint over the rows.
    if (p.loop.on && p.loop.end > p.loop.start) {
      c.fillStyle = 'rgba(0,0,0,0.32)';
      const l0 = xOf(g, p.loop.start);
      const l1 = xOf(g, p.loop.end);
      if (l0 > 0) c.fillRect(0, HEAD, l0, g.h);
      if (l1 < g.w) c.fillRect(l1, HEAD, g.w - l1, g.h);
    }
    c.restore();

    // Header: loop strip, markers, selection bar.
    c.fillStyle = C.line;
    c.fillRect(0, RULER - 1, g.w, 1);
    c.fillRect(0, HEAD - 1, g.w, 1);
    if (AUDIO_Y > SEL_END) {
      drawStateLane(c, g, p);
      c.fillStyle = C.line;
      c.fillRect(0, SEL_END - 1, g.w, 1);
    }
    if (HEAD > AUDIO_Y) {
      drawAudioLane(c, g, AUDIO_Y, HEAD - AUDIO_Y - 1, p, ui);
      c.fillStyle = C.line;
      c.fillRect(0, AUDIO_Y - 1, g.w, 1);
    }
    // Efficiency lane (spec 8.3): green, amber under 10%, red under the threshold or where the picture is empty.
    const eff = store.get().efficiency;
    if (eff && eff.length && store.get().ui.lanes.efficiency) {
      const thr = p.settings.efficiencyThreshold;
      const level = (e: { eff: number; nan: boolean }) => (e.nan || e.eff <= 0 || e.eff < thr ? 2 : e.eff < 10 ? 1 : 0);
      const colours = ['#3f8f5f', '#e6ae4a', '#f0625f'];
      for (let i = 0; i < eff.length; i++) {
        // Each sample colours the time around it, up to halfway to its neighbours.
        const t0 = i ? (eff[i - 1].t + eff[i].t) / 2 : eff[i].t;
        const t1 = i < eff.length - 1 ? (eff[i].t + eff[i + 1].t) / 2 : eff[i].t;
        const x0 = Math.max(0, xOf(g, t0));
        const x1 = Math.min(g.w, xOf(g, t1));
        if (x1 <= x0) continue;
        const lv = level(eff[i]);
        c.fillStyle = colours[lv];
        c.globalAlpha = lv ? 1 : 0.7;
        c.fillRect(x0, RULER - 4, x1 - x0, 3);
      }
      c.globalAlpha = 1;
    }
    if (p.loop.end > p.loop.start) {
      const l0 = xOf(g, p.loop.start);
      const l1 = xOf(g, p.loop.end);
      c.fillStyle = p.loop.on ? C.accent : C.fg3;
      c.globalAlpha = p.loop.on ? 0.85 : 0.6;
      c.fillRect(l0, 0, l1 - l0, 3);
      c.fillRect(l0, 0, 1.5, LOOP_STRIP); c.fillRect(l1 - 1.5, 0, 1.5, LOOP_STRIP);
      c.globalAlpha = 1;
    }
    c.font = '10px system-ui, sans-serif';
    for (const m of p.markers) {
      const x = Math.round(xOf(g, m.t));
      if (x < -80 || x > g.w + 4) continue;
      c.fillStyle = m.color;
      c.globalAlpha = 0.5; c.fillRect(x, RULER, 1, g.h - RULER); c.globalAlpha = 1;
      c.beginPath(); c.moveTo(x, RULER + 1); c.lineTo(x + 7, RULER + 1); c.lineTo(x + 7, RULER + 8); c.lineTo(x, RULER + 12); c.closePath(); c.fill();
      c.fillText(m.name, x + 10, RULER + 10);
    }
    const range = selectionRange(tracks.values(), selKeys);
    if (range && range.hi > range.lo) {
      const s0 = xOf(g, range.lo);
      const s1 = xOf(g, range.hi);
      const y = RULER + MARK + 2;
      c.fillStyle = C.accentLo; c.fillRect(s0, y + 2, s1 - s0, 3);
      c.fillStyle = C.accent; c.fillRect(s0 - 2, y, 4, 7); c.fillRect(s1 - 2, y, 4, 7);
    }

    // Box select.
    const d = drag.current;
    if (d && (d.kind === 'box' || d.kind === 'gbox') && d.moved) {
      const x = Math.min(d.x0, d.x1);
      const y = Math.max(HEAD, Math.min(d.y0, d.y1));
      const w = Math.abs(d.x1 - d.x0);
      const h = Math.max(d.y0, d.y1) - y;
      c.fillStyle = 'rgba(255,154,61,0.08)'; c.fillRect(x, y, w, h);
      c.strokeStyle = C.accent; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, w, h);
    }

    // Playhead.
    const px = Math.round(xOf(g, ui.playhead));
    c.fillStyle = C.accent;
    c.fillRect(px, 0, 1, g.h);
    c.beginPath(); c.moveTo(px - 5, LOOP_STRIP); c.lineTo(px + 6, LOOP_STRIP); c.lineTo(px + 6, LOOP_STRIP + 6); c.lineTo(px + 0.5, LOOP_STRIP + 12); c.lineTo(px - 5, LOOP_STRIP + 6); c.closePath(); c.fill();
  };
  const schedule = () => { if (!raf.current) raf.current = requestAnimationFrame(draw); };

  useEffect(() => {
    const unsub = store.subscribe(() => {
      const { ui } = store.get();
      if (ui.playing && (ui.playhead > ui.view.t1 || ui.playhead < ui.view.t0)) {
        const span = ui.view.t1 - ui.view.t0;
        if (span < lengthOf()) { const t0 = ui.playhead < ui.view.t0 ? ui.playhead - span * 0.02 : ui.playhead - span * 0.02; store.ui({ view: { t0, t1: t0 + span } }); return; }
      }
      schedule();
    });
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      size.current = { w: Math.max(50, el.clientWidth), h: Math.max(HEAD + ROW, el.clientHeight) };
      setBodyH(size.current.h - HEAD);
      setScroll(scroll.current);
      schedule();
    });
    ro.observe(el);
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const g = geo();
      const r = el.getBoundingClientRect();
      const secPerPx = (g.t1 - g.t0) / g.w;
      if (e.ctrlKey || e.metaKey || e.altKey) zoomView(Math.exp(e.deltaY * 0.0016), tOf(g, e.clientX - r.left));
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) panView((e.deltaX || e.deltaY) * secPerPx);
      else if (store.get().ui.mode === 'graph') {
        const now = graphNow();
        store.ui({ graph: { ...store.get().ui.graph, auto: false, normView: !!now.fit.ranges, ...zoomValues(now.gg, now.fit, e.clientY - r.top, Math.exp(e.deltaY * 0.0016)) } });
      } else setScroll(scroll.current + e.deltaY);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => { unsub(); ro.disconnect(); el.removeEventListener('wheel', wheel); cancelAnimationFrame(raf.current); raf.current = 0; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { setScroll(scroll.current); schedule(); });

  const point = (e: React.PointerEvent | React.MouseEvent) => { const r = wrap.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const selHandles = () => {
    const r = selectionRange(dataRef.current.tracks.values(), store.get().ui.selectedKeys);
    return r && r.hi > r.lo ? r : null;
  };

  const onDown = (e: React.PointerEvent) => {
    const { x, y } = point(e);
    const g = geo();
    const t = tOf(g, x);
    const { ui, project: p } = store.get();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (ui.mode === 'graph' && e.button === 0 && y >= HEAD) {
      // A handle wins over everything, so Alt can break it.
      const now = graphNow();
      const h = handleAt(now.scene, now.gg, now.fit, ui.selectedKeys, x, y);
      if (h) { freeze.current = true; drag.current = { kind: 'ghandle', hit: h }; store.beginGesture('Shape curve'); return; }
    }
    if (e.button === 1 || (e.button === 0 && e.altKey && y >= HEAD)) { drag.current = { kind: 'pan', x, y }; return; }
    if (e.button !== 0) return;
    if (y < LOOP_STRIP) { drag.current = { kind: 'loop', t0: snapTime(Math.max(0, t), 0), moved: false }; return; }
    if (y < RULER) { drag.current = { kind: 'scrub' }; setPlayhead(t); return; }
    if (y < RULER + MARK) {
      const m = p.markers.find((mk) => { const mx = xOf(g, mk.t); return x >= mx - 3 && x <= mx + 10; });
      if (m) { drag.current = { kind: 'marker', id: m.id }; store.beginGesture('Move marker'); return; }
      drag.current = { kind: 'scrub' }; setPlayhead(t); return;
    }
    if (y >= SEL_END && y < AUDIO_Y) {
      const k = stateKeyAt(p, g, x);
      if (k) { drag.current = { kind: 'state', id: k.id, x0: x, moved: false }; return; }
      drag.current = { kind: 'scrub' }; setPlayhead(t); return;
    }
    if (y >= AUDIO_Y && y < HEAD) { drag.current = { kind: 'scrub' }; setPlayhead(t); return; }
    if (y < HEAD) {
      const r = selHandles();
      if (!r) return;
      const x0 = xOf(g, r.lo);
      const x1 = xOf(g, r.hi);
      const ids = new Set(ui.selectedKeys);
      if (Math.abs(x - x1) <= 6) { drag.current = { kind: 'scale', pivot: r.lo, edge: r.hi, ids }; store.beginGesture('Scale keys'); } else if (Math.abs(x - x0) <= 6) { drag.current = { kind: 'scale', pivot: r.hi, edge: r.lo, ids }; store.beginGesture('Scale keys'); } else if (x > x0 && x < x1) drag.current = { kind: 'move', grabT: r.lo, x0: x, moved: false, ids, minT: r.lo, clicked: null };
      return;
    }
    const mod = e.shiftKey || e.ctrlKey || e.metaKey;
    if (ui.mode === 'graph') {
      const now = graphNow();
      const k = keyAt(now.scene, now.gg, now.fit, x, y);
      if (!k) { drag.current = { kind: 'gbox', x0: x, y0: y, x1: x, y1: y, base: mod ? new Set(ui.selectedKeys) : new Set(), moved: false }; return; }
      let sel = new Set(ui.selectedKeys);
      const had = sel.has(k.id);
      let clicked: string[] | null = null;
      if (mod) { if (had) sel.delete(k.id); else sel.add(k.id); } else if (!had) sel = new Set([k.id]); else clicked = [k.id];
      store.ui({ selectedKeys: sel });
      if (!sel.size || (mod && had)) return;
      const r = selectionRange(p.tracks, sel);
      freeze.current = true;
      drag.current = { kind: 'gkey', x0: x, y0: y, grabT: k.t, moved: false, ids: sel, minT: r ? r.lo : k.t, clicked };
      return;
    }
    const hit = keysAt(x, y);
    if (hit) {
      let sel = new Set(ui.selectedKeys);
      const all = hit.ids.every((id) => sel.has(id));
      let clicked: string[] | null = null;
      if (mod) { if (all) hit.ids.forEach((id) => sel.delete(id)); else hit.ids.forEach((id) => sel.add(id)); } else if (!all) sel = new Set(hit.ids); else clicked = hit.ids;
      store.ui({ selectedKeys: sel });
      if (hit.row.kind === 'channel' && !mod && !ui.selectedChannels.includes(hit.row.id)) selectChannels([hit.row.id]);
      if (!sel.size || (mod && all)) return;
      const r = selectionRange(dataRef.current.tracks.values(), sel)!;
      drag.current = { kind: 'move', grabT: hit.t, x0: x, moved: false, ids: sel, minT: r.lo, clicked };
      return;
    }
    drag.current = { kind: 'box', x0: x, y0: y, x1: x, y1: y, base: mod ? new Set(ui.selectedKeys) : new Set(), moved: false, row: rowAt(y)?.row ?? null, ctrl: e.ctrlKey || e.metaKey };
  };

  const onMove = (e: React.PointerEvent) => {
    const { x, y } = point(e);
    const g = geo();
    const d = drag.current;
    const secPerPx = (g.t1 - g.t0) / g.w;
    if (!d) {
      let cur = 'default';
      if (y >= RULER + MARK && y < SEL_END) { const r = selHandles(); if (r && (Math.abs(x - xOf(g, r.lo)) <= 6 || Math.abs(x - xOf(g, r.hi)) <= 6)) cur = 'ew-resize'; else if (r && x > xOf(g, r.lo) && x < xOf(g, r.hi)) cur = 'grab'; } else if (y >= HEAD && store.get().ui.mode === 'graph') { const now = graphNow(); if (handleAt(now.scene, now.gg, now.fit, store.get().ui.selectedKeys, x, y) || keyAt(now.scene, now.gg, now.fit, x, y)) cur = 'pointer'; } else if (y >= HEAD && keysAt(x, y)) cur = 'pointer'; else if (y >= SEL_END && y < AUDIO_Y && stateKeyAt(store.get().project, g, x)) cur = 'ew-resize'; else if (y < LOOP_STRIP) cur = 'col-resize';
      if (wrap.current!.style.cursor !== cur) wrap.current!.style.cursor = cur;
      return;
    }
    const t = tOf(g, x);
    switch (d.kind) {
      case 'scrub': setPlayhead(t); break;
      case 'pan':
        panView(-(x - d.x) * secPerPx);
        if (store.get().ui.mode === 'graph') { const now = graphNow(); store.ui({ graph: { ...store.get().ui.graph, auto: false, normView: !!now.fit.ranges, ...panValues(now.gg, now.fit, y - d.y) } }); } else setScroll(scroll.current - (y - d.y));
        d.x = x; d.y = y;
        break;
      case 'gkey': {
        const dx = x - d.x0;
        const dy = y - d.y0;
        if (!d.moved) { if (Math.hypot(dx, dy) < 3) break; d.moved = true; store.beginGesture(`Move ${d.ids.size === 1 ? 'key' : `${d.ids.size} keys`}`); }
        // Shift keeps the drag to one direction.
        const onlyV = e.shiftKey && Math.abs(dy) > Math.abs(dx);
        const onlyT = e.shiftKey && !onlyV;
        let dt = 0;
        if (!onlyV) {
          let target = d.grabT + dx * secPerPx;
          if (!e.altKey) target = snapTime(target, 8 * secPerPx, d.ids);
          dt = Math.max(-d.minT, target - d.grabT);
        }
        const now = graphNow();
        store.commit('Move keys', edit.moveKeys(store.gestureStart(), d.ids, dt, onlyT ? 0 : (tr) => -dy * valuePerPx(now.gg, now.fit, tr.channel)));
        break;
      }
      case 'ghandle': {
        const now = graphNow();
        store.commit('Shape curve', edit.setHandle(store.gestureStart(), d.hit.keyId, d.hit.side, t, vOf(now.gg, now.fit, d.hit.channel, y), e.altKey));
        break;
      }
      case 'gbox': {
        d.x1 = x; d.y1 = y;
        if (!d.moved && Math.abs(x - d.x0) + Math.abs(y - d.y0) < 4) break;
        d.moved = true;
        const now = graphNow();
        const sel = new Set(d.base);
        for (const id of keysInBox(now.scene, now.gg, now.fit, Math.min(d.x0, x), Math.min(d.y0, y), Math.max(d.x0, x), Math.max(d.y0, y))) sel.add(id);
        store.ui({ selectedKeys: sel });
        schedule();
        break;
      }
      case 'loop': {
        const b = snapTime(Math.min(lengthOf(), Math.max(0, t)), 6 * secPerPx);
        if (!d.moved && Math.abs(xOf(g, b) - xOf(g, d.t0)) < 3) break;
        if (!d.moved) { d.moved = true; store.beginGesture('Loop region'); }
        store.commit('Loop region', { ...store.gestureStart(), loop: { on: true, start: Math.min(d.t0, b), end: Math.max(d.t0, b) } });
        break;
      }
      case 'marker': {
        const nt = Math.min(lengthOf(), Math.max(0, store.get().ui.snap.frames ? snapFrame(t) : t));
        const base = store.gestureStart();
        store.commit('Move marker', { ...base, markers: base.markers.map((m) => (m.id === d.id ? { ...m, t: nt } : m)).sort((a, b) => a.t - b.t) });
        break;
      }
      case 'state': {
        if (!d.moved) { if (Math.abs(x - d.x0) < 3) break; d.moved = true; store.beginGesture('Move state key'); }
        const nt = Math.min(lengthOf(), Math.max(0, e.altKey ? t : snapTime(t, 8 * secPerPx)));
        store.commit('Move state key', updateStateKey(store.gestureStart(), d.id, { t: nt }));
        break;
      }
      case 'move': {
        if (!d.moved) { if (Math.abs(x - d.x0) < 3) break; d.moved = true; store.beginGesture(`Move ${d.ids.size === 1 ? 'key' : `${d.ids.size} keys`}`); }
        let target = d.grabT + (x - d.x0) * secPerPx;
        if (!e.altKey) target = snapTime(target, 8 * secPerPx, d.ids);
        const dt = Math.max(-d.minT, target - d.grabT);
        store.commit('Move keys', edit.moveKeys(store.gestureStart(), d.ids, dt, 0));
        break;
      }
      case 'scale': {
        const target = e.altKey ? t : snapTime(t, 8 * secPerPx, d.ids);
        let factor = (target - d.pivot) / (d.edge - d.pivot);
        if (!(factor > 0.02)) factor = 0.02;
        store.commit('Scale keys', edit.scaleKeys(store.gestureStart(), d.ids, d.pivot, factor, store.get().ui.snap.frames && !e.altKey ? snapFrame : undefined));
        break;
      }
      case 'box': {
        d.x1 = x; d.y1 = y;
        if (!d.moved && Math.abs(x - d.x0) + Math.abs(y - d.y0) < 4) break;
        d.moved = true;
        const ta = tOf(g, Math.min(d.x0, d.x1) - 4);
        const tb = tOf(g, Math.max(d.x0, d.x1) + 4);
        const { rows, tracks } = dataRef.current;
        const r0 = Math.max(0, Math.floor((Math.min(d.y0, d.y1) - HEAD + scroll.current) / ROW));
        const r1 = Math.min(rows.length - 1, Math.floor((Math.max(d.y0, d.y1) - HEAD + scroll.current) / ROW));
        const sel = new Set(d.base);
        for (let i = r0; i <= r1; i++) {
          for (const ch of rows[i].channels) {
            const tr = tracks.get(ch);
            if (!tr) continue;
            const keys = edit.shownKeys(tr);
            for (let j = lowerBound(keys, ta); j < keys.length && keys[j].t <= tb; j++) sel.add(keys[j].id);
          }
        }
        store.ui({ selectedKeys: sel });
        schedule();
        break;
      }
    }
  };

  const onUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    switch (d.kind) {
      case 'loop':
        if (d.moved) store.endGesture();
        else if (store.get().project.loop.end > store.get().project.loop.start) store.apply('Loop region', (p) => ({ ...p, loop: { ...p.loop, on: !p.loop.on } }));
        break;
      case 'marker': case 'scale': store.endGesture(); break;
      case 'state': {
        if (d.moved) store.endGesture();
        else { const k = store.get().project.stateKeys.find((sk) => sk.id === d.id); if (k) setPlayhead(k.t, false); }
        break;
      }
      case 'ghandle': freeze.current = false; store.endGesture(); schedule(); break;
      case 'gkey':
        freeze.current = false;
        if (d.moved) store.endGesture();
        else if (d.clicked) store.ui({ selectedKeys: new Set(d.clicked) });
        schedule();
        break;
      case 'gbox':
        if (!d.moved && !d.base.size) store.ui({ selectedKeys: new Set() });
        schedule();
        break;
      case 'move':
        if (d.moved) store.endGesture();
        else if (d.clicked) store.ui({ selectedKeys: new Set(d.clicked) });
        break;
      case 'box':
        if (!d.moved) {
          if (!d.base.size) store.ui({ selectedKeys: new Set() });
          if (d.row && d.row.kind === 'channel') selectChannels([d.row.id], d.ctrl ? 'toggle' : 'set');
        } else {
          // The rows of the boxed keys become the selected parameters.
          const sel = store.get().ui.selectedKeys;
          const chans: string[] = [];
          for (const [ch, tr] of dataRef.current.tracks) if (edit.shownKeys(tr).some((k) => sel.has(k.id))) chans.push(ch);
          if (chans.length) selectChannels(chans);
        }
        schedule();
        break;
    }
  };

  const onDouble = (e: React.MouseEvent) => {
    const { x, y } = point(e);
    // The state lane: the Morph panel opens with the playhead where the click was, ready for "Key here".
    if (y >= SEL_END && y < AUDIO_Y) { store.ui({ morphOpen: true }); return; }
    if (store.get().ui.mode === 'graph') {
      if (y < HEAD) return;
      const now = graphNow();
      const k = keyAt(now.scene, now.gg, now.fit, x, y);
      if (k) { setPlayhead(k.t, false); return; }
      const ch = curveAt(now.scene, now.gg, now.fit, x, y);
      if (!ch) return;
      const t = Math.max(0, snapTime(tOf(now.gg, x), (6 / now.gg.w) * (now.gg.t1 - now.gg.t0)));
      store.apply('Add key', (p) => edit.toggleKey(p, ch, t, keyWindow()));
      const added = trackMap(store.get().project).get(ch)?.keys.find((kk) => Math.abs(kk.t - t) <= keyWindow());
      if (added) store.ui({ selectedKeys: new Set([added.id]) });
      return;
    }
    const hit = rowAt(y);
    if (!hit) return;
    const key = keysAt(x, y);
    if (key) { setPlayhead(key.t, false); return; }
    if (hit.row.kind !== 'channel') return;
    const g = geo();
    const t = Math.max(0, snapTime(tOf(g, x), (6 / g.w) * (g.t1 - g.t0)));
    const ch = hit.row.id;
    store.apply('Add key', (p) => edit.toggleKey(p, ch, t, keyWindow()));
    const tr = trackMap(store.get().project).get(ch);
    const k = tr?.keys.find((kk) => Math.abs(kk.t - t) <= keyWindow());
    if (k) store.ui({ selectedKeys: new Set([k.id]) });
  };

  const clickLabel = (row: Row, e: React.MouseEvent) => {
    if (row.kind === 'group') { toggleCollapsed(TL_PREFIX + row.id); return; }
    if (e.shiftKey && lastRowClick.current) {
      const chans = data.rows.filter((r) => r.kind === 'channel').map((r) => r.id);
      const a = chans.indexOf(lastRowClick.current);
      const b = chans.indexOf(row.id);
      if (a >= 0 && b >= 0) { selectChannels(chans.slice(Math.min(a, b), Math.max(a, b) + 1), 'add'); return; }
    }
    lastRowClick.current = row.id;
    selectChannels([row.id], e.ctrlKey || e.metaKey ? 'toggle' : 'set');
  };

  const sel = new Set(selected);
  const first = Math.max(0, Math.floor(scrollTop / ROW) - 2);
  const last = Math.min(data.rows.length, Math.ceil((scrollTop + bodyH) / ROW) + 2);
  const keyCount = useMemo(() => { let n = 0; for (const t of data.tracks.values()) n += t.native ? t.native.knots.length : t.keys.length; return n; }, [data]);
  const snapBtn = (k: keyof typeof snap, label: string, title: string) => (
    <button type="button" role="checkbox" aria-checked={snap[k]} className={snap[k] ? 'on' : ''} title={title} onClick={() => store.ui({ snap: { ...snap, [k]: !snap[k] } })}>{label}</button>
  );

  return (
    <>
      <div className="panel-head">
        <span className="panel-title">Timeline</span>
        <span className="count" data-testid="key-count">{data.tracks.size} track{data.tracks.size === 1 ? '' : 's'} · {keyCount} key{keyCount === 1 ? '' : 's'}</span>
        <div className="seg" role="group" aria-label="Timeline shows">
          <button type="button" aria-pressed={mode === 'dope'} className={mode === 'dope' ? 'on' : ''} data-testid="mode-dope" title="Keys in rows (G)" onClick={() => store.ui({ mode: 'dope' })}>Keys</button>
          <button type="button" aria-pressed={mode === 'graph'} className={mode === 'graph' ? 'on' : ''} data-testid="mode-graph" title="Curves with handles (G)" onClick={() => store.ui({ mode: 'graph' })}>Curves</button>
        </div>
        {mode === 'graph' ? (
          <>
            <div className="seg" role="group" aria-label="Curve display">
              <button type="button" role="checkbox" aria-checked={showExported} className={showExported ? 'on' : ''} data-testid="graph-exported" title="Draw what Chaotica will compute from the exported knots as a thin white line over each track, with a tick at every knot" onClick={() => store.ui({ showExported: !showExported })}>Exported</button>
              <button type="button" role="checkbox" aria-checked={graph.normalise} className={graph.normalise ? 'on' : ''} data-testid="graph-normalise" title="With several curves in view, give each the full height on its own scale. Off: one scale for all." onClick={() => store.ui({ graph: { ...graph, normalise: !graph.normalise, auto: true } })}>Normalise</button>
            </div>
            <IconButton icon="fit" label="Fit the values" title="Fit the values in view (F). The wheel zooms values, Alt+drag moves the view." small onClick={() => store.ui({ graph: { ...graph, auto: true } })} />
          </>
        ) : null}
        <span className="spacer" />
        <Icon name="magnet" size={13} />
        <div className="seg" role="group" aria-label="Snap to">
          {snapBtn('frames', 'Frames', 'Snap to frames')}
          {snapBtn('beats', 'Beats', 'Snap to beats (and show them on the ruler)')}
          {snapBtn('markers', 'Markers', 'Snap to markers')}
          {snapBtn('keys', 'Keys', 'Snap to other keys')}
        </div>
        <span className="sep" />
        <IconButton icon="frame" label="Show the whole animation" title="Show the whole animation (Shift+F). F shows the selected keys. Ctrl+wheel zooms, Shift+wheel pans." small onClick={frameAll} />
      </div>
      <div className="tl">
        <div className="tl-corner" style={{ height: HEAD, paddingBottom: HEAD > SEL_END ? HEAD - SEL_END + 3 : undefined }}>{project.stateKeys.length ? <span className="tl-lane-name" style={{ top: SEL_END, height: STATE_LANE }}>States</span> : null}{lane ? <span className="tl-lane-name" style={{ top: AUDIO_Y, height: LANE_HEIGHT }}>{project.audio?.name}</span> : null}{mode === 'graph' ? (selected.length ? 'Curves of the selected rows' : 'All curves. Select rows to see fewer') : 'Double-click a row to add a key'}</div>
        <div className="tl-labels" onWheel={(e) => setScroll(scroll.current + e.deltaY)} role="tree" aria-label="Animated parameters">
          {data.rows.slice(first, last).map((row, j) => {
            const i = first + j;
            const top = i * ROW - scrollTop;
            const tr = row.kind === 'channel' ? data.tracks.get(row.id) : undefined;
            return (
              <div key={`${row.kind}:${row.id}`} className={`tl-row${row.kind === 'group' ? ' group' : ''}${sel.has(row.id) ? ' sel' : ''}${tr?.muted ? ' muted' : ''}`} style={{ top, paddingLeft: 6 + row.depth * 10 }}
                role="treeitem" aria-selected={row.kind === 'channel' ? sel.has(row.id) : undefined} aria-level={row.depth + 1} data-row={row.id} onClick={(e) => clickLabel(row, e)}>
                {row.kind === 'group'
                  ? <button type="button" className={`twist${collapsed.has(TL_PREFIX + row.id) ? '' : ' open'}`} aria-label={`Toggle ${row.label}`}><Icon name="chevron" /></button>
                  : <span className="swatch" style={{ background: colourOf(row.id), marginLeft: 4 }} />}
                <span className="trow-label">{row.label}</span>
                {tr ? (
                  <button type="button" className={`rowbtn${tr.muted ? ' on' : ''}`} aria-pressed={!!tr.muted} aria-label={tr.muted ? `Unmute ${row.label}` : `Mute ${row.label}`} title={tr.muted ? 'Muted' : 'Mute track'}
                    onClick={(e) => { e.stopPropagation(); setMuted(row.id, !tr.muted); }}><Icon name={tr.muted ? 'eyeOff' : 'eye'} /></button>
                ) : null}
              </div>
            );
          })}
        </div>
        <div className="tl-canvas-wrap" ref={wrap} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble} data-testid="timeline">
          <canvas ref={canvas} aria-label="Timeline: keys of the animated parameters" />
          {data.rows.length === 0 ? (
            <div className="tl-empty" role="status">
              <div><b style={{ color: 'var(--fg-1)' }}>Nothing is animated yet.</b><br />Drag any number in the parameter list: with Auto-key on, a key appears at the playhead.<br />Or select a parameter and press <span className="kbd">K</span>.</div>
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}

interface Probe {
  key(channel: string, t: number): { x: number; y: number } | null;
  handles(): { keyId: string; side: 'in' | 'out'; x: number; y: number; kx: number; ky: number }[];
}
let probe: Probe | null = null;
export const timelineProbe: Probe = { key: (c, t) => probe?.key(c, t) ?? null, handles: () => probe?.handles() ?? [] };

/** For tests and tools: where a time and a row sit inside the timeline surface. */
export const TIMELINE_LAYOUT = { get head() { return HEAD; }, row: ROW, ruler: RULER };
