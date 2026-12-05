/**
 * What is drawn over the picture: iterator triangles (the pre and post affines as gizmos), the camera frame,
 * motion paths with a dot per key, safe-frame guides. Everything is in the picture's own pixels.
 */
import { shownKeys, trackOfChannel } from '../../core/edit';
import { Ctx, channelValue } from '../../core/eval';
import type { Frame, Plan } from '../../core/plan';
import type { UiState } from '../store';
import { View, toScreen } from './scene';

export interface Tri {
  /** Position in the plan's iterator list, and the iterator's index in the file. */
  n: number;
  index: number;
  which: 'pre' | 'post';
  prefix: string;
  colour: string;
  selected: boolean;
  /** Screen points: origin, tip of the x axis, tip of the y axis. */
  o: [number, number];
  x: [number, number];
  y: [number, number];
  /** The same in the flame plane. */
  wo: [number, number];
}

export interface PathDot { t: number; x: number; y: number; current: boolean }
export interface MotionPath {
  /** The vec2 parameter the path belongs to. */
  path: string;
  camera: boolean;
  colour: string;
  line: Float32Array;
  dots: PathDot[];
}

export type Hit =
  | { kind: 'origin' | 'body' | 'x' | 'y'; tri: Tri }
  | { kind: 'dot'; path: MotionPath; dot: PathDot }
  | { kind: 'camRotate' }
  | { kind: 'camPan' };

export interface Overlay {
  view: View;
  tris: Tri[];
  paths: MotionPath[];
  camera: boolean;
  guides: boolean;
  /** Where the camera's rotate handle sits. */
  rotateAt: [number, number];
}

const css = (r: number, g: number, b: number) => `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;

/** The iterator's palette colour, lifted until it reads on a dark picture. */
function iteratorColour(palette: Float32Array, index: number): string {
  const i = Math.min(255, Math.max(0, Math.round(index * 255))) * 3;
  let r = palette[i] ?? 0.8;
  let g = palette[i + 1] ?? 0.8;
  let b = palette[i + 2] ?? 0.8;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const lift = lum < 0.55 ? 0.55 - lum : 0;
  r = Math.min(1, r + lift); g = Math.min(1, g + lift); b = Math.min(1, b + lift);
  return css(r, g, b);
}

export function selectedIterator(ui: UiState): number | null {
  for (const ch of ui.selectedChannels) { const m = /^iterators\[(\d+)\]/.exec(ch); if (m) return Number(m[1]); }
  return null;
}

export function buildOverlay(ctx: Ctx, ui: UiState, plan: Plan, frame: Frame, view: View): Overlay {
  const { flame, project } = ctx;
  const tris: Tri[] = [];
  const sel = selectedIterator(ui);
  if (ui.overlays.gizmos) {
    plan.iterators.forEach((it, n) => {
      const colour = iteratorColour(flame.palette, frame.P[it.colourOff]);
      const add = (which: 'pre' | 'post', off: number) => {
        const P = frame.P;
        const wo: [number, number] = [P[off + 2], P[off + 5]];
        tris.push({
          n, index: it.index, which, prefix: `${it.xf.prefix}.${which}`, colour, selected: sel === it.index, wo,
          o: toScreen(view, wo[0], wo[1]),
          x: toScreen(view, wo[0] + P[off], wo[1] + P[off + 3]),
          y: toScreen(view, wo[0] + P[off + 1], wo[1] + P[off + 4]),
        });
      };
      if (it.xf.hasPre) add('pre', it.xf.preOff);
      // Post affines only for the iterator being worked on: nine more triangles help nobody.
      if (it.xf.hasPost && sel === it.index) add('post', it.xf.postOff);
    });
  }

  const paths: MotionPath[] = [];
  if (ui.overlays.paths) {
    const params = new Set<string>();
    for (const ch of ui.selectedChannels) {
      const m = /^(.*\.offset|camera\.pos)\.[xy]$/.exec(ch);
      if (m && flame.byPath.has(m[1])) params.add(m[1]);
    }
    const { length, fps } = project.settings;
    const steps = Math.max(2, Math.min(480, Math.round(length * fps)));
    for (const path of params) {
      const camera = path === 'camera.pos';
      const tx = trackOfChannel(project, `${path}.x`);
      const ty = trackOfChannel(project, `${path}.y`);
      if (!tx && !ty) continue;
      // The camera's y is flipped (trap 11): its position is the flame point (x, -y).
      const at = (t: number): [number, number] => {
        const x = channelValue(ctx, `${path}.x`, t);
        const y = channelValue(ctx, `${path}.y`, t);
        return toScreen(view, x, camera ? -y : y);
      };
      const line = new Float32Array((steps + 1) * 2);
      for (let k = 0; k <= steps; k++) { const p = at((k / steps) * length); line[k * 2] = p[0]; line[k * 2 + 1] = p[1]; }
      const times = new Set<number>();
      for (const tr of [tx, ty]) if (tr && !tr.muted) for (const k of shownKeys(tr)) times.add(k.t);
      const dots = Array.from(times).sort((a, b) => a - b).map((t) => { const p = at(t); return { t, x: p[0], y: p[1], current: Math.abs(t - ui.playhead) < 0.5 / fps }; });
      const m = /^iterators\[(\d+)\]/.exec(path);
      const it = m ? plan.iterators.find((i) => i.index === Number(m[1])) : undefined;
      paths.push({ path, camera, colour: it ? iteratorColour(flame.palette, frame.P[it.colourOff]) : '#e4e6e9', line, dots });
    }
  }
  return { view, tris, paths, camera: ui.overlays.camera, guides: ui.overlays.guides, rotateAt: [view.w - 22, 22] };
}

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by);

function inTriangle(px: number, py: number, a: [number, number], b: [number, number], c: [number, number]): boolean {
  const s = (p: [number, number], q: [number, number]) => (px - q[0]) * (p[1] - q[1]) - (p[0] - q[0]) * (py - q[1]);
  const d1 = s(a, b);
  const d2 = s(b, c);
  const d3 = s(c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/** What is under the pointer: dots first, then handles, then triangle bodies (selected iterator first). */
export function hitTest(o: Overlay, px: number, py: number): Hit | null {
  const R = 9 * 9;
  for (const p of o.paths) for (const d of p.dots) if (dist2(px, py, d.x, d.y) <= R) return { kind: 'dot', path: p, dot: d };
  const order = o.tris.slice().sort((a, b) => Number(b.selected) - Number(a.selected) || Number(b.which === 'post') - Number(a.which === 'post'));
  let best: Hit | null = null;
  let bestD = R;
  for (const t of order) {
    for (const [kind, pt] of [['x', t.x], ['y', t.y], ['origin', t.o]] as const) {
      const d = dist2(px, py, pt[0], pt[1]);
      if (d < bestD) { bestD = d; best = { kind, tri: t }; }
    }
  }
  if (best) return best;
  if (o.camera && dist2(px, py, o.rotateAt[0], o.rotateAt[1]) <= 12 * 12) return { kind: 'camRotate' };
  for (const t of order) if (inTriangle(px, py, t.o, t.x, t.y)) return { kind: 'body', tri: t };
  return o.camera ? { kind: 'camPan' } : null;
}

export function cursorOf(hit: Hit | null, dragging: boolean): string {
  if (!hit) return 'default';
  switch (hit.kind) {
    case 'origin': case 'body': case 'dot': return 'move';
    case 'x': case 'y': return 'crosshair';
    case 'camRotate': return dragging ? 'grabbing' : 'grab';
    case 'camPan': return dragging ? 'grabbing' : 'grab';
  }
}

const sameTri = (a: Tri, b: Tri) => a.index === b.index && a.which === b.which;

export function drawOverlay(g: CanvasRenderingContext2D, o: Overlay, hover: Hit | null, dpr: number): void {
  const { w, h } = o.view;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.lineJoin = 'round';

  if (o.guides) {
    g.strokeStyle = 'rgba(228, 230, 233, 0.22)';
    g.lineWidth = 1;
    for (const f of [0.9, 0.8]) g.strokeRect(Math.round((w * (1 - f)) / 2) + 0.5, Math.round((h * (1 - f)) / 2) + 0.5, Math.round(w * f), Math.round(h * f));
    g.beginPath();
    g.moveTo(w / 2 - 8, Math.round(h / 2) + 0.5); g.lineTo(w / 2 + 8, Math.round(h / 2) + 0.5);
    g.moveTo(Math.round(w / 2) + 0.5, h / 2 - 8); g.lineTo(Math.round(w / 2) + 0.5, h / 2 + 8);
    g.stroke();
    // A square picture is usually a dome master: show the circle it will be cut to.
    if (Math.abs(w - h) < 2) { g.beginPath(); g.arc(w / 2, h / 2, Math.min(w, h) / 2 - 0.5, 0, Math.PI * 2); g.stroke(); }
  }

  if (o.camera) {
    g.strokeStyle = 'rgba(228, 230, 233, 0.5)';
    g.lineWidth = 1;
    const c = 14;
    g.beginPath();
    for (const [x, y, dx, dy] of [[0.5, 0.5, 1, 1], [w - 0.5, 0.5, -1, 1], [0.5, h - 0.5, 1, -1], [w - 0.5, h - 0.5, -1, -1]] as const) {
      g.moveTo(x + dx * c, y); g.lineTo(x, y); g.lineTo(x, y + dy * c);
    }
    g.stroke();
    const [rx, ry] = o.rotateAt;
    const hot = hover?.kind === 'camRotate';
    g.strokeStyle = hot ? '#ffc68a' : 'rgba(228, 230, 233, 0.7)';
    g.lineWidth = 1.5;
    g.beginPath(); g.arc(rx, ry, 7, -Math.PI * 0.9, Math.PI * 0.55); g.stroke();
    g.beginPath(); g.moveTo(rx - 1.5, ry + 8.5); g.lineTo(rx + 2.5, ry + 6.6); g.lineTo(rx - 0.6, ry + 3.6); g.stroke();
  }

  for (const p of o.paths) {
    g.strokeStyle = p.colour;
    g.globalAlpha = 0.75;
    g.lineWidth = 1.25;
    g.beginPath();
    for (let i = 0; i < p.line.length; i += 2) { if (i) g.lineTo(p.line[i], p.line[i + 1]); else g.moveTo(p.line[0], p.line[1]); }
    g.stroke();
    g.globalAlpha = 1;
    for (const d of p.dots) {
      const hot = hover?.kind === 'dot' && hover.path.path === p.path && hover.dot.t === d.t;
      g.beginPath();
      g.arc(d.x, d.y, hot ? 5 : 3.5, 0, Math.PI * 2);
      g.fillStyle = d.current ? '#ff9a3d' : '#08090a';
      g.fill();
      g.strokeStyle = d.current || hot ? '#ffc68a' : p.colour;
      g.lineWidth = 1.5;
      g.stroke();
    }
  }

  // Unselected triangles first, so the one being worked on is on top.
  for (const t of o.tris.slice().sort((a, b) => Number(a.selected) - Number(b.selected))) {
    const hot = !!hover && 'tri' in hover && sameTri(hover.tri, t);
    const strong = t.selected || hot;
    g.globalAlpha = strong ? 1 : 0.55;
    g.strokeStyle = t.colour;
    g.lineWidth = strong ? 1.5 : 1;
    g.setLineDash(t.which === 'post' ? [4, 3] : []);
    g.beginPath();
    g.moveTo(t.o[0], t.o[1]); g.lineTo(t.x[0], t.x[1]); g.lineTo(t.y[0], t.y[1]); g.closePath();
    if (strong) { g.fillStyle = t.colour; g.globalAlpha = 0.08; g.fill(); g.globalAlpha = 1; }
    g.stroke();
    g.setLineDash([]);
    const handle = (pt: [number, number], kind: 'x' | 'y' | 'origin') => {
      const on = hot && hover && hover.kind === kind;
      g.beginPath();
      if (kind === 'origin') g.arc(pt[0], pt[1], on ? 5 : 3.5, 0, Math.PI * 2);
      else { const s = on ? 4.5 : 3; g.rect(pt[0] - s, pt[1] - s, s * 2, s * 2); }
      g.fillStyle = on ? t.colour : '#08090a';
      g.fill();
      g.stroke();
    };
    if (strong) { handle(t.x, 'x'); handle(t.y, 'y'); }
    handle(t.o, 'origin');
    g.fillStyle = t.colour;
    g.font = '600 10px "Inter", "Segoe UI", system-ui, sans-serif';
    g.textBaseline = 'middle';
    g.fillText(`${t.index + 1}${t.which === 'post' ? ' post' : ''}`, t.o[0] + 8, t.o[1] - 8);
    if (strong) {
      g.font = '10px "Inter", "Segoe UI", system-ui, sans-serif';
      g.fillText('x', t.x[0] + 7, t.x[1] - 6);
      g.fillText('y', t.y[0] + 7, t.y[1] - 6);
    }
    g.globalAlpha = 1;
  }
}
