/** Playback controls and the time, under the viewport. */
import { fps, play, setPlayhead, stepFrames, toggleLoop } from '../actions';
import { store, useStore } from '../store';
import { Check, IconButton, Select } from './controls';

export function barsBeats(t: number, tempo: { bpm: number; offset: number; beatsPerBar: number }): string {
  if (!(tempo.bpm > 0)) return '';
  const beats = (t - tempo.offset) * tempo.bpm / 60;
  const b = Math.floor(beats + 1e-6);
  const bar = Math.floor(b / tempo.beatsPerBar);
  const beat = b - bar * tempo.beatsPerBar;
  return `${bar + 1}:${beat + 1}`;
}

export function Transport({ children }: { children?: React.ReactNode }) {
  const { playhead, playing, speed, autoKey, loopOn, length, tempo } = useStore((s) => ({
    playhead: s.ui.playhead, playing: s.ui.playing, speed: s.ui.speed, autoKey: s.ui.autoKey, loopOn: s.project.loop.on, length: s.project.settings.length, tempo: s.project.tempo,
  }));
  const f = fps();
  return (
    <div className="transport" role="toolbar" aria-label="Playback">
      <IconButton icon="toStart" label="Go to start" title="Go to start (Home)" onClick={() => setPlayhead(0)} />
      <IconButton icon="stepBack" label="Previous frame" title="Previous frame (,)" onClick={() => stepFrames(-1)} />
      <IconButton icon={playing ? 'pause' : 'play'} label={playing ? 'Stop' : 'Play'} title={playing ? 'Stop (Space)' : 'Play (Space)'} on={playing} className="play" onClick={() => play()} testId="play" />
      <IconButton icon="stepFwd" label="Next frame" title="Next frame (.)" onClick={() => stepFrames(1)} />
      <IconButton icon="toEnd" label="Go to end" title="Go to end (End)" onClick={() => setPlayhead(length)} />
      <IconButton icon="loop" label="Loop region" title="Play the loop region (L). Drag the top edge of the ruler to set it." on={loopOn} onClick={toggleLoop} />
      <div className="timecode" aria-live="off" data-testid="timecode">
        <span>{playhead.toFixed(3)}<small> s</small></span>
        <span>{Math.round(playhead * f)}<small> f</small></span>
        <span title="bar:beat"><small>{barsBeats(playhead, tempo)}</small></span>
      </div>
      <span className="spacer" />
      {children}
      <Select label="Playback speed" value={String(speed)} options={[{ value: '0.25', label: '¼×' }, { value: '0.5', label: '½×' }, { value: '1', label: '1×' }, { value: '2', label: '2×' }]} onChange={(v) => store.ui({ speed: Number(v) })} />
      <span className="sep" />
      <Check checked={autoKey} onChange={(v) => store.ui({ autoKey: v })} title="On: changing a value sets a key at the playhead. Off: changing an animated value offsets its whole track.">Auto-key</Check>
    </div>
  );
}
