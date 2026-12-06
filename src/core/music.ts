/** What music does to a project (spec 7): markers from onsets or MIDI notes, keys from MIDI notes, the length from the music. */
import { splitChannel } from './chaos';
import { editable, newTrackFor, replaceTrack, trackOfChannel } from './edit';
import { makeCtx } from './eval';
import type { MidiNote } from './audio';
import type { Marker, Project } from './project';
import { newId, setKey } from './tracks';

/** Chaotica stops rendering on a fractional length (reference): the music's duration rounded up to a whole second. */
export function lengthForMusic(duration: number): number {
  return Math.max(1, Math.ceil(duration - 1e-6));
}

const within = (project: Project, times: number[]) => times.filter((t) => t >= 0 && t <= project.settings.length + 1e-9);

function placed(project: Project, times: number[], from: NonNullable<Marker['from']>, color: string): Project {
  // What the same source made before is replaced; markers set by hand stay, and nothing lands on top of one.
  const kept = project.markers.filter((m) => m.from !== from);
  const taken = (t: number) => kept.some((m) => Math.abs(m.t - t) < 1e-3);
  const fresh: Marker[] = [];
  let last = -Infinity;
  for (const t of within(project, times).sort((a, b) => a - b)) {
    if (t - last < 1e-3 || taken(t)) continue;
    fresh.push({ id: newId('mk'), t, name: '', color, from });
    last = t;
  }
  return { ...project, markers: [...kept, ...fresh].sort((a, b) => a.t - b.t) };
}

export function onsetMarkers(project: Project, times: number[], color = '#6fb0d6'): Project {
  return placed(project, times, 'onsets', color);
}

export function midiMarkers(project: Project, notes: MidiNote[], color = '#a48fe0'): Project {
  return placed(project, notes.map((n) => n.t), 'midi', color);
}

export function clearMarkers(project: Project, from?: Marker['from']): Project {
  const markers = from ? project.markers.filter((m) => m.from !== from) : [];
  return markers.length === project.markers.length ? project : { ...project, markers };
}

/**
 * A key on every channel at every note: velocity 1 gives `lo`, velocity 127 gives `hi`. With `release`, a second key
 * brings the value back to `lo` when the note ends, so each note is a pulse.
 */
export function midiKeys(project: Project, channels: string[], notes: MidiNote[], lo: number, hi: number, release = false): Project {
  const ctx = makeCtx(project);
  const len = project.settings.length;
  let p = project;
  for (const channel of channels) {
    const sp = splitChannel(ctx.flame, channel);
    if (!sp || !sp.param.animatable) continue;
    const start = trackOfChannel(p, channel) ?? newTrackFor(ctx, channel);
    if (!start) continue;
    let track = editable(start);
    for (const n of notes) {
      if (n.t < 0 || n.t > len + 1e-9) continue;
      const v = lo + (hi - lo) * Math.min(1, Math.max(0, (n.velocity - 1) / 126));
      track = setKey(track, n.t, v, release ? 'cubic-out' : undefined, 1e-4);
      if (release && n.dur > 1e-3 && n.t + n.dur <= len) track = setKey(track, n.t + n.dur, lo, 'hold', 1e-4);
    }
    p = replaceTrack(p, track);
  }
  return p;
}
