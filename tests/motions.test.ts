/** Motions (spec 4.3): each writes ordinary keys or modifiers; the loop maker closes the animation. */
import { describe, expect, it } from 'vitest';
import { channelValue, makeCtx } from '../src/core/eval';
import { fillFrame, planOf, valuesAt, builtinLibrary } from '../src/core/plan';
import { applyMotion, makeLoop, motionTargets, motionsFor, rollSeeds, seedsOf, setSeeds } from '../src/core/motions';
import { exportProject } from '../src/core/checks';
import { basicProject, mod, track, withTracks } from './helpers/flames';

const val = (p: ReturnType<typeof basicProject>, ch: string, t: number) => channelValue(makeCtx(p), ch, t);

describe('motions', () => {
  it('offers what fits the selection', () => {
    const flame = makeCtx(basicProject()).flame;
    expect(motionsFor(flame, ['iterators[0].pre.offset.x'])).toEqual(['spin', 'orbit', 'breathe', 'drift', 'colourCycle']);
    expect(motionsFor(flame, ['camera.rotate'])).toEqual(['spin', 'drift', 'push', 'cameraSpin', 'spiralZoom', 'shake']);
    expect(motionsFor(flame, [])).toEqual([]);
    // A triangle turns as one piece.
    expect(motionTargets(flame, 'spin', ['iterators[1].pre.offset.y'])).toEqual(['iterators[1].pre.x_axis_angle', 'iterators[1].pre.y_axis_angle']);
  });

  it('spin: whole turns at constant speed, both axes together', () => {
    const p0 = basicProject();
    const p = applyMotion(p0, { kind: 'spin', turns: 2 }, ['iterators[0].pre.x_axis_angle']);
    for (const [ch, start] of [['iterators[0].pre.x_axis_angle', 10], ['iterators[0].pre.y_axis_angle', 100]] as const) {
      expect(val(p, ch, 0)).toBeCloseTo(start, 9);
      expect(val(p, ch, 1.5)).toBeCloseTo(start + 180, 9);
      expect(val(p, ch, 6)).toBeCloseTo(start + 720, 9);
    }
    // Over a range: keys outside it stay.
    const keyed = withTracks(p0, track('camera.rotate', [[0, 15], [1, 30], [5.5, 0]]));
    const q = applyMotion(keyed, { kind: 'cameraSpin', turns: -1 }, ['camera.rotate'], { t0: 2, t1: 4 });
    const keys = q.tracks.find((t) => t.channel === 'camera.rotate')!.keys.map((k) => [k.t, Math.round(k.v * 1000) / 1000]);
    expect(keys[0]).toEqual([0, 15]);
    expect(keys[keys.length - 1]).toEqual([5.5, 0]);
    expect(val(q, 'camera.rotate', 4) - val(q, 'camera.rotate', 2)).toBeCloseTo(-360, 9);
  });

  it('orbit: the offset circles where it was, and applying it again replaces the first', () => {
    let p = applyMotion(basicProject(), { kind: 'orbit', radius: 0.2, turns: 1 }, ['iterators[0].pre.offset.x']);
    for (const t of [0, 0.7, 2.2, 4.9]) {
      const dx = val(p, 'iterators[0].pre.offset.x', t) - 0.5;
      const dy = val(p, 'iterators[0].pre.offset.y', t) - 0.1;
      expect(Math.hypot(dx, dy)).toBeCloseTo(0.2, 9);
    }
    p = applyMotion(p, { kind: 'orbit', radius: 0.05, turns: 3 }, ['iterators[0].pre.offset.x']);
    expect(p.tracks.find((t) => t.channel === 'iterators[0].pre.offset.x')!.modifiers.length).toBe(1);
    expect(Math.hypot(val(p, 'iterators[0].pre.offset.x', 1) - 0.5, val(p, 'iterators[0].pre.offset.y', 1) - 0.1)).toBeCloseTo(0.05, 9);
  });

  it('breathe, drift, colour cycle and shake write modifiers that keep the values in reach', () => {
    let p = applyMotion(basicProject(), { kind: 'breathe', amount: 0.25, cycles: 3 }, ['iterators[0].pre.x_axis_length']);
    let lo = Infinity;
    let hi = -Infinity;
    for (let t = 0; t <= 6; t += 0.01) { const v = val(p, 'iterators[0].pre.x_axis_length', t); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    expect(lo).toBeCloseTo(0.45, 3);
    expect(hi).toBeCloseTo(0.75, 3);
    expect(val(p, 'iterators[0].pre.y_axis_length', 0.5) / 0.6).toBeCloseTo(val(p, 'iterators[0].pre.x_axis_length', 0.5) / 0.6, 9);

    p = applyMotion(basicProject(), { kind: 'drift', amount: 0.5, seed: 7 }, ['camera.rotate', 'iterators[1].pre.offset.x']);
    expect(Object.keys(seedsOf(p)).length).toBe(2);
    expect(Math.abs(val(p, 'camera.rotate', 2.3) - 15)).toBeLessThanOrEqual(10);
    // Same seed, same motion.
    const again = applyMotion(basicProject(), { kind: 'drift', amount: 0.5, seed: 7 }, ['camera.rotate', 'iterators[1].pre.offset.x']);
    expect(val(again, 'camera.rotate', 2.3)).toBe(val(p, 'camera.rotate', 2.3));

    p = applyMotion(basicProject(), { kind: 'colourCycle', amount: 0.6, cycles: 2 }, ['iterators[0].pre.offset.x']);
    for (let t = 0; t <= 6; t += 0.05) { const v = val(p, 'iterators[0].shader.palette_index', t); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }

    p = applyMotion(basicProject(), { kind: 'shake', amount: 1, rate: 8, seed: 3 }, ['camera.pos.x']);
    expect(Math.abs(val(p, 'camera.pos.x', 1.234) - 0.1)).toBeLessThanOrEqual(0.02 * 4 + 1e-9);
    expect(val(p, 'camera.pos.y', 1.234)).not.toBe(-0.2);
  });

  it('push: a zoom at constant speed', () => {
    const p = applyMotion(basicProject(), { kind: 'push', factor: 4 }, ['camera.sensor_width']);
    expect(val(p, 'camera.sensor_width', 0)).toBeCloseTo(4, 9);
    expect(val(p, 'camera.sensor_width', 3)).toBeCloseTo(2, 9);
    expect(val(p, 'camera.sensor_width', 6)).toBeCloseTo(1, 9);
  });

  it('spiral zoom keeps the chosen point of the picture fixed', () => {
    const p0 = basicProject();
    const point: [number, number] = [0.5, -0.4];
    const p = applyMotion(p0, { kind: 'spiralZoom', factor: 3, turns: 1.5, point }, ['camera.pos.x']);
    const ctx = makeCtx(p);
    const plan = planOf(ctx, builtinLibrary());
    // The flame point under that picture point at each time.
    const under = (t: number): [number, number] => {
      const c = fillFrame(plan, valuesAt(ctx, t)).camera;
      const rx = (point[0] * c.sensor) / 2;
      const ry = (point[1] * c.sensor * plan.height) / (2 * plan.width);
      const th = (c.rotate * Math.PI) / 180;
      return [rx * Math.cos(th) + ry * Math.sin(th) + c.x, -rx * Math.sin(th) + ry * Math.cos(th) - c.y];
    };
    const w0 = under(0);
    for (const t of [0.37, 1.5, 2.9, 4.44, 6]) {
      const w = under(t);
      // Within a thousandth of the picture's width at that time.
      const tol = 1e-3 * channelValue(ctx, 'camera.sensor_width', t);
      expect(Math.hypot(w[0] - w0[0], w[1] - w0[1])).toBeLessThan(tol);
    }
    expect(val(p, 'camera.sensor_width', 6)).toBeCloseTo(4 / 3, 9);
    expect(val(p, 'camera.rotate', 6)).toBeCloseTo(15 + 540, 9);
  });

  it('dice: one roll gives every noise a new seed, and the old seeds can be put back', () => {
    const p = applyMotion(basicProject(), { kind: 'drift', amount: 1, seed: 1 }, ['camera.rotate', 'camera.pos.x']);
    const before = seedsOf(p);
    const rolled = setSeeds(p, rollSeeds(p, 99));
    expect(seedsOf(rolled)).not.toEqual(before);
    expect(val(rolled, 'camera.rotate', 1.1)).not.toBe(val(p, 'camera.rotate', 1.1));
    expect(val(setSeeds(rolled, before), 'camera.rotate', 1.1)).toBe(val(p, 'camera.rotate', 1.1));
    // Only the chosen channels.
    const one = rollSeeds(p, 5, ['camera.rotate']);
    expect(Object.keys(one).length).toBe(1);
  });
});

describe('loop maker', () => {
  it('ends every track on its first value with the same slope, whole turns kept', () => {
    const p0 = withTracks(
      basicProject(),
      track('iterators[0].pre.offset.x', [[0, 0.5], [2, 0.9], [4.5, 0.2]]),
      track('camera.rotate', [[0, 15, 'linear'], [6, 700]]),
      track('camera.sensor_width', [[1, 4], [3, 2], [6, 3]], { log: true }),
      track('iterators[1].pre.offset.y', [[0, 0.2]], { modifiers: [mod('osc', { shape: 'sine', rate: 0.37, unit: 'hz', amp: 0.1, phase: 0, env: null }), mod('noise', { seed: 4, rate: 0.9, amp: 0.05 })] }),
    );
    const { project: p, changed } = makeLoop(p0);
    expect(changed).toBe(4);
    expect(p.loop).toEqual({ on: true, start: 0, end: 6 });
    const d = 1e-4;
    for (const ch of ['iterators[0].pre.offset.x', 'camera.sensor_width', 'iterators[1].pre.offset.y']) {
      expect(val(p, ch, 6)).toBeCloseTo(val(p, ch, 0), 9);
      const slope0 = (val(p, ch, d) - val(p, ch, 0)) / d;
      const slope1 = (val(p, ch, 6) - val(p, ch, 6 - d)) / d;
      expect(Math.abs(slope1 - slope0)).toBeLessThan(2e-3 * Math.max(1, Math.abs(slope0)));
    }
    // 685 degrees of turning becomes two whole turns.
    expect(val(p, 'camera.rotate', 6) - val(p, 'camera.rotate', 0)).toBeCloseTo(720, 9);
    // A second pass has nothing left to do.
    expect(makeLoop(p).changed).toBe(0);
    // And the result exports.
    expect(exportProject(p).ok).toBe(true);
  });
});
