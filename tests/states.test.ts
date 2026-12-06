/** Morph between flames (spec 4.4, acceptance 9): what fits, what is repaired, what is refused and why. */
import { describe, expect, it } from 'vitest';
import { openFlame } from '../src/core/chaos';
import { exportProject } from '../src/core/checks';
import { channelValue, makeCtx } from '../src/core/eval';
import { evalPrepared, prepared } from '../src/core/law';
import { newProject, updateBase } from '../src/core/project';
import { BASE_STATE, addState, makeCompatible, refitStates, removeState, removeStateKey, setStateKey, updateStateKey } from '../src/core/states';
import { SynthFlame, synthChaos } from '../src/core/synth';
import { basicFlame, track, withTracks } from './helpers/flames';

const project = (f: SynthFlame) => { const p = newProject(synthChaos(f)); return { ...p, settings: { ...p.settings, length: 6, fps: 30 } }; };
const val = (p: ReturnType<typeof project>, ch: string, t: number) => channelValue(makeCtx(p), ch, t);

/** The same structure as basicFlame, other values. */
function otherValues(): SynthFlame {
  const f = basicFlame();
  f.name = 'second';
  f.camera = { pos: [0.4, 0.1], rotate: 350, sensorWidth: 1 };
  f.iterators[0].pre = { xa: 40, xl: 1.2, ya: 130, yl: 0.3, offset: [-0.2, 0.6] };
  f.iterators[0].sum = [{ name: 'linear', params: { linear: 0.1 } }, { name: 'spherical', params: { spherical: 0.9 } }];
  f.iterators[1].sum = [{ name: 'julian', params: { julian: 0.5, julian_power: 3, julian_dist: 1 } }];
  return f;
}

describe('states that fit', () => {
  it('two flames with the same parts morph: each key shows its state, and the way between follows the rules', () => {
    const a = synthChaos(basicFlame());
    const b = synthChaos(otherValues());
    const made = makeCompatible(a, 0, b, 0);
    expect(made.report.ok).toBe(true);
    expect(made.report.repairs).toEqual([]);
    // Nothing needed repair: both files are untouched.
    expect(made.base).toBe(a);
    expect(made.state).toBe(b);

    const { project: p, report } = addState(project(basicFlame()), b, 0, 'Second');
    expect(report.ok).toBe(true);
    expect(p.states.length).toBe(1);
    expect(p.stateKeys.map((k) => [k.t, k.state === BASE_STATE])).toEqual([[0, true], [6, false]]);
    // The ends are the two flames.
    expect(val(p, 'iterators[0].pre.offset.x', 0)).toBeCloseTo(0.5, 9);
    expect(val(p, 'iterators[0].pre.offset.x', 6)).toBeCloseTo(-0.2, 9);
    expect(val(p, 'iterators[1].transforms[0].params.julian_power', 6)).toBeCloseTo(3, 9);
    expect(val(p, 'iterators[0].transforms[1].params.spherical', 6)).toBeCloseTo(0.9, 9);
    // Halfway (a smooth key pair is halfway at the middle): offsets go straight, lengths and zoom in ratios, angles the short way.
    expect(val(p, 'iterators[0].pre.offset.x', 3)).toBeCloseTo(0.15, 9);
    expect(val(p, 'iterators[0].pre.x_axis_length', 3)).toBeCloseTo(Math.sqrt(0.6 * 1.2), 9);
    expect(val(p, 'camera.sensor_width', 3)).toBeCloseTo(2, 9);
    // 15 degrees to 350 degrees is 25 degrees backwards, not 335 forwards.
    expect(val(p, 'camera.rotate', 3)).toBeCloseTo(2.5, 9);
    expect(val(p, 'camera.rotate', 6)).toBeCloseTo(-10, 9);
    // What both flames agree on does not move.
    expect(val(p, 'iterators[2].pre.x_axis_length', 3)).toBeCloseTo(0.4, 9);
  });

  it('exports: Chaotica computes the morph from the written curves on every frame', () => {
    const { project: p } = addState(project(basicFlame()), synthChaos(otherValues()), 0, 'Second');
    const r = exportProject(p);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const c of r.built!.report.curves) expect(c.maxErr).toBeLessThanOrEqual(c.tolerance);
    const out = openFlame(r.text!, 0);
    const ctx = makeCtx(p);
    let checked = 0;
    for (const param of out.params) {
      if (!param.curve) continue;
      const law = prepared(param.curve);
      const comps = param.kind === 'vec2' ? ['.x', '.y'] : [''];
      comps.forEach((suffix, j) => {
        const lo = channelValue(ctx, param.path + suffix, 0);
        const hi = channelValue(ctx, param.path + suffix, 6);
        const tol = Math.max(1e-6, Math.abs(hi - lo) * 0.01);
        for (let f = 0; f <= 180; f++) expect(Math.abs(evalPrepared(law, f / 30, j) - channelValue(ctx, param.path + suffix, f / 30))).toBeLessThanOrEqual(tol);
      });
      checked++;
    }
    expect(checked).toBeGreaterThan(8);
    // What does not move stays a plain value.
    expect(out.byPath.get('iterators[2].pre.x_axis_length')!.curve).toBeNull();
  });

  it('ordinary tracks ride on top of the morph', () => {
    const { project: p0 } = addState(project(basicFlame()), synthChaos(otherValues()), 0, 'Second');
    const p = withTracks(p0, track('iterators[0].pre.offset.x', [[0, 0.5], [6, 0.9]], {}));
    // The track adds its change from the first flame's value (0.5): +0.4 at the end.
    expect(val(p, 'iterators[0].pre.offset.x', 6)).toBeCloseTo(-0.2 + 0.4, 9);
  });
});

describe('states that need repair', () => {
  it('a flame with fewer iterators gets the missing ones at base weight 0', () => {
    const two = basicFlame();
    two.iterators = two.iterators.slice(0, 2);
    const three = otherValues();
    const src = synthChaos(two);
    const { project: p, report } = addState(project(two), synthChaos(three), 0, 'Three');
    expect(report.ok).toBe(true);
    expect(report.repairs.join(' ')).toMatch(/iterator 3 was added to the first flame with base weight 0/);
    const base = openFlame(p.source, 0);
    expect(base.iterators.length).toBe(3);
    expect(base.byPath.get('iterators[2].weights.base')!.value[0]).toBe(0);
    // Every row has a weight to the new iterator.
    expect(base.iterators.map((it) => it.toCount)).toEqual([3, 3, 3]);
    // Everything the first flame had is where it was, with its values.
    const before = openFlame(src, 0);
    for (const q of before.params) expect(base.byPath.get(q.path)!.value).toEqual(q.value);
    // The new iterator fades in.
    expect(val(p, 'iterators[2].weights.base', 0)).toBe(0);
    expect(val(p, 'iterators[2].weights.base', 6)).toBeCloseTo(1, 9);
    expect(exportProject(p).ok).toBe(true);

    // The other way round: the state is the short one.
    const back = addState(project(three), src, 0, 'Two');
    expect(back.report.ok).toBe(true);
    expect(back.project.source).toBe(synthChaos(three));
    expect(openFlame(back.project.states[0].source, 0).iterators.length).toBe(3);
    expect(val(back.project, 'iterators[2].weights.base', 6)).toBe(0);
  });

  it('a variation only one flame sums is added to the other at weight 0', () => {
    const a = basicFlame();
    const b = otherValues();
    b.iterators[0].sum = [{ name: 'julian', params: { julian: 0.8, julian_power: 4, julian_dist: 1 } }, { name: 'linear', params: { linear: 0.2 } }];
    const { project: p, report } = addState(project(a), synthChaos(b), 0, 'B');
    expect(report.ok).toBe(true);
    expect(report.repairs.length).toBe(2);
    const base = openFlame(p.source, 0);
    const state = openFlame(p.states[0].source, 0);
    const order = (f: typeof base) => f.iterators[0].transform!.lists.transforms.items.map((v) => v.name);
    // The first flame keeps its order and gains julian; the state is put in the same order.
    expect(order(base)).toEqual(['linear', 'spherical', 'julian']);
    expect(order(state)).toEqual(['linear', 'spherical', 'julian']);
    expect(base.byPath.get('iterators[0].transforms[2].params.julian')!.value[0]).toBe(0);
    expect(base.byPath.get('iterators[0].transforms[2].params.julian_power')!.value[0]).toBe(4);
    expect(state.byPath.get('iterators[0].transforms[1].params.spherical')!.value[0]).toBe(0);
    expect(state.byPath.get('iterators[0].transforms[0].params.linear')!.value[0]).toBe(0.2);
    // Spherical fades out while julian fades in.
    expect(val(p, 'iterators[0].transforms[1].params.spherical', 0)).toBeCloseTo(0.3, 9);
    expect(val(p, 'iterators[0].transforms[1].params.spherical', 6)).toBe(0);
    expect(val(p, 'iterators[0].transforms[2].params.julian', 0)).toBe(0);
    expect(val(p, 'iterators[0].transforms[2].params.julian', 6)).toBeCloseTo(0.8, 9);
  });

  it('a third state that changes the first flame is fitted to the states already there', () => {
    const b = otherValues();
    const c = otherValues();
    c.iterators[2].sum = [{ name: 'linear' }, { name: 'spherical', params: { spherical: 0.5 } }];
    const one = addState(project(basicFlame()), synthChaos(b), 0, 'B').project;
    const two = addState(one, synthChaos(c), 0, 'C');
    expect(two.report.ok).toBe(true);
    const count = (src: string) => openFlame(src, 0).iterators[2].transform!.lists.transforms.items.length;
    expect(count(two.project.source)).toBe(2);
    expect(two.project.states.map((s) => count(s.source))).toEqual([2, 2]);
    // The keys of the first morph are kept.
    expect(two.project.stateKeys.length).toBe(2);
  });

  it('an affine only one flame has is added at rest to the other', () => {
    const b = otherValues();
    b.iterators[0].post = { xa: 20, xl: 1.5, ya: 110, yl: 1.5, offset: [0.3, 0] };
    const { project: p, report } = addState(project(basicFlame()), synthChaos(b), 0, 'B');
    expect(report.ok).toBe(true);
    expect(val(p, 'iterators[0].post.x_axis_length', 0)).toBe(1);
    expect(val(p, 'iterators[0].post.y_axis_angle', 0)).toBe(90);
    expect(val(p, 'iterators[0].post.offset.x', 0)).toBe(0);
    expect(val(p, 'iterators[0].post.x_axis_length', 6)).toBeCloseTo(1.5, 9);
  });
});

describe('states that are refused', () => {
  it('a different chain is refused, with the reason', () => {
    const b = otherValues();
    b.iterators[1].preChain = [{ name: 'swirl' }];
    const p0 = project(basicFlame());
    const { project: p, report } = addState(p0, synthChaos(b), 0, 'B');
    expect(report.ok).toBe(false);
    expect(p).toBe(p0);
    expect(report.refusal).toMatch(/Iterator 2: the pre transform chain differs \(sinusoidal in the first flame, swirl in the new state\)/);
    expect(report.refusal).toMatch(/cannot be faded in or out/);
    // A chain one flame lacks altogether is the same case.
    const c = otherValues();
    c.iterators[2].postChain = [];
    expect(addState(p0, synthChaos(c), 0, 'C').report.refusal).toMatch(/Iterator 3: the post transform chain differs \(swirl in the first flame, nothing in the new state\)/);
    expect(addState(p0, 'not a flame', 0, 'D').report.ok).toBe(false);
  });
});

describe('state keys', () => {
  it('set, move, change and remove', () => {
    let { project: p } = addState(project(basicFlame()), synthChaos(otherValues()), 0, 'B');
    const id = p.states[0].id;
    p = setStateKey(p, 2, id);
    expect(p.stateKeys.map((k) => k.t)).toEqual([0, 2, 6]);
    // From 2 s on the picture is the second flame.
    expect(val(p, 'iterators[0].pre.offset.x', 2)).toBeCloseTo(-0.2, 9);
    expect(val(p, 'iterators[0].pre.offset.x', 4)).toBeCloseTo(-0.2, 9);
    p = setStateKey(p, 2, BASE_STATE);
    expect(p.stateKeys.length).toBe(3);
    expect(val(p, 'iterators[0].pre.offset.x', 2)).toBeCloseTo(0.5, 9);
    p = updateStateKey(p, p.stateKeys[1].id, { t: 99, interp: 'linear' });
    expect(p.stateKeys.map((k) => k.t)).toEqual([0, 6, 6]);
    p = removeStateKey(p, p.stateKeys[2].id);
    expect(p.stateKeys.length).toBe(2);
    const gone = removeState(p, id);
    expect(gone.states).toEqual([]);
    expect(gone.stateKeys).toEqual([]);
    expect(val(gone, 'iterators[0].pre.offset.x', 6)).toBeCloseTo(0.5, 9);
  });
});

describe('update base with states', () => {
  it('a new version of the first flame gets the repairs again, so the state still shows at its key', () => {
    const second = otherValues();
    second.iterators[0].sum = [{ name: 'linear', params: { linear: 0.1 } }, { name: 'spherical', params: { spherical: 0.9 } }, { name: 'swirl', params: { swirl: 0.3 } }];
    const { project: p } = addState(project(basicFlame()), synthChaos(second), 0, 'Second');
    const ch = 'iterators[0].transforms[2].params.swirl';
    // The first flame gained "swirl" at weight 0, and the state has it at 0.3 at its key.
    expect(val(p, ch, 0)).toBe(0);
    expect(val(p, ch, 6)).toBeCloseTo(0.3, 9);

    // The artist edits the flame in Chaotica (another camera) and updates the base: the raw file has no swirl.
    const edited = basicFlame();
    edited.camera = { ...edited.camera, sensorWidth: 3 };
    const updated = updateBase(p, synthChaos(edited)).project;
    const fit = refitStates(updated);
    expect(fit.ok).toBe(true);
    if (!fit.ok) return;
    expect(val(fit.project, ch, 0)).toBe(0);
    expect(val(fit.project, ch, 6)).toBeCloseTo(0.3, 9);
    expect(val(fit.project, 'camera.sensor_width', 0)).toBe(3);
  });

  it('a new version whose chain differs from a state is refused with the state and the reason', () => {
    const { project: p } = addState(project(basicFlame()), synthChaos(otherValues()), 0, 'Second');
    const edited = basicFlame();
    edited.iterators[0].preChain = [{ name: 'swirl' }];
    const fit = refitStates(updateBase(p, synthChaos(edited)).project);
    expect(fit.ok).toBe(false);
    if (fit.ok) return;
    expect(fit.state).toBe('Second');
    expect(fit.reason).toMatch(/pre transform chain differs/);
  });
});
