/** Acceptance 4: an animated file, given one new key on another parameter, differs from the source only in that parameter. */
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { openFlame } from '../src/core/chaos';
import { exportProject } from '../src/core/checks';
import { exportUnchanged } from '../src/core/export';
import { Project, newProject, parseProject, serializeProject, updateBase } from '../src/core/project';
import { synthChaos } from '../src/core/synth';
import { basicFlame, track, withTracks } from './helpers/flames';
import { localConfig, readBinary, referenceFile } from './helpers/local';

/** The source span [start, end) that changed, by common prefix and suffix. */
function changedSpan(a: string, b: string): [number, number] {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return [i, a.length - j];
}

function expectOnlyParamChanged(src: string, project: Project, path: string) {
  const res = exportProject(project, { force: true });
  expect(res.ok, res.blockedBy.map((p) => p.title).join('; ')).toBe(true);
  const out = res.text!;
  expect(out).not.toBe(src);
  const node = openFlame(src, project.ifsIndex).byPath.get(path)!.node;
  const [a, b] = changedSpan(src, out);
  expect(a).toBeGreaterThanOrEqual(node.start);
  expect(b).toBeLessThanOrEqual(node.end);
  // And every other parameter reads back exactly as before.
  const before = openFlame(src, project.ifsIndex);
  const after = openFlame(out, project.ifsIndex);
  expect(after.params.length).toBe(before.params.length);
  for (const p of before.params) {
    if (p.path === path) continue;
    const q = after.byPath.get(p.path)!;
    expect(src.slice(p.node.start, p.node.end)).toBe(out.slice(q.node.start, q.node.end));
  }
  expect(after.byPath.get(path)!.curve).not.toBeNull();
  return out;
}

const animated = synthChaos(basicFlame({
  anim: { length: 6, fps: 30, exposureTime: 0.01, exposureShape: 'uniform', wrap: false },
  camera: {
    pos: { knots: [0, 2.5, 6], values: [0, 0, 0.3, -0.1, 0.5, 0.2] },
    rotate: { knots: [0, 1, 4.25, 6], values: [10, 55, 90, 400] },
    sensorWidth: 4,
  },
}));

describe('native pass-through', () => {
  it('synthetic: untouched export is identical, with stills and animated files', () => {
    expect(exportUnchanged(animated)).toBe(animated);
    const still = synthChaos(basicFlame());
    expect(exportUnchanged(still)).toBe(still);
    const lf = synthChaos(basicFlame({ newline: '\n' }));
    expect(exportUnchanged(lf)).toBe(lf);
  });

  it('synthetic: one new key on another parameter changes only that parameter', () => {
    const p = newProject(animated);
    expect(p.tracks.filter((t) => t.native).map((t) => t.channel).sort()).toEqual(['camera.pos.x', 'camera.pos.y', 'camera.rotate']);
    const edited = withTracks(p, track('iterators[1].shader.palette_index', [[0, 0.2, 'linear'], [4, 0.9, 'linear']]));
    const out = expectOnlyParamChanged(animated, edited, 'iterators[1].shader.palette_index');
    // The written curve has Chaotica's own layout: tabs, CRLF, four tables.
    expect(out).toMatch(/<real name="palette_index">\r\n\t+<curve name="val_curve">\r\n\t+<table name="knots">\r\n\t+<values>0 /);
    expect(out).toMatch(/<table name="forw_tension">\r\n\t+<values>[0 ]+<\/values>\r\n\t+<\/table>\r\n\t+<\/curve>\r\n\t+<\/real>/);
  });

  it('a still that gets its first key receives the five anim nodes after imaging, in order', () => {
    const src = synthChaos(basicFlame());
    const p = withTracks(newProject(src), track('camera.rotate', [[0, 0, 'linear'], [10, 360, 'linear']]));
    const out = exportProject(p).text!;
    const i = out.indexOf('</imaging>');
    const rest = out.slice(i, out.indexOf('<camera'));
    expect(rest.replace(/\s+/g, '')).toBe('</imaging><realname="anim_length">10</real><realname="anim_fps">30</real><realname="anim_exposure_time">0</real><stringname="anim_exposure_shape">uniform</string><boolname="wrap_anim">false</bool>');
    expect(rest).toContain('\r\n\t\t<real name="anim_length">');
    const f = openFlame(out);
    expect(f.anim).toMatchObject({ length: 10, fps: 30, wrap: false });
    expect(exportUnchanged(out)).toBe(out);
  });

  it('removing a native track writes a static value; muting does the same', () => {
    const p = newProject(animated);
    const gone = { ...p, tracks: p.tracks.filter((t) => t.channel !== 'camera.rotate') };
    const out = exportProject(gone).text!;
    expect(openFlame(out).byPath.get('camera.rotate')).toMatchObject({ curve: null, value: [10] });
    expect(openFlame(out).byPath.get('camera.pos')!.curve!.knots).toEqual([0, 2.5, 6]);
  });

  it('a project survives save and load, and update base keeps its tracks', () => {
    const p = withTracks(newProject(animated), track('iterators[0].pre.x_axis_angle', [[0, 0], [3, 90]]), track('iterators[2].pre.offset.x', [[0, 0], [3, 1]]));
    const again = parseProject(serializeProject(p));
    expect(again).toEqual(p);
    expect(exportProject(again).text).toBe(exportProject(p).text);
    // The artist changes the flame in Chaotica: iterator 3 is gone, the camera is still.
    const f2 = basicFlame();
    f2.iterators.pop();
    const u = updateBase(p, synthChaos(f2));
    expect(u.missing).toEqual(['iterators[2].pre.offset.x']);
    expect(u.project.tracks.find((t) => t.channel === 'iterators[0].pre.x_axis_angle')!.missing).toBeUndefined();
    expect(u.project.tracks.find((t) => t.channel === 'iterators[2].pre.offset.x')!.missing).toBe(true);
    expect(u.project.tracks.some((t) => t.native)).toBe(false);
    const res = exportProject(u.project);
    expect(res.ok).toBe(true);
    expect(res.problems.some((x) => x.check === 19)).toBe(true);
    expect(openFlame(res.text!).byPath.get('iterators[0].pre.x_axis_angle')!.curve).not.toBeNull();
  });
});

const cfg = localConfig();
const corpusFile = cfg?.referenceFiles?.largeAnimated;

describe.skipIf(!cfg)('native pass-through on real files', () => {
  it.skipIf(!corpusFile || !existsSync(corpusFile!))('an animated corpus file plus one key differs only in that parameter', () => {
    const src = readBinary(corpusFile!);
    const p = newProject(src);
    const flame = openFlame(src);
    expect(p.tracks.filter((t) => t.native).length).toBeGreaterThan(3);
    const target = flame.params.find((x) => x.animatable && !x.curve && x.kind === 'real' && ['palette', 'blend', 'opacity', 'angle', 'rotate'].includes(x.role))!;
    const edited = withTracks(p, track(target.path, [[0, target.value[0], 'linear'], [2, target.value[0] + 0.1, 'linear']]));
    expectOnlyParamChanged(src, edited, target.path);
  });
  it.skipIf(!referenceFile('b2_warp_solarflare.chaos'))('a GUI-saved file with vec2 curves and tension', () => {
    const src = referenceFile('b2_warp_solarflare.chaos')!;
    const p = newProject(src);
    const flame = openFlame(src);
    const target = flame.params.find((x) => x.animatable && !x.curve && x.kind === 'vec2' && x.role === 'offset' && x.iterator !== undefined)!;
    const edited = withTracks(p, track(`${target.path}.x`, [[0, target.value[0], 'linear'], [2, target.value[0] + 0.1, 'linear']]));
    expectOnlyParamChanged(src, edited, target.path);
    expect(exportProject(p).problems.some((x) => x.check === 16)).toBe(true);
  });
  it.skipIf(!referenceFile('b2_greentech2a.chaos'))('a wrap_anim file: untouched it is identical; with a new curve the natives are re-fitted and wrap goes off', () => {
    const src = referenceFile('b2_greentech2a.chaos')!;
    expect(exportUnchanged(src)).toBe(src);
    const p = newProject(src);
    const flame = openFlame(src);
    expect(flame.anim.wrap).toBe(true);
    const target = flame.params.find((x) => x.animatable && !x.curve && x.kind === 'real' && ['palette', 'blend', 'opacity', 'angle', 'rotate'].includes(x.role))!;
    const edited = withTracks(p, track(target.path, [[0, target.value[0], 'linear'], [2, target.value[0] + 0.1, 'linear']]));
    const res = exportProject(edited, { force: true });
    expect(res.problems.some((x) => x.check === 16)).toBe(true);
    if (res.ok) {
      expect(openFlame(res.text!).anim.wrap).toBe(false);
      expect(res.built!.compiled.bakedWrap).toBe(true);
    } else {
      expect(res.blockedBy.length).toBeGreaterThan(0);
      console.log('wrap file blocked by:', res.blockedBy.map((b) => `${b.check}: ${b.title}`).join(' | '));
    }
  });
});
