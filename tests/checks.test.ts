/** Acceptance 5: each row of spec section 6 has a file that triggers it and one that does not. */
import { describe, expect, it } from 'vitest';
import { LegacyFileError, openFlame } from '../src/core/chaos';
import { CheckInputs, LibraryInfo, Problem, exportProject, runChecks } from '../src/core/checks';
import { compile } from '../src/core/compile';
import { makeCtx } from '../src/core/eval';
import { applyFix } from '../src/core/fixes';
import { Project, newProject } from '../src/core/project';
import { SynthCurve, synthChaos } from '../src/core/synth';
import { basicFlame, basicProject, track, withTracks } from './helpers/flames';

const run = (p: Project, inputs: CheckInputs = {}) => runChecks(makeCtx(p), inputs);
const has = (ps: Problem[], check: number, level?: string) => ps.some((x) => x.check === check && (!level || x.level === level));
const spin = track('camera.rotate', [[0, 0, 'linear'], [6, 90, 'linear']]);
const animated = () => withTracks(basicProject(), spin);
const bigCurve = (knots: number): SynthCurve => ({ knots: Array.from({ length: knots }, (_, i) => i * 0.001), values: Array.from({ length: knots }, (_, i) => Math.sin(i)) });
const lib = (over: Partial<LibraryInfo> = {}): LibraryInfo => ({ connected: true, has: () => true, isUser: () => false, userFile: () => undefined, dividesByWeight: () => false, ...over });

describe('checks', () => {
  it('a clean animated project has no problems and exports', () => {
    expect(run(animated())).toEqual([]);
    expect(exportProject(animated()).ok).toBe(true);
  });

  it('1 and 2: curve data over the limit, over the budget', () => {
    const over = newProject(synthChaos(basicFlame({ anim: { length: 20, fps: 30 }, camera: { rotate: bigCurve(9000), sensorWidth: 4 }, iterators: [{ pre: { xa: bigCurve(8000) } }] })));
    const ps = run(over);
    expect(has(ps, 1, 'error')).toBe(true);
    expect(ps.find((x) => x.check === 1)!.list!.length).toBe(2);
    expect(exportProject(over).ok).toBe(false);
    const near = newProject(synthChaos(basicFlame({ anim: { length: 20, fps: 30 }, camera: { rotate: bigCurve(15_700), sensorWidth: 4 } })));
    const pn = run(near);
    expect(has(pn, 2, 'warning')).toBe(true);
    expect(has(pn, 1)).toBe(false);
    expect(exportProject(near).ok).toBe(true);
    expect(has(run(animated()), 1) || has(run(animated()), 2)).toBe(false);
  });

  it('3: an imaging value with a curve; freezing it fixes the file', () => {
    const src = synthChaos(basicFlame({ anim: { length: 6, fps: 30 }, imaging: { brightness: { knots: [0, 6], values: [2, 8] } } }));
    const p = newProject(src);
    const ps = run(p);
    const pr = ps.find((x) => x.check === 3)!;
    expect(pr.level).toBe('error');
    expect(exportProject(p).ok).toBe(false);
    const fixed = applyFix(p, pr.fixes[0].action, 3).project;
    expect(has(run(fixed), 3)).toBe(false);
    const out = exportProject(fixed);
    expect(out.ok).toBe(true);
    const b = openFlame(out.text!).byPath.get('imaging.brightness')!;
    expect(b.curve).toBeNull();
    expect(b.value[0]).toBeCloseTo(5, 9);
    expect(has(run(animated()), 3)).toBe(false);
  });

  it('4: length not a whole number of seconds', () => {
    const p = withTracks(newProject(synthChaos(basicFlame({ anim: { length: 58.6, fps: 10 } }))), track('camera.rotate', [[0, 0, 'linear'], [50, 90, 'linear']]));
    const pr = run(p).find((x) => x.check === 4)!;
    expect(pr.level).toBe('error');
    const fixed = applyFix(p, pr.fixes[0].action).project;
    expect(fixed.settings.length).toBe(59);
    expect(has(run(fixed), 4)).toBe(false);
  });

  it('5: short or slow animations', () => {
    const short = withTracks(basicProject({}, { length: 2 }), track('camera.rotate', [[0, 0, 'linear'], [2, 90, 'linear']]));
    expect(has(run(short), 5, 'warning')).toBe(true);
    const slow = withTracks(basicProject({}, { fps: 4 }), spin);
    expect(has(run(slow), 5, 'warning')).toBe(true);
    const dead = withTracks(basicProject({}, { fps: 0.5 }), spin);
    const pr = run(dead).find((x) => x.check === 5)!;
    expect(pr.level).toBe('error');
    const fixed = applyFix(dead, pr.fixes[0].action).project;
    expect(fixed.settings.fps).toBe(5);
    expect(has(run(fixed), 5)).toBe(false);
    expect(has(run(animated()), 5)).toBe(false);
  });

  it('6: a variation in a chain reaches weight 0', () => {
    const ch = 'iterators[1].pre_transforms[0].params.sinusoidal';
    const fading = withTracks(basicProject(), track(ch, [[0, 1, 'linear'], [3, 0, 'linear'], [6, 1]]));
    const pr = run(fading).find((x) => x.check === 6)!;
    expect(pr.level).toBe('error');
    expect(pr.path).toBe(ch);
    expect(pr.time).toBeCloseTo(3, 1);
    expect(exportProject(fading).ok).toBe(false);
    // clamp above 0
    const clamped = applyFix(fading, pr.fixes.find((f) => f.action.type === 'clamp')!.action).project;
    expect(has(run(clamped), 6)).toBe(false);
    expect(exportProject(clamped).ok).toBe(true);
    // move to the summed list: the track follows, and it is no longer a chain
    const moved = applyFix(fading, pr.fixes.find((f) => f.action.type === 'moveToSum')!.action).project;
    const f2 = openFlame(moved.source);
    expect(f2.iterators[1].transform!.lists.pre_transforms.items.length).toBe(0);
    expect(f2.iterators[1].transform!.lists.transforms.items.map((v) => v.name)).toEqual(['julian', 'sinusoidal']);
    expect(moved.tracks.some((t) => t.channel === 'iterators[1].transforms[1].params.sinusoidal')).toBe(true);
    expect(has(run(moved), 6)).toBe(false);
    // a static 0 in a chain
    const flat = basicFlame();
    flat.iterators[2].postChain = [{ name: 'swirl', params: { swirl: 0 } }];
    expect(has(run(newProject(synthChaos(flat))), 6, 'error')).toBe(true);
    // not triggered: stays above 0; or reaches 0 in the summed list
    expect(has(run(withTracks(basicProject(), track(ch, [[0, 1, 'linear'], [3, 0.2, 'linear']]))), 6)).toBe(false);
    expect(has(run(withTracks(basicProject(), track('iterators[0].transforms[1].params.spherical', [[0, 1, 'linear'], [3, 0, 'linear']]))), 6)).toBe(false);
  });

  it('7: a summed user transform, or one that divides by its weight, reaches 0', () => {
    const p = withTracks(basicProject(), track('iterators[0].transforms[1].params.spherical', [[0, 1, 'linear'], [3, 0, 'linear']]));
    expect(has(run(p, { library: lib({ isUser: (n) => n === 'spherical' }) }), 7, 'warning')).toBe(true);
    expect(has(run(p, { library: lib({ dividesByWeight: (n) => n === 'spherical' }) }), 7, 'warning')).toBe(true);
    expect(has(run(p, { library: lib() }), 7)).toBe(false);
    expect(has(run(animated(), { library: lib({ isUser: () => true }) }), 7)).toBe(false);
  });

  it('8: the exported curve leaves the allowed range', () => {
    const zoom = withTracks(basicProject(), track('camera.sensor_width', [[0, 2, 'linear'], [6, -1, 'linear']]));
    const pz = run(zoom).find((x) => x.check === 8)!;
    expect(pz.level).toBe('error');
    expect(has(run(applyFix(zoom, pz.fixes[0].action).project), 8)).toBe(false);
    const weights = withTracks(basicProject(), ...[0, 1, 2].map((i) => track(`iterators[${i}].weights.base`, [[0, 1, 'linear'], [3, 0, 'linear'], [6, 1]])));
    expect(run(weights).some((x) => x.check === 8 && x.title === 'All base weights are 0')).toBe(true);
    // a dip below 0 where the keys never are: shown with a compiled curve that overshoots
    const ch = 'iterators[0].transforms[1].params.spherical';
    const fade = withTracks(basicProject(), track(ch, [[0, 0, 'hold'], [3, 0, 'linear'], [4, 1]]));
    const ctx = makeCtx(fade);
    const compiled = compile(ctx);
    expect(has(runChecks(ctx, { compiled }), 8)).toBe(false);
    const c = compiled.byPath.get(ch)!;
    const dipped = { ...compiled, byPath: new Map(compiled.byPath), params: compiled.params.map((x) => (x === c ? { ...c, min: [-0.004], minAt: [2.98] } : x)) };
    const pd = runChecks(ctx, { compiled: dipped }).find((x) => x.check === 8)!;
    expect(pd.level).toBe('error');
    expect(pd.time).toBe(2.98);
    expect(pd.fixes.map((f) => f.action.type)).toEqual(['clamp', 'tolerance']);
    expect(has(run(animated()), 8)).toBe(false);
  });

  it('9: palette table not 256 entries; resampling fixes it', () => {
    const p = newProject(synthChaos(basicFlame({ paletteEntries: 255 })));
    const pr = run(p).find((x) => x.check === 9)!;
    expect(pr.level).toBe('error');
    expect(exportProject(p).ok).toBe(false);
    const fixed = applyFix(p, pr.fixes[0].action).project;
    expect(openFlame(fixed.source).paletteCount).toBe(256);
    expect(has(run(fixed), 9)).toBe(false);
    expect(has(run(animated()), 9)).toBe(false);
  });

  it('10 and 11: transforms against the connected library', () => {
    const p = animated();
    const missing = run(p, { library: lib({ has: (n) => n !== 'julian' }) });
    expect(missing.filter((x) => x.check === 10).map((x) => x.title)).toEqual(['Transform "julian" is not in the connected library']);
    expect(has(run(p, { library: lib() }), 10)).toBe(false);
    expect(has(run(p, { library: null }), 10)).toBe(false);
    const user = run(p, { library: lib({ isUser: (n) => n === 'swirl', userFile: () => 'my_swirl.xml' }) });
    const pu = user.find((x) => x.check === 11)!;
    expect(pu.level).toBe('info');
    expect(pu.list).toEqual(['swirl (my_swirl.xml)']);
    expect(applyFix(p, pu.fixes[0].action).copy).toBe('my_swirl.xml');
    expect(has(run(p, { library: lib() }), 11)).toBe(false);
  });

  it('12 and 13: efficiency', () => {
    const p = withTracks(basicProject(), track('camera.sensor_width', [[0, 4, 'linear'], [6, 0.5, 'linear']]));
    const low = run(p, { efficiency: [{ t: 0, eff: 40, nan: false, zoomOut: 1 }, { t: 6, eff: 2, nan: false, zoomOut: 1.8 }] });
    const pl = low.find((x) => x.check === 12)!;
    expect(pl.level).toBe('warning');
    expect(pl.time).toBe(6);
    const fixed = applyFix(p, pl.fixes[0].action).project;
    expect(fixed.tracks.find((t) => t.channel === 'camera.sensor_width')!.keys.find((k) => k.t === 6)!.v).toBeCloseTo(0.9, 9);
    const dead = run(p, { efficiency: [{ t: 2, eff: 0, nan: false, zoomOut: Infinity }] });
    const pdead = dead.find((x) => x.check === 13)!;
    expect(pdead.level).toBe('error');
    expect(exportProject(p, { efficiency: [{ t: 2, eff: 0, nan: false, zoomOut: Infinity }] }).ok).toBe(false);
    expect(exportProject(p, { efficiency: [{ t: 2, eff: 0, nan: false, zoomOut: Infinity }], force: true }).ok).toBe(true);
    expect(has(run(p, { efficiency: [{ t: 2, eff: 1, nan: true, zoomOut: 1 }] }), 13, 'error')).toBe(true);
    const fine = run(p, { efficiency: [{ t: 0, eff: 40, nan: false, zoomOut: 1 }] });
    expect(has(fine, 12) || has(fine, 13)).toBe(false);
    // the threshold is a setting
    expect(has(run({ ...p, settings: { ...p.settings, efficiencyThreshold: 50 } }, { efficiency: [{ t: 0, eff: 40, nan: false, zoomOut: 1.2 }] }), 12)).toBe(true);
  });

  it('14: exposure longer than a frame', () => {
    const p = withTracks(basicProject({}, { exposureTime: 0.05 }), spin);
    const pr = run(p).find((x) => x.check === 14)!;
    expect(pr.level).toBe('warning');
    const fixed = applyFix(p, pr.fixes[0].action).project;
    expect(fixed.settings.exposureTime).toBeCloseTo(1 / 30, 12);
    expect(has(run(fixed), 14)).toBe(false);
  });

  it('15: licence tiers, only when asked', () => {
    const long = withTracks(basicProject({}, { length: 45 }), spin);
    expect(has(run(long), 15)).toBe(false);
    expect(has(run({ ...long, settings: { ...long.settings, licenceTier: 'free' } }), 15, 'info')).toBe(true);
    expect(has(run({ ...long, settings: { ...long.settings, licenceTier: 'hd' } }), 15)).toBe(false);
    expect(has(run({ ...long, settings: { ...long.settings, licenceTier: 'hd', imageWidth: 1920, imageHeight: 1080 } }), 15)).toBe(true);
    expect(has(run({ ...long, settings: { ...long.settings, licenceTier: 'studio', imageWidth: 4096, imageHeight: 4096 } }), 15)).toBe(false);
  });

  it('16: non-zero tension or wrap is evaluated with an unverified model; baking removes the notice', () => {
    const tens = newProject(synthChaos(basicFlame({ anim: { length: 6, fps: 30 }, camera: { rotate: { knots: [0, 2, 6], values: [0, 50, 20], back: [0, 0, 0], forw: [0, 1, 0] }, sensorWidth: 4 } })));
    const pr = run(tens).find((x) => x.check === 16)!;
    expect(pr.level).toBe('info');
    const baked = applyFix(tens, pr.fixes[0].action).project;
    expect(baked.tracks.find((t) => t.channel === 'camera.rotate')!.native).toBeNull();
    expect(has(run(baked), 16)).toBe(false);
    const wrap = newProject(synthChaos(basicFlame({ anim: { length: 6, fps: 30, wrap: true }, camera: { rotate: { knots: [0, 2, 5], values: [0, 50, 20] }, sensorWidth: 4 } })));
    expect(run(wrap).find((x) => x.check === 16)!.title).toMatch(/Wrap animation/);
    const plain = newProject(synthChaos(basicFlame({ anim: { length: 6, fps: 30 }, camera: { rotate: { knots: [0, 2, 6], values: [0, 50, 20] }, sensorWidth: 4 } })));
    expect(has(run(plain), 16)).toBe(false);
  });

  it('17: time_scale not 1, several IFS, unknown nodes are passed through and said so', () => {
    const src = synthChaos(basicFlame());
    const ts = src.replace('<real name="time_scale">1</real>', '<real name="time_scale">2</real>');
    expect(run(newProject(ts)).find((x) => x.check === 17)!.list!.join(' ')).toMatch(/time_scale/);
    const ifs = src.slice(src.indexOf('<IFS'), src.indexOf('</IFS>') + 6);
    const two = src.replace('</IFS>', `</IFS>\r\n\t${ifs.replace('name="test"', 'name="second"')}`);
    const p2 = newProject(two, 1);
    expect(p2.name).toBe('second');
    expect(run(p2).find((x) => x.check === 17)!.list!.join(' ')).toMatch(/2 IFS/);
    const unk = src.replace('<camera ', '<mystery name="x"><real name="y">1</real></mystery>\r\n\t\t<camera ');
    expect(run(newProject(unk)).find((x) => x.check === 17)!.list!.join(' ')).toMatch(/mystery/);
    expect(exportProject(withTracks(newProject(unk), spin)).text).toContain('<mystery name="x"><real name="y">1</real></mystery>');
    expect(has(run(newProject(src)), 17)).toBe(false);
  });

  it('18: a legacy flam3_IFS file is refused on open', () => {
    const legacy = '<?xml version="1.0"?>\n<world name="w">\n<flam3_IFS name="old"><camera><real name="scale">1</real></camera></flam3_IFS>\n</world>\n';
    expect(() => newProject(legacy)).toThrow(LegacyFileError);
    expect(() => newProject(legacy)).toThrow(/save it again/);
    expect(() => newProject(synthChaos(basicFlame()))).not.toThrow();
  });

  it('19: a track whose parameter is missing', () => {
    const p = animated();
    const ghost = { ...p, tracks: [...p.tracks, { ...track('iterators[7].pre.x_axis_angle', [[0, 0], [1, 1]]), missing: true }] };
    const pr = run(ghost).find((x) => x.check === 19)!;
    expect(pr.level).toBe('warning');
    expect(exportProject(ghost).ok).toBe(true);
    const fixed = applyFix(ghost, pr.fixes.find((f) => f.action.type === 'deleteTrack')!.action).project;
    expect(has(run(fixed), 19)).toBe(false);
  });

  it('problems are sorted errors first and an unanimated still raises nothing about timing', () => {
    const p = { ...basicProject({}, { length: 2.5, fps: 0.5, exposureTime: 9 }) };
    expect(run(p)).toEqual([]);
    const ps = run(withTracks(p, track('camera.rotate', [[0, 0, 'linear'], [2, 90, 'linear']])));
    expect(ps.map((x) => x.level)).toEqual([...ps.map((x) => x.level)].sort((a, b) => ['error', 'warning', 'info'].indexOf(a) - ['error', 'warning', 'info'].indexOf(b)));
    expect(ps.map((x) => x.check)).toEqual(expect.arrayContaining([4, 5, 14]));
  });
});
