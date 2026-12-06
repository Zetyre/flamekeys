/** Morph between flames (spec 4.4): the states, the report on what was repaired, and the state keys. */
import { useRef } from 'react';
import { LegacyFileError, parseChaos } from '../../core/chaos';
import { BASE_STATE, StateReport, addState, removeState, removeStateKey, setStateKey, stateName, updateStateKey } from '../../core/states';
import { synthChaos } from '../../core/synth';
import type { Interp } from '../../core/tracks';
import { setPlayhead } from '../actions';
import { EXAMPLE_FLAMES } from '../example';
import { pickFiles, readBinaryFile } from '../files';
import { store, useStore } from '../store';
import { Button, Check, IconButton, NumberField, Popover, Select } from './controls';
import { setStatePicker } from './Dialogs';
import { Icon } from './icons';
import { stateColour } from './stateColour';

const stem = (name: string) => name.replace(/\.[^.]+$/, '');
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Add a flame as a state; the report (or the refusal with its reason) is shown in the Morph panel. */
export function addStateFrom(source: string, ifsIndex: number, name: string): boolean {
  let report: StateReport;
  try {
    const made = addState(store.get().project, source, ifsIndex, name);
    report = made.report;
    if (report.ok) store.apply(`Add state ${name}`, () => made.project);
  } catch (e) {
    report = { ok: false, refusal: `The file could not be read as a flame: ${(e as Error).message}`, repairs: [], notes: [], palettesDiffer: false };
  }
  store.ui({ dialog: null, morphOpen: true, stateReport: { name, report } });
  if (report.ok) store.toast(report.repairs.length ? `${name} added as a state, with ${plural(report.repairs.length, 'repair')}.` : `${name} added as a state.`);
  return report.ok;
}

export async function pickState(): Promise<void> {
  const [f] = await pickFiles('.chaos');
  if (!f) return;
  const name = stem(f.name);
  try {
    const src = await readBinaryFile(f);
    const cf = parseChaos(src);
    if (cf.legacy) throw new LegacyFileError();
    if (cf.ifsNodes.length > 1) { store.ui({ dialog: { type: 'pickIfs', source: src, names: cf.ifsNames, fileName: f.name, purpose: 'state' } }); return; }
    addStateFrom(src, 0, name);
  } catch (e) {
    store.ui({ morphOpen: true, stateReport: { name, report: { ok: false, refusal: (e as Error).message, repairs: [], notes: [], palettesDiffer: false } } });
  }
}

export function startMorph(): void {
  setStatePicker((source, ifsIndex, fileName) => { addStateFrom(source, ifsIndex, stem(fileName)); });
}

const keyWindow = () => 0.5 / store.get().project.settings.fps;

function keyHere(state: string): void {
  const { project, ui } = store.get();
  store.apply(`Key ${stateName(project, state, project.name)} here`, (p) => setStateKey(p, ui.playhead, state, keyWindow()));
}

const INTERPS: { value: Interp; label: string }[] = [
  { value: 'smooth', label: 'Smooth' }, { value: 'linear', label: 'Linear' }, { value: 'hold', label: 'Hold' },
  { value: 'sine-inout', label: 'Ease: sine' }, { value: 'cubic-inout', label: 'Ease: cubic' }, { value: 'expo-inout', label: 'Ease: expo' },
];

function Report({ name, report }: { name: string; report: StateReport }) {
  if (!report.ok) {
    return (
      <div className="report refused" role="alert" data-testid="state-refused">
        <b><Icon name="warn" />{name} was not added</b>
        <p>{report.refusal}</p>
      </div>
    );
  }
  if (!report.repairs.length && !report.notes.length) return <p className="hint" role="status" data-testid="state-report">{name} has the same structure as the first flame: nothing had to be changed.</p>;
  return (
    <div className="report" role="status" data-testid="state-report">
      {report.repairs.length ? (<><b>Made to fit ({name})</b><ul>{report.repairs.map((r) => <li key={r}>{r}</li>)}</ul></>) : null}
      {report.notes.length ? (<><b>To know</b><ul>{report.notes.map((r) => <li key={r}>{r}</li>)}</ul></>) : null}
    </div>
  );
}

export function MorphPanel() {
  const { project, playhead, report } = useStore((s) => ({ project: s.project, playhead: s.ui.playhead, report: s.ui.stateReport }));
  const { states, stateKeys, settings } = project;
  const names = [{ value: BASE_STATE, label: project.name || 'First flame' }, ...states.map((s) => ({ value: s.id, label: s.name }))];
  const here = stateKeys.find((k) => Math.abs(k.t - playhead) <= keyWindow());
  const gesture = { onStart: () => store.beginGesture('Move state key'), onEnd: () => store.endGesture() };
  const stateRow = (id: string, name: string, removable: boolean) => (
    <div className="state-row" key={id} data-testid={`state-${id === BASE_STATE ? 'base' : states.findIndex((s) => s.id === id)}`}>
      <span className="state-dot" style={{ background: stateColour(project, id) }} aria-hidden="true" />
      <span className="music-name" title={name}>{name}</span>
      {id === BASE_STATE ? <span className="count">first flame</span> : null}
      <Button kind="line" small disabled={here?.state === id} onClick={() => keyHere(id)} title={`A state key at the playhead (${playhead.toFixed(2)} s): the picture is this flame there`} testId={`state-key-here-${id === BASE_STATE ? 'base' : states.findIndex((s) => s.id === id)}`}>Key here</Button>
      {removable ? <IconButton icon="trash" small label={`Remove the state ${name}`} onClick={() => store.apply(`Remove state ${name}`, (p) => removeState(p, id))} /> : null}
    </div>
  );
  return (
    <div className="music" data-testid="morph-panel">
      <div className="section-title">States</div>
      {states.length ? (
        <div className="state-list">
          {stateRow(BASE_STATE, project.name || 'First flame', false)}
          {states.map((s) => stateRow(s.id, s.name, true))}
        </div>
      ) : (
        <p className="hint">A state is a second flame with the same structure. Between two state keys every parameter travels from one flame to the other; ordinary keys ride on top.</p>
      )}
      <div className="prop-row">
        <Button kind={states.length ? 'line' : 'primary'} small icon="open" testId="add-state" onClick={() => void pickState()}>Add a state…</Button>
        <select className="field" aria-label="Add one of the example flames as a state" data-testid="add-example-state" value="" onChange={(e) => { const f = EXAMPLE_FLAMES[Number(e.target.value)]; if (f) addStateFrom(synthChaos(f), 0, f.name); }}>
          <option value="">or an example…</option>
          {EXAMPLE_FLAMES.map((f, i) => <option key={f.name} value={i}>{f.name}</option>)}
        </select>
      </div>
      {report ? (
        <div className="report-wrap">
          <Report name={report.name} report={report.report} />
          <IconButton icon="close" small label="Dismiss this report" className="report-close" onClick={() => store.ui({ stateReport: null })} />
        </div>
      ) : null}
      {stateKeys.length ? (
        <>
          <div className="section-title">State keys<span className="count">{stateKeys.length}</span></div>
          <div className="marker-list" data-testid="state-keys">
            {stateKeys.map((k, i) => (
              <div className="marker-row state-key-row" key={k.id}>
                <button type="button" className="state-dot" style={{ background: stateColour(project, k.state) }} aria-label={`Go to ${k.t.toFixed(2)} s`} title="Go to this key" onClick={() => setPlayhead(k.t, false)} />
                <NumberField label="Time of the state key, in seconds" value={k.t} min={0} max={settings.length} step={1 / settings.fps} digits={2} unit="s" {...gesture} onChange={(t) => store.commit('Move state key', updateStateKey(store.gestureStart(), k.id, { t }))} />
                <Select label="State" value={k.state} options={names} onChange={(state) => store.apply('Change state key', (p) => updateStateKey(p, k.id, { state }))} />
                {i < stateKeys.length - 1
                  ? <Select label="How it travels to the next key" value={k.interp} options={INTERPS.some((o) => o.value === k.interp) ? INTERPS : [...INTERPS, { value: k.interp, label: k.interp }]} onChange={(interp) => store.apply('Change state interpolation', (p) => updateStateKey(p, k.id, { interp }))} />
                  : <span className="count" style={{ flex: 1 }}>last</span>}
                <IconButton icon="trash" small label="Delete this state key" onClick={() => store.apply('Delete state key', (p) => removeStateKey(p, k.id))} />
              </div>
            ))}
          </div>
          {stateKeys.length < 2 ? <p className="hint" role="status">One key alone morphs nothing: key a second state at another time.</p> : null}
          {stateKeys.some((k) => k.t > settings.length + 1e-9) ? <p className="hint" role="status" data-testid="state-keys-late">A state key lies after the end of the animation ({settings.length} s): the morph is cut off there. Move the key, or make the animation longer.</p> : null}
          <Check checked={project.morph.shortAngles} onChange={(shortAngles) => store.apply('Change morph angles', (p) => ({ ...p, morph: { ...p.morph, shortAngles } }))} title="On: an angle turns the short way round between two states. Off: it travels through the values as written (350° to 10° turns back through 180°).">Angles take the short way</Check>
        </>
      ) : null}
    </div>
  );
}

export function MorphButton() {
  const { n, open } = useStore((s) => ({ n: s.project.states.length, open: s.ui.morphOpen }));
  const btn = useRef<HTMLButtonElement>(null);
  const set = (morphOpen: boolean) => store.ui({ morphOpen });
  return (
    <>
      <button ref={btn} type="button" className={`btn${open ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open} title="Morph between flames" data-testid="morph" onClick={() => set(!open)}>
        <Icon name="morph" />
        <span className="anim-summary">{n ? plural(n + 1, 'state') : 'Morph'}</span>
      </button>
      {open ? <Popover anchor={btn.current} onClose={() => set(false)} label="Morph between flames" className="music-pop"><MorphPanel /></Popover> : null}
    </>
  );
}
