/** Small synthetic flames for tests. */
import { Project, newProject } from '../../src/core/project';
import { SynthFlame, synthChaos } from '../../src/core/synth';
import { Interp, Key, Modifier, Track, newId } from '../../src/core/tracks';

export function basicFlame(over: Partial<SynthFlame> = {}): SynthFlame {
  return {
    name: 'test',
    camera: { pos: [0.1, -0.2], rotate: 15, sensorWidth: 4 },
    iterators: [
      { pre: { xa: 10, xl: 0.6, ya: 100, yl: 0.6, offset: [0.5, 0.1] }, sum: [{ name: 'linear', params: { linear: 0.7 } }, { name: 'spherical', params: { spherical: 0.3 } }] },
      { pre: { xa: -30, xl: 0.5, ya: 60, yl: 0.5, offset: [-0.5, 0.2] }, post: { offset: [0.1, 0] }, preChain: [{ name: 'sinusoidal' }], sum: [{ name: 'julian', params: { julian: 1, julian_power: 2, julian_dist: -1 } }] },
      { pre: { xl: 0.4, yl: 0.4, offset: [0, -0.4] }, sum: [{ name: 'linear' }], postChain: [{ name: 'swirl' }] },
    ],
    ...over,
  };
}

export function basicProject(over: Partial<SynthFlame> = {}, settings: Partial<Project['settings']> = {}): Project {
  const p = newProject(synthChaos(basicFlame(over)));
  return { ...p, settings: { ...p.settings, length: 6, fps: 30, ...settings } };
}

export function keys(list: [number, number, Interp?][]): Key[] {
  return list.map(([t, v, interp]) => ({ id: newId(), t, v, interp: interp ?? 'smooth' }));
}

export function track(channel: string, list: [number, number, Interp?][], extra: Partial<Track> = {}): Track {
  return { id: newId('t'), channel, keys: keys(list), pre: 'hold', post: 'hold', modifiers: [], ...extra };
}

export function withTracks(p: Project, ...tracks: Track[]): Project {
  const taken = new Set(tracks.map((t) => t.channel));
  return { ...p, tracks: [...p.tracks.filter((t) => !taken.has(t.channel)), ...tracks] };
}

export function mod<T extends Modifier['type']>(type: T, props: Omit<Extract<Modifier, { type: T }>, 'id' | 'on' | 'type'>): Modifier {
  return { id: newId('m'), on: true, type, ...props } as unknown as Modifier;
}
