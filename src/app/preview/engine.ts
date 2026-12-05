/**
 * The preview's loop, outside React: every animation frame it compares what is on screen with the store and
 * redraws what changed. While nothing changes it keeps accumulating samples up to the quality's cap, then rests
 * (the GPU is shared with other work).
 */
import * as edit from '../../core/edit';
import { makeCtx } from '../../core/eval';
import type { Frame, Plan } from '../../core/plan';
import { changeValues, keyWindow, selectChannels, setPlayhead, valueAt } from '../actions';
import { AppState, store } from '../store';
import { Hit, Overlay, buildOverlay, cursorOf, drawOverlay, hitTest } from './overlay';
import { FlameRenderer } from './renderer';
import { View, frameAt, planFor, toWorld, toneOf, viewOf } from './scene';

export interface PreviewStatus {
  /** No preview at all (no WebGL2), or the current flame's shaders failed. */
  error: string | null;
  notPreviewed: { name: string; reason: string }[];
}

const QUALITY = {
  draft: { side: 256, res: 0.6, maxPasses: 6, cap: 8e6 },
  normal: { side: 512, res: 1, maxPasses: 8, cap: 6e7 },
  fine: { side: 1024, res: 0, maxPasses: 10, cap: 3e8 },
} as const;
const PAD = 16;

type Drag =
  | { kind: 'move'; prefix: string; w0: [number, number]; o0: [number, number] }
  | { kind: 'turn'; prefix: string; axis: 'x' | 'y'; origin: [number, number]; ax: number; ay: number; lx: number; ly: number; r0: number; last: number; acc: number }
  | { kind: 'dot'; path: string; camera: boolean; t: number; moved: boolean }
  | { kind: 'pan'; p0: [number, number]; c0: [number, number] }
  | { kind: 'rotate'; r0: number; last: number; acc: number };

export class PreviewEngine {
  readonly renderer: FlameRenderer;
  private raf = 0;
  private plan: Plan | null = null;
  private frame: Frame | undefined;
  private view: View | null = null;
  private overlay: Overlay | null = null;
  private last: { project: unknown; t: number; exported: boolean; info: unknown; quality: string } | null = null;
  private overlayKey: unknown[] = [];
  private stageW = 0;
  private stageH = 0;
  private cssW = 0;
  private cssH = 0;
  private passes = 2;
  private lastTick = 0;
  private ema = 16.7;
  private hover: Hit | null = null;
  private drag: (Drag & { view: View }) | null = null;
  private wheelTimer: ReturnType<typeof setTimeout> | null = null;
  private status = '';
  private observer: ResizeObserver;
  private g: CanvasRenderingContext2D;

  constructor(
    private stage: HTMLElement, private box: HTMLElement, private glCanvas: HTMLCanvasElement, private ovCanvas: HTMLCanvasElement,
    private onStatus: (s: PreviewStatus) => void,
  ) {
    this.renderer = new FlameRenderer(glCanvas);
    this.g = ovCanvas.getContext('2d')!;
    this.observer = new ResizeObserver(() => { const r = stage.getBoundingClientRect(); this.stageW = r.width; this.stageH = r.height; });
    this.observer.observe(stage);
    const r = stage.getBoundingClientRect();
    this.stageW = r.width;
    this.stageH = r.height;
    ovCanvas.addEventListener('pointerdown', this.onDown);
    ovCanvas.addEventListener('pointermove', this.onMove);
    ovCanvas.addEventListener('pointerup', this.onUp);
    ovCanvas.addEventListener('pointercancel', this.onCancel);
    ovCanvas.addEventListener('pointerleave', this.onLeave);
    ovCanvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.raf = requestAnimationFrame(this.tick);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.observer.disconnect();
    const c = this.ovCanvas;
    c.removeEventListener('pointerdown', this.onDown);
    c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp);
    c.removeEventListener('pointercancel', this.onCancel);
    c.removeEventListener('pointerleave', this.onLeave);
    c.removeEventListener('wheel', this.onWheel);
    if (this.wheelTimer) { clearTimeout(this.wheelTimer); store.endGesture(); }
    this.renderer.dispose();
  }

  /** Where the samples landed (for the tests that compare with the CPU walker). */
  histogram(w: number, h: number): Float32Array | null { return this.renderer.histogram(w, h); }

  // ---------------------------------------------------------------- the loop

  private layout(plan: Plan, res: number): boolean {
    const aw = Math.max(16, this.stageW - PAD * 2);
    const ah = Math.max(16, this.stageH - PAD * 2);
    const s = Math.min(aw / plan.width, ah / plan.height);
    const w = Math.max(8, Math.floor(plan.width * s));
    const h = Math.max(8, Math.floor(plan.height * s));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const scale = Math.min(res || dpr, 1920 / w);
    const bw = Math.max(8, Math.round(w * scale));
    const bh = Math.max(8, Math.round(h * scale));
    let changed = false;
    if (w !== this.cssW || h !== this.cssH) {
      this.cssW = w; this.cssH = h;
      this.box.style.width = `${w}px`;
      this.box.style.height = `${h}px`;
      this.ovCanvas.width = Math.round(w * dpr);
      this.ovCanvas.height = Math.round(h * dpr);
      changed = true;
    }
    if (this.glCanvas.width !== bw || this.glCanvas.height !== bh) { this.glCanvas.width = bw; this.glCanvas.height = bh; changed = true; }
    return changed;
  }

  private tick = (now: number): void => {
    this.raf = requestAnimationFrame(this.tick);
    if (!store.ready || this.stageW < 8 || this.stageH < 8) return;
    const st = store.get();
    const ctx = makeCtx(st.project);
    const plan = planFor(ctx, st.libraryVersion);
    const q = QUALITY[st.ui.quality];
    const r = this.renderer;
    let changed = this.layout(plan, q.res);

    if (plan !== this.plan) {
      this.plan = plan;
      this.frame = undefined;
      r.setPlan(plan, ctx.flame.palette);
      changed = true;
    }
    const status = JSON.stringify([r.error ?? r.shaderError, plan.notPreviewed]);
    if (status !== this.status) { this.status = status; this.onStatus({ error: r.error ?? (r.shaderError ? `The preview could not be built for this flame: ${r.shaderError}` : null), notPreviewed: plan.notPreviewed }); }
    r.setPoints(q.side);

    const l = this.last;
    const exported = st.ui.previewExported;
    if (!l || l.project !== st.project || l.t !== st.ui.playhead || l.exported !== exported || l.quality !== st.ui.quality || (exported && l.info !== st.compileInfo)) changed = true;

    // Hold the frame rate: fewer iterations per frame when frames come late, more when there is room.
    const dt = now - this.lastTick;
    this.lastTick = now;
    if (dt > 0 && dt < 250) this.ema += (dt - this.ema) * 0.2;
    if (this.ema > 21 && this.passes > 1) this.passes--;
    else if (this.ema < 17.6 && this.passes < q.maxPasses) this.passes++;

    if (changed) {
      this.last = { project: st.project, t: st.ui.playhead, exported, info: st.compileInfo, quality: st.ui.quality };
      this.frame = frameAt(st, plan, st.ui.playhead, this.frame);
      this.view = viewOf(this.frame, plan, this.cssW, this.cssH);
      const busy = st.ui.playing || store.inGesture;
      r.draw(this.frame, toneOf(ctx.flame), this.passes, true, busy ? 2 : 4);
    } else if (this.frame && r.samples < q.cap) {
      r.draw(this.frame, toneOf(ctx.flame), this.passes, false);
    }
    this.paintOverlay(st, changed);
  };

  private paintOverlay(st: AppState, changed: boolean): void {
    if (!this.plan || !this.frame || !this.view) return;
    const ui = st.ui;
    const key = [ui.overlays, ui.selectedChannels, this.hover, this.cssW, this.cssH, this.drag];
    if (!changed && key.every((k, i) => k === this.overlayKey[i])) return;
    this.overlayKey = key;
    this.overlay = buildOverlay(makeCtx(st.project), ui, this.plan, this.frame, this.view);
    drawOverlay(this.g, this.overlay, this.hover, Math.min(2, window.devicePixelRatio || 1));
  }

  // ---------------------------------------------------------------- the hand

  private at(e: PointerEvent | WheelEvent): [number, number] {
    const r = this.ovCanvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private onDown = (e: PointerEvent): void => {
    if (e.button !== 0 || !this.overlay || !this.view) return;
    const [px, py] = this.at(e);
    const hit = hitTest(this.overlay, px, py);
    if (!hit) return;
    e.preventDefault();
    this.ovCanvas.setPointerCapture(e.pointerId);
    const view = this.view;
    const w = toWorld(view, px, py);
    switch (hit.kind) {
      case 'origin': case 'body': {
        const p = hit.tri.prefix;
        selectChannels([`${p}.offset.x`, `${p}.offset.y`]);
        this.drag = { kind: 'move', prefix: p, w0: w, o0: [valueAt(`${p}.offset.x`), valueAt(`${p}.offset.y`)], view };
        store.beginGesture('Move iterator');
        break;
      }
      case 'x': case 'y': {
        const p = hit.tri.prefix;
        selectChannels([`${p}.x_axis_angle`, `${p}.x_axis_length`, `${p}.y_axis_angle`, `${p}.y_axis_length`]);
        const o = hit.tri.wo;
        this.drag = {
          kind: 'turn', prefix: p, axis: hit.kind, origin: o, view,
          ax: valueAt(`${p}.x_axis_angle`), ay: valueAt(`${p}.y_axis_angle`), lx: valueAt(`${p}.x_axis_length`), ly: valueAt(`${p}.y_axis_length`),
          r0: Math.hypot(w[0] - o[0], w[1] - o[1]), last: Math.atan2(w[1] - o[1], w[0] - o[0]), acc: 0,
        };
        store.beginGesture('Turn iterator');
        break;
      }
      case 'dot':
        this.drag = { kind: 'dot', path: hit.path.path, camera: hit.path.camera, t: hit.dot.t, moved: false, view };
        store.beginGesture('Move key on path');
        break;
      case 'camPan':
        this.drag = { kind: 'pan', p0: [px, py], c0: [valueAt('camera.pos.x'), valueAt('camera.pos.y')], view };
        store.beginGesture('Move camera');
        break;
      case 'camRotate':
        this.drag = { kind: 'rotate', r0: valueAt('camera.rotate'), last: Math.atan2(py - view.h / 2, px - view.w / 2), acc: 0, view };
        store.beginGesture('Rotate camera');
        break;
    }
    this.hover = hit;
    this.ovCanvas.style.cursor = cursorOf(hit, true);
  };

  private onMove = (e: PointerEvent): void => {
    const [px, py] = this.at(e);
    const d = this.drag;
    if (!d) {
      if (!this.overlay) return;
      const hit = hitTest(this.overlay, px, py);
      const same = (a: Hit | null, b: Hit | null) => a?.kind === b?.kind && (!a || !b || !('tri' in a) || !('tri' in b) || (a.tri.index === b.tri.index && a.tri.which === b.tri.which))
        && (!a || !b || a.kind !== 'dot' || b.kind !== 'dot' || (a.dot.t === b.dot.t && a.path.path === b.path.path));
      if (!same(hit, this.hover)) { this.hover = hit; this.ovCanvas.style.cursor = cursorOf(hit, false); }
      return;
    }
    const v = d.view;
    const w = toWorld(v, px, py);
    const turn = (a: number, last: number) => { let x = a - last; while (x > Math.PI) x -= 2 * Math.PI; while (x < -Math.PI) x += 2 * Math.PI; return x; };
    switch (d.kind) {
      case 'move':
        changeValues({ [`${d.prefix}.offset.x`]: d.o0[0] + w[0] - d.w0[0], [`${d.prefix}.offset.y`]: d.o0[1] + w[1] - d.w0[1] }, 'Move iterator');
        break;
      case 'turn': {
        const a = Math.atan2(w[1] - d.origin[1], w[0] - d.origin[0]);
        d.acc += turn(a, d.last);
        d.last = a;
        const deg = (d.acc * 180) / Math.PI;
        // Shift: turn only. Alt: this axis alone (shear). Otherwise the triangle turns and grows as one piece.
        const s = e.shiftKey || d.r0 < 1e-9 ? 1 : Math.hypot(w[0] - d.origin[0], w[1] - d.origin[1]) / d.r0;
        const values: Record<string, number> = {};
        if (!e.altKey || d.axis === 'x') { values[`${d.prefix}.x_axis_angle`] = d.ax + deg; values[`${d.prefix}.x_axis_length`] = d.lx * s; }
        if (!e.altKey || d.axis === 'y') { values[`${d.prefix}.y_axis_angle`] = d.ay + deg; values[`${d.prefix}.y_axis_length`] = d.ly * s; }
        changeValues(values, 'Turn iterator');
        break;
      }
      case 'dot': {
        d.moved = true;
        let p = store.gestureStart();
        p = edit.setValue(p, `${d.path}.x`, d.t, w[0], true, keyWindow());
        p = edit.setValue(p, `${d.path}.y`, d.t, d.camera ? -w[1] : w[1], true, keyWindow());
        store.commit('Move key on path', p);
        break;
      }
      case 'pan': {
        const rx = (px - d.p0[0]) / v.k;
        const ry = (py - d.p0[1]) / v.k;
        changeValues({ 'camera.pos.x': d.c0[0] - (rx * v.cos + ry * v.sin), 'camera.pos.y': d.c0[1] + (-rx * v.sin + ry * v.cos) }, 'Move camera');
        break;
      }
      case 'rotate': {
        const a = Math.atan2(py - v.h / 2, px - v.w / 2);
        d.acc += turn(a, d.last);
        d.last = a;
        changeValues({ 'camera.rotate': d.r0 + (d.acc * 180) / Math.PI }, 'Rotate camera');
        break;
      }
    }
  };

  private onUp = (e: PointerEvent): void => {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.ovCanvas.releasePointerCapture(e.pointerId);
    store.endGesture();
    // A click on a key's dot goes to that key.
    if (d.kind === 'dot' && !d.moved) setPlayhead(d.t, false);
    this.ovCanvas.style.cursor = cursorOf(this.hover, false);
  };

  private onCancel = (): void => {
    if (!this.drag) return;
    this.drag = null;
    store.cancelGesture();
  };

  private onLeave = (): void => {
    if (!this.drag && this.hover) { this.hover = null; this.ovCanvas.style.cursor = 'default'; }
  };

  /** With the camera frame shown, the wheel zooms the camera (it is the film's camera, so this sets a key). */
  private onWheel = (e: WheelEvent): void => {
    if (!store.get().ui.overlays.camera || this.drag) return;
    e.preventDefault();
    if (!this.wheelTimer) store.beginGesture('Zoom camera');
    else clearTimeout(this.wheelTimer);
    this.wheelTimer = setTimeout(() => { this.wheelTimer = null; store.endGesture(); }, 350);
    const s = valueAt('camera.sensor_width');
    changeValues({ 'camera.sensor_width': Math.max(1e-6, s * Math.exp(e.deltaY * 0.0015)) }, 'Zoom camera');
  };
}
