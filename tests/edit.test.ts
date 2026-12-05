/** Editing operations (src/core/edit.ts): what every gesture of the editor does to the project. */
import { describe, expect, it } from 'vitest';
import * as edit from '../src/core/edit';
import { channelValue, makeCtx } from '../src/core/eval';
import { nativeTracks } from '../src/core/project';
import { handlePoints } from '../src/core/tracks';
import { basicProject, mod, track, withTracks } from './helpers/flames';

const CH = 'iterators[0].pre.x_axis_angle';
const CH2 = 'iterators[1].pre.x_axis_angle';
const val = (p: ReturnType<typeof basicProject>, ch: string, t: number) => channelValue(makeCtx(p), ch, t);
const keysOf = (p: ReturnType<typeof basicProject>, ch: string) => edit.trackOfChannel(p, ch)!.keys;

describe('setValue', () => {
  it('auto-key: a key appears at the playhead and the value is the one asked for', () => {
    let p = basicProject();
    p = edit.setValue(p, CH, 2, 40, true);
    expect(keysOf(p, CH).map((k) => [k.t, k.v])).toEqual([[2, 40]]);
    p = edit.setValue(p, CH, 4, 90, true);
    expect(val(p, CH, 2)).toBeCloseTo(40, 12);
    expect(val(p, CH, 4)).toBeCloseTo(90, 12);
    // Changing at a key's time (within the merge window) edits that key.
    p = edit.setValue(p, CH, 2.001, 50, true, 0.01);
    expect(keysOf(p, CH)).toHaveLength(2);
    expect(keysOf(p, CH)[0].v).toBeCloseTo(50, 12);
  });

  it('auto-key off: a still value just changes, an animated track is offset as a whole', () => {
    let p = basicProject();
    p = edit.setValue(p, CH, 1, 33, false);
    expect(edit.trackOfChannel(p, CH)).toBeUndefined();
    expect(val(p, CH, 5)).toBe(33);
    p = withTracks(basicProject(), track(CH, [[0, 10], [4, 50]]));
    p = edit.setValue(p, CH, 4, 60, false);
    expect(keysOf(p, CH).map((k) => k.v)).toEqual([20, 60]);
  });

  it('with a modifier on top, the value shown is still the value asked for', () => {
    let p = withTracks(basicProject(), track(CH, [[0, 10], [4, 50]], { modifiers: [mod('osc', { shape: 'sine', rate: 0.7, unit: 'hz', amp: 12, phase: 0.1 })] }));
    p = edit.setValue(p, CH, 1.3, 77, true);
    expect(val(p, CH, 1.3)).toBeCloseTo(77, 9);
  });

  it('a value Chaotica cannot animate never gets a key', () => {
    const p0 = basicProject();
    const imaging = makeCtx(p0).flame.params.find((x) => !x.animatable)!;
    const p = edit.setValue(p0, imaging.path, 1, 2, true);
    expect(p.tracks).toHaveLength(0);
  });
});

describe('keys', () => {
  const base = () => withTracks(basicProject(), track(CH, [[0, 0], [1, 10], [2, 20, 'linear'], [3, 30]]), track(CH2, [[0, 5], [2, 6]]));
  const ids = (p: ReturnType<typeof base>, ch: string, ...idx: number[]) => new Set(idx.map((i) => keysOf(p, ch)[i].id));

  it('toggleKey adds a key holding the current value, and removes it again', () => {
    let p = base();
    p = edit.toggleKey(p, CH, 1.5);
    expect(keysOf(p, CH)).toHaveLength(5);
    expect(keysOf(p, CH)[2].v).toBeCloseTo(val(base(), CH, 1.5), 12);
    p = edit.toggleKey(p, CH, 1.5);
    expect(keysOf(p, CH)).toHaveLength(4);
  });

  it('moveKeys moves in time and value; a key landing on another replaces it', () => {
    const p = base();
    const m = edit.moveKeys(p, ids(p, CH, 1), 0.5, 3);
    expect(keysOf(m, CH).map((k) => [k.t, k.v])).toEqual([[0, 0], [1.5, 13], [2, 20], [3, 30]]);
    const r = edit.moveKeys(p, ids(p, CH, 1), 1, 0);
    expect(keysOf(r, CH).map((k) => [k.t, k.v])).toEqual([[0, 0], [2, 10], [3, 30]]);
    // Never before time 0.
    expect(keysOf(edit.moveKeys(p, ids(p, CH, 1), -5, 0), CH)[0].t).toBe(0);
  });

  it('scaleKeys scales about a pivot', () => {
    const p = base();
    const s = edit.scaleKeys(p, ids(p, CH, 0, 1, 2, 3), 0, 2);
    expect(keysOf(s, CH).map((k) => k.t)).toEqual([0, 2, 4, 6]);
    const s2 = edit.scaleKeys(p, ids(p, CH, 2, 3), 3, 0.5);
    expect(keysOf(s2, CH).map((k) => k.t)).toEqual([0, 1, 2.5, 3]);
  });

  it('reverseKeys mirrors times and keeps each segment its interpolation', () => {
    const p = base();
    const r = edit.reverseKeys(p, ids(p, CH, 1, 2, 3));
    const k = keysOf(r, CH);
    expect(k.map((x) => [x.t, x.v])).toEqual([[0, 0], [1, 30], [2, 20], [3, 10]]);
    // The linear segment was 2..3; mirrored it is 1..2, so it now starts at the key at 1 (the old key at 3).
    expect(k[1].interp).toBe('linear');
  });

  it('copy and paste: on the same parameters, and across to another parameter', () => {
    const p = base();
    const clip = edit.copyKeys(p, ids(p, CH, 1, 2));
    expect(clip.map((c) => c.dt)).toEqual([0, 1]);
    const a = edit.pasteKeys(p, clip, 5);
    expect(keysOf(a.project, CH).map((k) => k.t)).toEqual([0, 1, 2, 3, 5, 6]);
    expect(a.ids.size).toBe(2);
    const b = edit.pasteKeys(p, clip, 5, [CH2, 'camera.rotate']);
    expect(keysOf(b.project, CH2).map((k) => [k.t, k.v])).toEqual([[0, 5], [2, 6], [5, 10], [6, 20]]);
    expect(keysOf(b.project, 'camera.rotate').map((k) => k.t)).toEqual([5, 6]);
    expect(keysOf(b.project, CH)).toHaveLength(4);
  });

  it('deleteKeys, setKeyProps, turnKey, staggerKeys', () => {
    const p = base();
    expect(keysOf(edit.deleteKeys(p, ids(p, CH, 0, 3)), CH).map((k) => k.t)).toEqual([1, 2]);
    expect(keysOf(edit.setKeyProps(p, ids(p, CH, 0), { interp: 'hold' }), CH)[0].interp).toBe('hold');
    expect(keysOf(edit.turnKey(p, ids(p, CH, 3), 1), CH)[3].v).toBe(390);
    const far = edit.setKeyProps(p, ids(p, CH, 3), { v: 30 + 720 });
    expect(keysOf(edit.turnKey(far, ids(far, CH, 3), 'shortest'), CH)[3].v).toBeCloseTo(30, 9);
    const both = new Set([...ids(p, CH, 1), ...ids(p, CH2, 1)]);
    const st = edit.staggerKeys(p, both, 0.25);
    expect(keysOf(st, CH)[1].t).toBe(1);
    expect(keysOf(st, CH2)[1].t).toBe(2.25);
  });

  it('clearAnimation keeps the value shown at the playhead', () => {
    const p = base();
    const c = edit.clearAnimation(p, [CH], 1.5);
    expect(edit.trackOfChannel(c, CH)).toBeUndefined();
    expect(val(c, CH, 0)).toBeCloseTo(val(p, CH, 1.5), 12);
    expect(edit.trackOfChannel(c, CH2)).toBeDefined();
    expect(edit.clearAnimation(p).tracks).toHaveLength(0);
  });
});

describe('native curves', () => {
  it('editing a knot turns the curve into keys with the same ids; untouched tracks stay native', () => {
    const curve = { knots: [0, 2, 5], values: [10, 40, 20] };
    const p0 = basicProject({ camera: { pos: [0, 0], rotate: curve, sensorWidth: { knots: [0, 5], values: [4, 2] } } });
    const p = { ...p0, tracks: nativeTracks(makeCtx(p0).flame) };
    const rot = edit.trackOfChannel(p, 'camera.rotate')!;
    expect(rot.native).toBeTruthy();
    const shown = edit.shownKeys(rot);
    expect(shown.map((k) => [k.t, k.v])).toEqual([[0, 10], [2, 40], [5, 20]]);
    const moved = edit.moveKeys(p, new Set([shown[1].id]), 1, 0);
    const after = edit.trackOfChannel(moved, 'camera.rotate')!;
    expect(after.native).toBeFalsy();
    expect(after.keys.map((k) => k.t)).toEqual([0, 3, 5]);
    expect(after.keys[1].id).toBe(shown[1].id);
    expect(edit.trackOfChannel(moved, 'camera.sensor_width')!.native).toBeTruthy();
  });
});

describe('curve handles (graph mode)', () => {
  const ch = 'iterators[0].pre.offset.x';
  const setup = () => {
    const p = withTracks(basicProject(), track(ch, [[0, 0], [2, 1], [4, 0.5], [6, 2]]));
    const tr = p.tracks.find((t) => t.channel === ch)!;
    return { p, tr, val: (q: typeof p, t: number) => channelValue(makeCtx(q), ch, t) };
  };

  it('a smooth segment shows the handles of its own shape', () => {
    const { tr } = setup();
    const h = handlePoints(tr, 1);
    // The key at 2 s is a peak: its automatic tangent is flat.
    expect(h.in![0]).toBeCloseTo(2 - 2 / 3, 9);
    expect(h.in![1]).toBeCloseTo(1, 9);
    expect(h.out![0]).toBeCloseTo(2 + 2 / 3, 9);
    expect(handlePoints(tr, 0).in).toBeNull();
    expect(handlePoints(tr, 3).out).toBeNull();
  });

  it('dragging a handle turns the segment into a Bezier one that starts from the same shape', () => {
    const { p, tr, val } = setup();
    const h = handlePoints(tr, 1).out!;
    // Put the handle where it already is: nothing moves.
    const same = edit.setHandle(p, tr.keys[1].id, 'out', h[0], h[1]);
    expect(same.tracks.find((t) => t.channel === ch)!.keys[1].interp).toBe('bezier');
    for (const t of [0.5, 1.7, 2.4, 3.3, 5]) expect(val(same, t)).toBeCloseTo(val(p, t), 9);
    // Pull it up: the way to the next key bulges, and the handle on the other side turns to stay in line.
    const up = edit.setHandle(p, tr.keys[1].id, 'out', 2.8, 1.6);
    const k = up.tracks.find((t) => t.channel === ch)!.keys[1];
    expect(k.ho).toEqual([expect.closeTo(0.8, 9), expect.closeTo(0.6, 9)]);
    expect(k.hi![1] / k.hi![0]).toBeCloseTo(0.75, 9);
    expect(k.hi![0]).toBeCloseTo(-2 / 3, 9);
    expect(val(up, 2.5)).toBeGreaterThan(val(p, 2.5));
    expect(val(up, 1.5)).toBeLessThan(val(p, 1.5));
    // The keys themselves stay.
    for (const t of [0, 2, 4, 6]) expect(val(up, t)).toBeCloseTo(val(p, t), 9);
  });

  it('a broken handle moves alone, and a handle stays inside its segment', () => {
    const { p, tr, val } = setup();
    const broken = edit.setHandle(p, tr.keys[1].id, 'out', 2.8, 1.6, true);
    const k = broken.tracks.find((t) => t.channel === ch)!.keys[1];
    expect(k.broken).toBe(true);
    for (const t of [0.5, 1, 1.7]) expect(val(broken, t)).toBeCloseTo(val(p, t), 9);
    const far = edit.setHandle(p, tr.keys[1].id, 'out', 9, 1);
    expect(far.tracks.find((t) => t.channel === ch)!.keys[1].ho![0]).toBeCloseTo(2, 9);
    const back = edit.setHandle(p, tr.keys[1].id, 'in', 3, 1);
    expect(back.tracks.find((t) => t.channel === ch)!.keys[1].hi![0]).toBeLessThan(0);
  });

  it('moves keys by a different amount per track when asked', () => {
    const { p, tr } = setup();
    const other = withTracks(p, tr, track('camera.rotate', [[0, 10], [3, 20]]));
    const ids = new Set([tr.keys[0].id, other.tracks.find((t) => t.channel === 'camera.rotate')!.keys[0].id]);
    const moved = edit.moveKeys(other, ids, 0, (t) => (t.channel === ch ? 0.5 : 30));
    expect(moved.tracks.find((t) => t.channel === ch)!.keys[0].v).toBeCloseTo(0.5, 9);
    expect(moved.tracks.find((t) => t.channel === 'camera.rotate')!.keys[0].v).toBeCloseTo(40, 9);
  });
});
