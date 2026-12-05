/** The project that opens on first run: a flame written for Flamekeys, already moving. */
import { Project, newProject } from '../core/project';
import { SynthFlame, synthChaos } from '../core/synth';
import { Interp, Track, newId } from '../core/tracks';

export const EXAMPLE_FLAME: SynthFlame = {
  name: 'Ember wheel',
  width: 960,
  height: 540,
  camera: { pos: [0, 0], rotate: 0, sensorWidth: 4.2 },
  iterators: [
    { pre: { xa: 0, xl: 0.62, ya: 90, yl: 0.62, offset: [0.55, 0] }, sum: [{ name: 'spherical', params: { spherical: 0.75 } }, { name: 'linear', params: { linear: 0.25 } }], paletteIndex: 0.1, blendSpeed: 0.5, baseWeight: 1 },
    { pre: { xa: 120, xl: 0.7, ya: 210, yl: 0.7, offset: [-0.3, 0.45] }, sum: [{ name: 'julian', params: { julian: 1, julian_power: 3, julian_dist: 1 } }], paletteIndex: 0.5, blendSpeed: 0.4, baseWeight: 1.4 },
    { pre: { xa: 240, xl: 0.5, ya: 330, yl: 0.5, offset: [-0.3, -0.45] }, sum: [{ name: 'swirl', params: { swirl: 0.6 } }, { name: 'linear', params: { linear: 0.4 } }], paletteIndex: 0.9, blendSpeed: 0.5, baseWeight: 0.8 },
  ],
  palette: [
    [0, 0.05, 0.02, 0.1], [0.2, 0.55, 0.1, 0.12], [0.45, 1, 0.5, 0.1], [0.65, 1, 0.86, 0.5], [0.82, 0.35, 0.6, 0.9], [1, 0.05, 0.08, 0.3],
  ],
  imaging: { brightness: 4, flam3_gamma: 3.2, flam3_vibrancy: 1 },
};

function track(channel: string, keys: [number, number, Interp?][], extra: Partial<Track> = {}): Track {
  return { id: newId('t'), channel, keys: keys.map(([t, v, interp]) => ({ id: newId(), t, v, interp: interp ?? 'smooth' })), pre: 'hold', post: 'hold', modifiers: [], ...extra };
}

export function exampleProject(): Project {
  const p = newProject(synthChaos(EXAMPLE_FLAME), 0, 'Ember wheel');
  const L = 8;
  return {
    ...p,
    settings: { ...p.settings, length: L, fps: 30 },
    tracks: [
      // The julian iterator turns once: both axes together, so the shape stays rigid.
      track('iterators[1].pre.x_axis_angle', [[0, 120, 'linear'], [L, 480]]),
      track('iterators[1].pre.y_axis_angle', [[0, 210, 'linear'], [L, 570]]),
      // The first iterator swings out and back.
      track('iterators[0].pre.offset.x', [[0, 0.55], [L / 2, 0.85, 'sine-inout'], [L, 0.55]]),
      track('iterators[0].pre.offset.y', [[0, 0], [L / 4, 0.18], [(3 * L) / 4, -0.18], [L, 0]]),
      // The swirl breathes.
      track('iterators[2].transforms[0].params.swirl', [[0, 0.6], [L / 2, 1.1], [L, 0.6]]),
      // A slow push in, at constant speed in log space.
      track('camera.sensor_width', [[0, 4.2], [L / 2, 3.4], [L, 4.2]], { log: true }),
    ],
    loop: { on: true, start: 0, end: L },
  };
}
