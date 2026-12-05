/**
 * The flame model shared by the CPU walker and the GPU preview (spec 8.3), and the efficiency estimate against
 * the film's reference tool where the local files are available (acceptance 7, second half).
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { estimate } from '../src/app/workers/efficiency.worker';
import { sampleTimes } from '../src/app/efficiency';
import { openFlame } from '../src/core/chaos';
import { makeCtx } from '../src/core/eval';
import { buildPlan, builtinLibrary, fillFrame, planOf, valuesAt } from '../src/core/plan';
import { newProject } from '../src/core/project';
import { SynthFlame, synthChaos } from '../src/core/synth';
import { walk } from '../src/core/walker';
import { basicProject, track, withTracks } from './helpers/flames';
import { listChaosFiles, localConfig, readBinary } from './helpers/local';

/** The Sierpinski triangle with corners (0,0), (2,0), (0,2). */
const sierpinski = (over: Partial<SynthFlame> = {}): SynthFlame => ({
  name: 'sierpinski', width: 400, height: 400,
  // The camera's y is flipped (trap 11): pos (1, -1) looks at the flame point (1, 1).
  camera: { pos: [1, -1], rotate: 0, sensorWidth: 2.2 },
  iterators: [[0, 0], [1, 0], [0, 1]].map(([x, y]) => ({ pre: { xa: 0, xl: 0.5, ya: 90, yl: 0.5, offset: [x, y] as [number, number] }, sum: [{ name: 'linear' }] })),
  ...over,
});

function setup(f: SynthFlame, t = 0) {
  const ctx = makeCtx(newProject(synthChaos(f)));
  const plan = planOf(ctx, builtinLibrary());
  return { ctx, plan, frame: fillFrame(plan, valuesAt(ctx, t)) };
}

describe('plan and frame', () => {
  it('lays the affines out as x_axis and y_axis vectors with the offset', () => {
    const { plan, frame } = setup(sierpinski());
    const o = plan.iterators[1].xf.preOff;
    expect(Array.from(frame.P.slice(o, o + 6)).map((v) => Math.round(v * 1e9) / 1e9)).toEqual([0.5, 0, 1, 0, 0.5, 0]);
    // No post affine in the file: identity.
    const q = plan.iterators[1].xf.postOff;
    expect(Array.from(frame.P.slice(q, q + 6))).toEqual([1, 0, 0, 0, 1, 0]);
  });

  it('transition chances are base weight times the per-iterator weight (trap 12)', () => {
    const f = sierpinski();
    f.iterators[0].baseWeight = 2;
    f.iterators[1].to = [1, 0, 1];
    const { frame } = setup(f);
    const row = (i: number) => Array.from(frame.cum.slice(i * 3, i * 3 + 3)).map((v) => Math.round(v * 1e6) / 1e6);
    expect(row(0)).toEqual([0.5, 0.75, 1]);
    // After iterator 2 (index 1), iterator 2 is never picked again.
    expect(row(1)).toEqual([0.666667, 0.666667, 1]);
  });

  it('draws a transform it does not know as linear and says so', () => {
    const f = sierpinski();
    f.iterators[2].sum = [{ name: 'not_a_real_transform', params: { not_a_real_transform: 1, k: 3 } }];
    const plan = buildPlan(openFlame(synthChaos(f)), builtinLibrary());
    expect(plan.notPreviewed.map((n) => n.name)).toEqual(['not_a_real_transform']);
    expect(plan.iterators[2].xf.sum[0].fallback).toBe(true);
    // Still the same triangle: the stand-in is linear with the variation's weight.
    const frame = fillFrame(plan, (_p, _c, d) => d);
    expect(frame.P[plan.iterators[2].xf.sum[0].offset]).toBe(1);
  });

  it('the numbers of a frame come from the tracks', () => {
    const p = withTracks(basicProject(), track('camera.sensor_width', [[0, 4], [6, 8, 'linear']]), track('iterators[0].pre.offset.x', [[0, 0.5, 'linear'], [6, 1.5]]));
    const ctx = makeCtx(p);
    const plan = planOf(ctx, builtinLibrary());
    const f = fillFrame(plan, valuesAt(ctx, 3));
    expect(f.camera.sensor).toBeGreaterThan(4);
    expect(f.camera.sensor).toBeLessThan(8);
    expect(f.P[plan.iterators[0].xf.preOff + 2]).toBeCloseTo(1, 9);
  });
});

describe('walker', () => {
  it('finds the Sierpinski triangle: everything inside the frame, nothing in the hole', () => {
    const { plan, frame } = setup(sierpinski());
    const r = walk(plan, frame, { walkers: 2000, iters: 100, hist: { w: 22, h: 22 } });
    expect(r.eff).toBeGreaterThan(99.9);
    expect(r.bad).toBe(0);
    // The picture is 2.2 wide around (1, 1): cell size 0.1, flame point (x, y) is at ((x + 0.1) / 0.1, (y + 0.1) / 0.1).
    const at = (x: number, y: number) => r.hist![Math.floor((y + 0.1) / 0.1) * 22 + Math.floor((x + 0.1) / 0.1)];
    expect(at(1.3, 1.3)).toBe(0); // outside the hypotenuse
    expect(at(0.72, 0.72)).toBe(0); // the middle hole (its centroid is (2/3, 2/3))
    expect(at(0.25, 0.25)).toBeGreaterThan(0);
    expect(at(1.6, 0.2)).toBeGreaterThan(0);
    // y points down on screen: the corner (0, 2) is in the lower half of the grid.
    expect(at(0.1, 1.7)).toBeGreaterThan(0);
  });

  it('efficiency follows the camera', () => {
    const half = setup(sierpinski({ camera: { pos: [0.5, -1], rotate: 0, sensorWidth: 1 } }));
    const r = walk(half.plan, half.frame, { walkers: 3000, iters: 100 });
    // x from 0 to 1, y from 0.5 to 1.5: part of the lower-left third and of the top third.
    expect(r.eff).toBeGreaterThan(20);
    expect(r.eff).toBeLessThan(60);
    const need = r.zoomOut(99);
    expect(need).toBeGreaterThan(1.5);
    const wide = setup(sierpinski({ camera: { pos: [0.5, -1], rotate: 0, sensorWidth: need * 1.02 } }));
    expect(walk(wide.plan, wide.frame, { walkers: 3000, iters: 100 }).eff).toBeGreaterThan(97);
  });

  it('iterators with opacity 0 are walked but not plotted', () => {
    const f = sierpinski();
    f.iterators[0].opacity = 0;
    const { plan, frame } = setup(f);
    const r = walk(plan, frame, { walkers: 3000, iters: 100 });
    expect(r.plotted).toBeGreaterThan(0.64);
    expect(r.plotted).toBeLessThan(0.69);
    expect(r.eff).toBeGreaterThan(64);
    expect(r.eff).toBeLessThan(69);
  });

  it('the lens is applied before the camera', () => {
    const f = sierpinski({ camera: { pos: [0, 0], rotate: 0, sensorWidth: 2.2, lens: { pre: { xa: 0, xl: 1, ya: 90, yl: 1, offset: [-1, -1] }, sum: [{ name: 'linear' }] } } });
    const { plan, frame } = setup(f);
    expect(plan.lens).not.toBeNull();
    expect(walk(plan, frame, { walkers: 1000, iters: 100 }).eff).toBeGreaterThan(99.9);
  });

  it('the estimate along the timeline reports low efficiency, empty pictures and broken numbers', () => {
    const base = newProject(synthChaos(sierpinski()));
    const p = { ...base, settings: { ...base.settings, length: 4, fps: 10 } };
    // Zoom in to nothing by 2 s, then the camera leaves entirely.
    const moving = withTracks(p, track('camera.sensor_width', [[0, 2.2, 'linear'], [2, 0.02, 'linear'], [4, 0.02]]), track('camera.pos.x', [[0, 1, 'linear'], [2, 1, 'linear'], [3, 40]]));
    const times = sampleTimes(moving);
    expect(times).toEqual([0, 1, 2, 3, 4]);
    const r = estimate({ id: 1, project: moving, defs: [], times }).samples;
    expect(r[0].eff).toBeGreaterThan(99);
    expect(r[0].zoomOut).toBe(1);
    expect(r[2].eff).toBeLessThan(5);
    expect(r[4].eff).toBe(0);
    expect(r[4].nan).toBe(false);
    const broken = withTracks(p, track('iterators[0].pre.x_axis_length', [[0, 0.5, 'linear'], [4, 0.5]]));
    const nan = estimate({ id: 2, project: { ...broken, overrides: { 'iterators[1].pre.x_axis_length': Number.NaN } }, defs: [], times: [0] }).samples;
    expect(nan[0].nan).toBe(true);
  });

  it('samples at keys and once per second', () => {
    const p = withTracks(basicProject(), track('camera.rotate', [[0, 0], [2.5, 90], [5.2, 10]]));
    expect(sampleTimes(p)).toEqual([0, 1, 2, 2.5, 3, 4, 5, 5.2, 6]);
  });
});

// ---------------------------------------------------------------- against the film's reference tool

const cfg = localConfig();
const SUPPORTED = new Set(['linear', 'spherical', 'foci', 'horseshoe', 'curl', 'mirror_x', 'mirror_y']);

describe.skipIf(!cfg)('efficiency against reference/efficiency.py', () => {
  it('is within 3 points on three local files', () => {
    const picked: { file: string; eff: number }[] = [];
    // The film's own flames: the tool was written for them.
    const files = listChaosFiles([cfg!.corpus[1]]).sort();
    for (const file of files) {
      if (picked.length >= 3) break;
      let ctx;
      try { ctx = makeCtx(newProject(readBinary(file))); } catch { continue; }
      const names = new Set<string>();
      const visit = (xf: typeof ctx.flame.camera.lens) => { if (xf) for (const l of Object.values(xf.lists)) for (const v of l.items) names.add(v.name); };
      visit(ctx.flame.camera.lens);
      ctx.flame.iterators.forEach((it) => visit(it.transform));
      if (!names.size || ctx.flame.ifsCount !== 1 || ctx.trackOf.size || Array.from(names).some((n) => !SUPPORTED.has(n))) continue;
      const plan = planOf(ctx, builtinLibrary());
      const r = walk(plan, fillFrame(plan, valuesAt(ctx, 0)), { walkers: 6000, iters: 300, seed: 3 });
      // A picture that is nearly all in or all out says little: prefer files in between, but take what there is.
      if (picked.length < 3 && (r.eff > 2 && r.eff < 98 || files.indexOf(file) > files.length - 4)) picked.push({ file, eff: r.eff });
    }
    expect(picked.length).toBe(3);
    const out = (() => {
      try {
        return execFileSync(cfg!.python, ['-I', '-B', join(cfg!.referenceTools, 'efficiency.py'), ...picked.map((p) => p.file), '--walkers', '20000', '--iters', '300', '--min', '0'], { encoding: 'utf8' });
      } catch (e) { return String((e as { stdout?: string }).stdout ?? ''); }
    })();
    const lines = out.split(/\r?\n/).filter((l) => /%\s+\(plotted/.test(l));
    expect(lines.length).toBe(3);
    lines.forEach((line, i) => {
      const ref = Number(/([\d.]+)%\s+\(plotted/.exec(line)![1]);
      console.log(`${picked[i].file.split(/[\\/]/).pop()}: Flamekeys ${picked[i].eff.toFixed(2)}%, efficiency.py ${ref.toFixed(2)}%`);
      expect(Math.abs(picked[i].eff - ref)).toBeLessThanOrEqual(3);
    });
  }, 240_000);
});
