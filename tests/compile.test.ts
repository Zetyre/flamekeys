/** Acceptance 3: the exported curve, evaluated by Chaotica's law, is within tolerance of the track on every frame. */
import { describe, expect, it } from 'vitest';
import { openFlame } from '../src/core/chaos';
import { exportProject } from '../src/core/checks';
import { BUDGET, HARD_LIMIT, SUB_STEPS, compile, sampleTimes } from '../src/core/compile';
import { channelValue, encodeBand, makeCtx } from '../src/core/eval';
import { evalCurve, evalPrepared, prepare } from '../src/core/law';
import { Project } from '../src/core/project';
import { mulberry32 } from '../src/core/rng';
import { ALL_INTERPS, Extrap, Interp, Key, Modifier, Track, newId } from '../src/core/tracks';
import { basicProject, mod, track, withTracks } from './helpers/flames';

const CHANNELS = [
  'camera.rotate', 'camera.sensor_width', 'camera.pos.x', 'camera.pos.y',
  'iterators[0].pre.x_axis_angle', 'iterators[0].pre.x_axis_length', 'iterators[0].pre.offset.x', 'iterators[0].pre.offset.y',
  'iterators[1].transforms[0].params.julian_power', 'iterators[0].transforms[1].params.spherical',
  'iterators[1].shader.palette_index', 'iterators[2].shader.blend_speed', 'iterators[2].weights.base', 'iterators[0].weights.to[1]',
  'iterators[1].post.offset.x',
];
const EXTRAPS: Extrap[] = ['hold', 'slope', 'loop', 'pingpong'];
const zeros = (n: number) => new Array(n).fill(0);

function randomTrack(seed: number, channel: string, length: number): { track: Track; used: Set<string> } {
  const r = mulberry32(seed);
  const used = new Set<string>();
  const positive = channel.includes('sensor_width') || channel.includes('length');
  const n = 2 + Math.floor(r() * 9);
  const ks: Key[] = [];
  let t = r() * 1.5;
  for (let i = 0; i < n; i++) {
    // Cycle through every interpolation so that 200 tracks cover them all many times.
    const interp: Interp = ALL_INTERPS[(seed * 7 + i * 3 + Math.floor(r() * 3)) % ALL_INTERPS.length];
    used.add(interp);
    const v = positive ? 0.2 + r() * 3 : (r() * 2 - 1) * (channel.includes('angle') || channel.includes('rotate') ? 180 : 1.5);
    const k: Key = { id: newId(), t, v, interp };
    if (interp === 'bezier' && r() < 0.7) { k.ho = [0.05 + r() * 0.6, (r() * 2 - 1) * 0.8]; k.hi = [-(0.05 + r() * 0.6), (r() * 2 - 1) * 0.8]; }
    ks.push(k);
    t += 0.07 + r() * (length / n) * 1.3;
  }
  const mods: Modifier[] = [];
  const pick = Math.floor(r() * 8);
  if (pick === 1 || pick === 5) { mods.push(mod('osc', { shape: (['sine', 'triangle', 'saw', 'square'] as const)[Math.floor(r() * 4)], rate: 0.2 + r() * 2, unit: r() < 0.5 ? 'hz' : 'beats', amp: positive ? 0.05 : 0.3, phase: r() })); used.add('osc'); }
  if (pick === 2 || pick === 5) { mods.push(mod('noise', { seed: seed * 3, rate: 0.5 + r() * 4, amp: positive ? 0.05 : 0.4 })); used.add('noise'); }
  if (pick === 3) { mods.push(mod('audio', { band: (['low', 'mid', 'high', 'full'] as const)[Math.floor(r() * 4)], attack: 0.01, release: 0.2, amount: positive ? 0.1 : 0.5 })); used.add('audio'); }
  if (pick === 4) { mods.push(mod('clamp', { min: positive ? 0.5 : -0.5, max: positive ? 2 : 0.5 })); used.add('clamp'); }
  if (pick === 5) { mods.push(mod('loopable', {})); used.add('loopable'); }
  if (pick === 6) { mods.push(mod('link', { source: 'iterators[2].pre.offset.y', factor: positive ? 0.1 : 1.5, offset: positive ? 1 : 0.2 })); used.add('link'); }
  return {
    used,
    track: { id: newId('t'), channel, keys: ks, pre: EXTRAPS[Math.floor(r() * 4)], post: EXTRAPS[Math.floor(r() * 4)], modifiers: mods, log: channel.includes('sensor_width') && r() < 0.7 ? true : undefined },
  };
}

function fakeAudio(): Project['audio'] {
  const rate = 100;
  const n = 8 * rate;
  const band = (f: number) => encodeBand(Uint8Array.from({ length: n }, (_, i) => Math.round(127 + 127 * Math.sin(i * f) * Math.sin(i * 0.011))));
  return { name: 'fake.wav', duration: 8, rate, bands: { low: band(0.3), mid: band(0.11), high: band(0.7), full: band(0.05) } };
}

describe('compiler', () => {
  it('200 random tracks: within tolerance on every frame, by the law', () => {
    const covered = new Set<string>();
    let curves = 0;
    let worstRatio = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const fps = [24, 30, 60, 12.5][seed % 4];
      const length = 3 + (seed % 5);
      const channel = CHANNELS[seed % CHANNELS.length];
      const { track: tr, used } = randomTrack(seed, channel, length);
      used.forEach((u) => covered.add(u));
      const linkTarget = track('iterators[2].pre.offset.y', [[0, -0.4, 'smooth'], [length, 0.6, 'smooth']]);
      const base = basicProject({}, { length, fps, tolerance: (['normal', 'draft', 'exact'] as const)[seed % 3] });
      const project = withTracks({ ...base, audio: fakeAudio() }, tr, linkTarget);
      const ctx = makeCtx(project);
      const out = compile(ctx);
      const ts = sampleTimes(length, fps);
      expect(ts.length).toBe(Math.ceil(length * fps - 1e-9) + 1);
      for (const c of out.params) {
        if (c.mode !== 'curve') continue;
        curves++;
        // Judge independently of the compiler's own bookkeeping.
        const law = evalCurve({ knots: c.knots, values: c.values, comps: c.comps, back: zeros(c.knots.length), forw: zeros(c.knots.length) }, ts);
        const chans = c.comps === 2 ? [`${c.path}.x`, `${c.path}.y`] : [c.path];
        for (let k = 0; k < ts.length; k++) for (let j = 0; j < c.comps; j++) {
          const want = channelValue(ctx, chans[j], ts[k]);
          const e = Math.abs(law[k * c.comps + j] - want);
          expect(e, `seed ${seed} ${chans[j]} frame ${k}`).toBeLessThanOrEqual(c.eps[j] * (1 + 1e-9) + 1e-12);
          worstRatio = Math.max(worstRatio, e / c.eps[j]);
        }
        for (let i = 1; i < c.knots.length; i++) expect(c.knots[i]).toBeGreaterThan(c.knots[i - 1]);
        expect(c.knots[0]).toBe(0);
        expect(c.cost).toBe(c.knots.length * (c.comps + 3));
      }
      expect(out.totalCost).toBeLessThanOrEqual(BUDGET);
    }
    expect(curves).toBeGreaterThanOrEqual(200);
    for (const i of ALL_INTERPS) expect(covered.has(i), i).toBe(true);
    for (const m of ['osc', 'noise', 'audio', 'clamp', 'loopable', 'link']) expect(covered.has(m), m).toBe(true);
    expect(worstRatio).toBeLessThanOrEqual(1 + 1e-9);
  }, 300_000);

  it('holds do not overshoot', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const r = mulberry32(seed);
      const list: [number, number, Interp][] = [];
      let t = 0;
      while (t < 6) { list.push([t, Math.round(r() * 8) / 2, 'hold']); t += 0.2 + r() * 1.5; }
      const project = withTracks(basicProject(), track('iterators[0].transforms[1].params.spherical', list));
      const ctx = makeCtx(project);
      const c = compile(ctx).byPath.get('iterators[0].transforms[1].params.spherical')!;
      expect(c.mode).toBe('curve');
      const lo = Math.min(...list.map((k) => k[1]));
      const hi = Math.max(...list.map((k) => k[1]));
      expect(c.min[0]).toBeGreaterThanOrEqual(lo - c.eps[0]);
      expect(c.max[0]).toBeLessThanOrEqual(hi + c.eps[0]);
      // On every frame the value is the held one, not a blend.
      const p = prepare({ knots: c.knots, values: c.values, comps: 1, back: zeros(c.knots.length), forw: zeros(c.knots.length) });
      for (let f = 0; f < 180; f++) expect(Math.abs(evalPrepared(p, f / 30) - channelValue(ctx, c.path, f / 30))).toBeLessThanOrEqual(c.eps[0]);
    }
  });

  it('a fade in from 0 does not turn negative between frames', () => {
    for (const interp of ['linear', 'smooth', 'cubic-in', 'expo-out'] as Interp[]) {
      const ch = 'iterators[0].transforms[1].params.spherical';
      const project = withTracks(basicProject(), track(ch, [[0, 0, 'hold'], [2, 0, interp], [3, 1, 'hold'], [4.5, 1, interp], [5, 0]]));
      const c = compile(makeCtx(project)).byPath.get(ch)!;
      const p = prepare({ knots: c.knots, values: c.values, comps: 1, back: zeros(c.knots.length), forw: zeros(c.knots.length) });
      let min = Infinity;
      for (let k = 0; k <= 6 * 30 * 16; k++) min = Math.min(min, evalPrepared(p, k / (30 * 16)));
      expect(min, interp).toBeGreaterThanOrEqual(-c.eps[0] * 0.05);
      expect(exportProject(project).problems.filter((x) => x.check === 8)).toEqual([]);
    }
  });

  it('a constant track becomes a static value; a vec2 writes one curve for both components', () => {
    const project = withTracks(basicProject(),
      track('camera.rotate', [[1, 33]]),
      track('camera.pos.x', [[0, 0, 'linear'], [6, 1]]),
      track('iterators[0].pre.offset.y', [[0, 0.1, 'cubic-inout'], [3, 0.9]]));
    const out = compile(makeCtx(project));
    expect(out.byPath.get('camera.rotate')).toMatchObject({ mode: 'static', staticValue: [33], cost: 0 });
    const pos = out.byPath.get('camera.pos')!;
    expect(pos.comps).toBe(2);
    expect(pos.values.length).toBe(pos.knots.length * 2);
    expect(pos.values.filter((_, i) => i % 2 === 1).every((y) => y === -0.2)).toBe(true);
    const off = out.byPath.get('iterators[0].pre.offset')!;
    expect(off.values.filter((_, i) => i % 2 === 0).every((x) => x === 0.5)).toBe(true);
    const res = exportProject(project);
    expect(res.ok).toBe(true);
    const back = openFlame(res.text!);
    expect(back.byPath.get('camera.rotate')!.value).toEqual([33]);
    expect(back.byPath.get('camera.pos')!.curve!.knots).toEqual(pos.knots);
    expect(back.anim).toMatchObject({ length: 6, fps: 30, exposureTime: 0, exposureShape: 'uniform', wrap: false });
  });

  it('relaxes tolerances to fit the budget, and says so', () => {
    const tracks = Array.from({ length: 42 }, (_, i) => track(CHANNELS[i % 14 === 3 ? 4 : i % 14] + '', [], {}));
    // 14 distinct channels, heavy noise on each, long animation
    const chans = CHANNELS.filter((c) => !c.startsWith('camera.pos')).slice(0, 12);
    const heavy = chans.map((c, i) => track(c, [[0, c.includes('sensor') || c.includes('length') ? 2 : 0]], { modifiers: [mod('noise', { seed: i + 1, rate: 3, amp: 0.3 })] }));
    void tracks;
    const project = withTracks(basicProject({}, { length: 60, fps: 30 }), ...heavy);
    const out = compile(makeCtx(project));
    expect(out.relaxed.length).toBeGreaterThan(0);
    expect(out.relaxed.every((x) => x.factor > 1 && x.factor <= 4)).toBe(true);
    expect(out.totalCost).toBeLessThanOrEqual(BUDGET);
    const res = exportProject(project);
    expect(res.ok).toBe(true);
    expect(res.built!.report.relaxed.length).toBe(out.relaxed.length);
  }, 300_000);

  it('blocks a deliberately oversized project with the cost list', () => {
    const chans = CHANNELS.filter((c) => !c.startsWith('camera.pos'));
    const heavy = chans.map((c, i) => track(c, [[0, c.includes('sensor') || c.includes('length') ? 2 : 0]], { modifiers: [mod('noise', { seed: i + 1, rate: 12, amp: 0.3 })] }));
    const project = withTracks(basicProject({}, { length: 120, fps: 30 }), ...heavy);
    const out = compile(makeCtx(project));
    expect(out.totalCost).toBeGreaterThan(HARD_LIMIT);
    const res = exportProject(project);
    expect(res.ok).toBe(false);
    expect(res.text).toBeUndefined();
    const p = res.blockedBy.find((x) => x.check === 1)!;
    expect(p.level).toBe('error');
    expect(p.list!.length).toBeGreaterThan(3);
    expect(p.list![0]).toMatch(/doubles/);
  }, 300_000);

  it('sub-steps are measured between frames', () => {
    expect(SUB_STEPS).toBe(4);
    const project = withTracks(basicProject(), track('camera.rotate', [[0, 0, 'linear'], [3, 90, 'hold'], [3.5, -40, 'linear'], [6, 0]]));
    const c = compile(makeCtx(project)).byPath.get('camera.rotate')!;
    expect(c.max[0]).toBeGreaterThanOrEqual(90 - 1e-9);
    expect(c.min[0]).toBeLessThanOrEqual(-40 + 1e-9);
    expect(Math.max(...c.maxErr)).toBeLessThanOrEqual(c.eps[0]);
  });
});
