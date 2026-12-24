/** Music (spec 7): the audio file, the tempo, the markers, and MIDI import. */
import { useMemo, useRef, useState } from 'react';
import { MidiFile, parseMidi, pickOnsets, pitchName } from '../../core/audio';
import { splitChannel } from '../../core/chaos';
import { channelValue, makeCtx } from '../../core/eval';
import { naturalAmp } from '../../core/motions';
import { clearMarkers, lengthForMusic, midiKeys, midiMarkers, onsetMarkers } from '../../core/music';
import type { Tempo } from '../../core/project';
import { MARKER_COLOURS, addMarker, changeSettings, setPlayhead } from '../actions';
import { formatDuration, loadAudioFile, music, removeAudio, tempoGuess } from '../audio';
import { pickFiles } from '../files';
import { channelTitle } from '../rows';
import { store, useStore } from '../store';
import { tipEvent } from '../tips';
import { Button, Check, Dialog, IconButton, NumberField, Popover, Prop, Seg, Select } from './controls';
import { Icon } from './icons';

const AUDIO_TYPES = 'audio/*,.wav,.mp3,.ogg,.flac,.m4a';
const isMidi = (name: string) => /\.(mid|midi)$/i.test(name);
const isAudio = (f: File) => f.type.startsWith('audio/') || /\.(wav|mp3|ogg|oga|flac|m4a|aac)$/i.test(f.name);

export async function pickAudio(): Promise<void> {
  const [f] = await pickFiles(AUDIO_TYPES);
  if (f) await loadAudioFile(f);
}

export async function openMidi(file: File): Promise<void> {
  store.ui({ dialog: { type: 'midi', fileName: file.name, data: await file.arrayBuffer() } });
}

export async function pickMidi(): Promise<void> {
  const [f] = await pickFiles('.mid,.midi,audio/midi');
  if (f) await openMidi(f);
}

/** Dropped files: music and MIDI are taken here, everything else opens as before. */
export function musicDrop(fallback: (f: File, all: FileList) => Promise<void> | void) {
  return (f: File, all: FileList) => {
    if (isMidi(f.name)) return openMidi(f);
    if (isAudio(f)) return loadAudioFile(f).then(() => undefined);
    return fallback(f, all);
  };
}

function setTempo(patch: Partial<Tempo>, label = 'Change tempo'): void {
  store.apply(label, (p) => ({ ...p, tempo: { ...p.tempo, ...patch } }));
}

// Tap tempo: the taps of one run make one undo step.
let taps: number[] = [];
let tapTimer = 0;
export function tapTempo(now = performance.now()): number | null {
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  if (taps.length > 9) taps.shift();
  clearTimeout(tapTimer);
  tapTimer = window.setTimeout(() => { taps = []; store.endGesture(); }, 2000);
  if (taps.length < 2) { store.beginGesture('Tap tempo'); return null; }
  const bpm = Math.round((60000 * (taps.length - 1)) / (taps[taps.length - 1] - taps[0]) * 10) / 10;
  if (bpm >= 20 && bpm <= 400) setTempo({ bpm }, 'Tap tempo');
  return bpm;
}

function TempoSection() {
  const { tempo, snapBeats, playhead, audioVersion } = useStore((s) => ({ tempo: s.project.tempo, snapBeats: s.ui.snap.beats, playhead: s.ui.playhead, audioVersion: s.audioVersion }));
  const [guess, setGuess] = useState<ReturnType<typeof tempoGuess> | 'none' | undefined>(undefined);
  const linked = useMemo(() => !!music(), [audioVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = { onStart: () => store.beginGesture('Change tempo'), onEnd: () => store.endGesture() };
  return (
    <>
      <div className="section-title">Tempo</div>
      <Prop label="BPM">
        <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
          <NumberField label="Beats per minute" value={tempo.bpm} min={20} max={400} step={0.1} digits={2} testId="bpm" {...g} onChange={(bpm) => setTempo({ bpm })} />
          <Button kind="line" small testId="tap" onClick={() => tapTempo()} title="Click in time with the music: four clicks or more">Tap</Button>
          <Button kind="line" small testId="estimate" disabled={!linked} onClick={() => setGuess(tempoGuess() ?? 'none')} title={linked ? 'Suggest a tempo from the music' : 'Load music first'}>Estimate</Button>
        </div>
      </Prop>
      {guess === 'none' ? <p className="hint" role="status">No steady pulse was found in this music.</p> : null}
      {guess && guess !== 'none' ? (
        <div className="suggest" role="status" data-testid="tempo-guess">
          <span><b>{guess.bpm} BPM</b>, beat at {guess.offset.toFixed(2)} s. Confidence {Math.round(guess.confidence * 100)}%{guess.confidence < 0.35 ? ': the pulse is weak, check it by ear' : ''}.</span>
          <Button kind="primary" small testId="use-guess" onClick={() => { setTempo({ bpm: guess.bpm, offset: guess.offset }, 'Use suggested tempo'); setGuess(undefined); }}>Use it</Button>
        </div>
      ) : null}
      <Prop label="Beat 1 at" title="The time of the first beat of bar 1">
        <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
          <NumberField label="Time of beat 1" value={tempo.offset} unit="s" step={0.002} digits={3} testId="beat-offset" {...g} onChange={(offset) => setTempo({ offset })} />
          <Button kind="line" small onClick={() => setTempo({ offset: playhead }, 'Set beat 1')} title="Beat 1 is where the playhead is">At playhead</Button>
        </div>
      </Prop>
      <Prop label="Time signature">
        <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
          <NumberField label="Beats per bar" value={tempo.beatsPerBar} integer min={1} max={32} step={0.05} {...g} onChange={(beatsPerBar) => setTempo({ beatsPerBar })} />
          <span className="hint">/</span>
          <Select label="Beat unit" value={String(tempo.beatUnit)} options={['2', '4', '8', '16']} onChange={(v) => setTempo({ beatUnit: Number(v) })} />
        </div>
      </Prop>
      <Check checked={snapBeats} onChange={(beats) => store.ui({ snap: { ...store.get().ui.snap, beats } })} title="Keys, markers and the loop region land on beats and half beats; closer in, on quarter beats.">Snap to beats and show them on the ruler</Check>
    </>
  );
}

function MarkersSection() {
  const { markers, audioVersion } = useStore((s) => ({ markers: s.project.markers, audioVersion: s.audioVersion, length: s.project.settings.length }));
  const [sens, setSens] = useState(0.5);
  const m = useMemo(() => music(), [audioVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const length = store.get().project.settings.length;
  const onsets = useMemo(() => (m ? pickOnsets(m.analysis.onset, m.analysis.rate, sens).filter((t) => t <= length) : []), [m, sens, length]);
  const fromOnsets = markers.filter((mk) => mk.from === 'onsets').length;
  const up = (id: string, patch: { name?: string; color?: string }, label: string) => store.apply(label, (p) => ({ ...p, markers: p.markers.map((mk) => (mk.id === id ? { ...mk, ...patch } : mk)) }));
  const shown = markers.slice(0, 120);
  return (
    <>
      <div className="section-title">Markers<span className="count">{markers.length}</span><span className="spacer" />
        <Button kind="line" small icon="marker" onClick={() => addMarker()} title="Marker at the playhead (M)">Add</Button>
      </div>
      {m ? (
        <Prop label="From onsets" title="A marker wherever the music starts something new">
          <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
            <input type="range" className="range" min={0} max={1} step={0.01} value={sens} aria-label="Onset sensitivity" data-testid="onset-sensitivity" onChange={(e) => setSens(Number(e.target.value))} />
            <Button kind="line" small testId="onset-markers" disabled={!onsets.length} onClick={() => store.apply('Markers from onsets', (p) => onsetMarkers(p, onsets))}>Place {onsets.length}</Button>
          </div>
        </Prop>
      ) : null}
      <div className="prop-row">
        <Button kind="line" small icon="music" testId="import-midi" onClick={() => void pickMidi()} title="Notes of a MIDI file become markers, or keys on the selected parameters">Import MIDI…</Button>
        {fromOnsets ? <Button kind="line" small onClick={() => store.apply('Remove onset markers', (p) => clearMarkers(p, 'onsets'))}>Remove the {fromOnsets} from onsets</Button> : null}
        {markers.length ? <Button kind="line" small onClick={() => store.apply('Delete all markers', (p) => clearMarkers(p))}>Delete all</Button> : null}
      </div>
      {shown.length ? (
        <div className="marker-list" data-testid="marker-list">
          {shown.map((mk) => (
            <div key={mk.id} className="marker-row">
              <button type="button" className="marker-swatch" style={{ background: mk.color }} aria-label={`Colour of marker at ${mk.t.toFixed(2)} seconds: change`} title="Next colour"
                onClick={() => up(mk.id, { color: MARKER_COLOURS[(MARKER_COLOURS.indexOf(mk.color) + 1) % MARKER_COLOURS.length] }, 'Change marker colour')} />
              <input className="field" aria-label={`Name of marker at ${mk.t.toFixed(2)} seconds`} value={mk.name} placeholder={mk.from === 'onsets' ? 'onset' : mk.from === 'midi' ? 'note' : 'name'} spellCheck={false}
                onChange={(e) => up(mk.id, { name: e.target.value }, 'Rename marker')} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
              <button type="button" className="linkish marker-time" title="Go to this marker" onClick={() => setPlayhead(mk.t, false)}>{mk.t.toFixed(2)} s</button>
              <IconButton icon="close" label={`Delete marker at ${mk.t.toFixed(2)} seconds`} small onClick={() => store.apply('Delete marker', (p) => ({ ...p, markers: p.markers.filter((x) => x.id !== mk.id) }))} />
            </div>
          ))}
          {markers.length > shown.length ? <p className="hint">and {markers.length - shown.length} more</p> : null}
        </div>
      ) : <p className="hint">Markers are places to snap to. Drag them in the lane under the ruler.</p>}
    </>
  );
}

function MusicPanel() {
  const { audio, length, lanes, scrubSound, audioVersion } = useStore((s) => ({ audio: s.project.audio, length: s.project.settings.length, lanes: s.ui.lanes, scrubSound: s.ui.scrubSound, audioVersion: s.audioVersion }));
  const linked = useMemo(() => !!music(), [audioVersion, audio]); // eslint-disable-line react-hooks/exhaustive-deps
  const want = audio ? lengthForMusic(audio.duration) : 0;
  const lane = lanes.bands ? 'bands' : lanes.waveform ? 'wave' : 'off';
  return (
    <div className="music" data-testid="music-panel">
      <div className="section-title">Music</div>
      {audio ? (
        <>
          <div className="music-file" data-testid="music-file"><Icon name="music" /><span className="music-name" title={audio.name}>{audio.name}</span><span className="count">{formatDuration(audio.duration)}</span></div>
          {!linked ? <p className="hint" role="status">The sound is not linked in this browser: load the file again to hear it. Its loudness envelopes are in the project, so audio followers still work.</p> : null}
          <div className="prop-row">
            <Button kind="line" small onClick={() => void pickAudio()}>{linked ? 'Load another…' : 'Load it again…'}</Button>
            <Button kind="line" small onClick={removeAudio}>Remove</Button>
            <Button kind="line" small testId="length-from-music" disabled={want === length} onClick={() => changeSettings({ length: want }, 'Length from music')} title="Chaotica needs a whole number of seconds: the music's duration rounded up">Length from music ({want} s)</Button>
          </div>
          <Prop label="Lane">
            <Seg label="Music lane" value={lane} options={[{ value: 'wave', label: 'Waveform' }, { value: 'bands', label: 'Bands', title: 'Low, mid and high energy' }, { value: 'off', label: 'Off' }]}
              onChange={(v) => store.ui({ lanes: { ...lanes, waveform: v === 'wave', bands: v === 'bands' } })} />
          </Prop>
          <Check checked={scrubSound} onChange={(v) => store.ui({ scrubSound: v })}>Sound while scrubbing</Check>
        </>
      ) : (
        <>
          <div className="prop-row"><Button kind="primary" small icon="music" testId="load-music" onClick={() => void pickAudio()}>Load music…</Button></div>
          <p className="hint">WAV, MP3, OGG or FLAC, or drop the file anywhere. It stays on this computer.</p>
        </>
      )}
      <TempoSection />
      <MarkersSection />
    </div>
  );
}

export function MusicButton() {
  const { audio, bpm } = useStore((s) => ({ audio: s.project.audio, bpm: s.project.tempo.bpm }));
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} type="button" className={`btn${open ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open} title="Music, tempo and markers" data-testid="music" onClick={() => { setOpen(!open); if (!open) tipEvent('music-open'); }}>
        <Icon name="music" />
        <span className="anim-summary">{audio ? <span className="music-name" style={{ maxWidth: 90 }}>{audio.name.replace(/\.[^.]+$/, '')}</span> : null}{bpm} BPM</span>
      </button>
      {open ? <Popover anchor={btn.current} onClose={() => setOpen(false)} label="Music, tempo and markers" className="music-pop"><MusicPanel /></Popover> : null}
    </>
  );
}

// ---------------------------------------------------------------- MIDI import

const ALL = 'all';

export function MidiDialog({ fileName, data }: { fileName: string; data: ArrayBuffer }) {
  const { project, selected } = useStore((s) => ({ project: s.project, selected: s.ui.selectedChannels }));
  const parsed = useMemo((): { file?: MidiFile; error?: string } => { try { return { file: parseMidi(data) }; } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; } }, [data]);
  const ctx = makeCtx(project);
  const channels = selected.filter((c) => splitChannel(ctx.flame, c)?.param.animatable);
  const first = channels[0] ? splitChannel(ctx.flame, channels[0])! : null;
  const v0 = channels[0] ? channelValue(ctx, channels[0], 0) : 0;
  const [trackIx, setTrackIx] = useState('0');
  const [pitch, setPitch] = useState(ALL);
  const [target, setTarget] = useState<'markers' | 'keys'>(channels.length ? 'keys' : 'markers');
  const [lo, setLo] = useState(v0);
  const [hi, setHi] = useState(first ? v0 + naturalAmp(first.param, v0) : 1);
  const [pulse, setPulse] = useState(true);
  const close = () => store.ui({ dialog: null });
  if (!parsed.file || !parsed.file.tracks.length) {
    return (
      <Dialog title="This MIDI file could not be used" onClose={close} testId="dlg-midi" footer={<Button kind="primary" onClick={close}>Close</Button>}>
        <p>{fileName}</p><p>{parsed.error ?? 'It holds no notes.'}</p>
      </Dialog>
    );
  }
  const file = parsed.file;
  const track = file.tracks[Math.min(file.tracks.length - 1, Number(trackIx))];
  const pitches = Array.from(new Set(track.notes.map((n) => n.pitch))).sort((a, b) => a - b);
  const notes = track.notes.filter((n) => pitch === ALL || n.pitch === Number(pitch));
  const inside = notes.filter((n) => n.t <= project.settings.length);
  const run = () => {
    if (target === 'markers') store.apply('Markers from MIDI', (p) => midiMarkers(p, inside));
    else store.apply('Keys from MIDI', (p) => midiKeys(p, channels, inside, lo, hi, pulse));
    store.toast(target === 'markers' ? `${inside.length} markers from ${fileName}.` : `${inside.length} notes keyed on ${channels.length} parameter${channels.length === 1 ? '' : 's'}.`);
    close();
  };
  return (
    <Dialog title={`Import ${fileName}`} onClose={close} testId="dlg-midi"
      footer={<><Button kind="line" onClick={close}>Cancel</Button><Button kind="primary" testId="midi-import" disabled={!inside.length || (target === 'keys' && !channels.length)} onClick={run}>Import {inside.length} note{inside.length === 1 ? '' : 's'}</Button></>}>
      <Prop label="Track"><Select label="MIDI track" value={trackIx} options={file.tracks.map((t, i) => ({ value: String(i), label: `${t.name} (${t.notes.length} notes)` }))} onChange={(v) => { setTrackIx(v); setPitch(ALL); }} testId="midi-track" /></Prop>
      <Prop label="Notes"><Select label="Pitch" value={pitch} options={[{ value: ALL, label: 'Every pitch' }, ...pitches.map((p) => ({ value: String(p), label: `${pitchName(p)} (${track.notes.filter((n) => n.pitch === p).length})` }))]} onChange={setPitch} testId="midi-pitch" /></Prop>
      <Prop label="Become">
        <Seg label="What the notes become" value={target} options={[{ value: 'markers', label: 'Markers' }, { value: 'keys', label: 'Keys', title: 'Keys on the selected parameters' }]} onChange={setTarget} />
      </Prop>
      {target === 'keys' ? (
        channels.length ? (
          <>
            <p className="hint">On {channels.length === 1 ? channelTitle(ctx.flame, channels[0]) : `${channels.length} selected parameters`}.</p>
            <Prop label="Softest note" title="The value a note of velocity 1 sets"><NumberField label="Value at velocity 1" value={lo} digits={4} onChange={setLo} testId="midi-lo" /></Prop>
            <Prop label="Hardest note" title="The value a note of velocity 127 sets"><NumberField label="Value at velocity 127" value={hi} digits={4} onChange={setHi} testId="midi-hi" /></Prop>
            <Check checked={pulse} onChange={setPulse} title="Each note jumps to its value and eases back to the softest value by the time the note ends.">Fall back when the note ends</Check>
          </>
        ) : <p className="hint" role="status">Select the parameters to key first (in the list or the timeline), then import again.</p>
      ) : null}
      <p className="hint">The file's tempo is {file.bpm} BPM. {notes.length - inside.length ? `${notes.length - inside.length} notes fall after the end of the animation and are left out.` : 'Times follow the file, in seconds.'}</p>
    </Dialog>
  );
}
