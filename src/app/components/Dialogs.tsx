/** The dialogs of the editor. */
import { useMemo, useState } from 'react';
import { channelsOf } from '../../core/chaos';
import { makeCtx } from '../../core/eval';
import { applyBase, downloadReport, exportChaos, openSource, reassign } from '../actions';
import { channelTitle } from '../rows';
import { Dialog as DialogState, store } from '../store';
import { ConnectDialog } from './Connect';
import { Button, Dialog } from './controls';
import { ProblemItem } from './Inspector';

const close = () => store.ui({ dialog: null });

const SHORTCUTS: [string, string[]][] = [
  ['Play / stop', ['Space']], ['Key at the playhead', ['K']], ['Previous / next frame', [',', '.']], ['Ten frames', ['Shift', ', .']],
  ['Start / end', ['Home', 'End']], ['Undo / redo', ['Ctrl+Z', 'Ctrl+Y']], ['Copy / paste keys', ['Ctrl+C', 'Ctrl+V']], ['Duplicate keys at the playhead', ['Ctrl+D']],
  ['Select all keys', ['Ctrl+A']], ['Delete keys', ['Del']], ['Nudge keys by a frame', ['←', '→']], ['Keys / curves in the timeline', ['G']],
  ['Show the selected keys (curves: fit the values too)', ['F']], ['Show the whole animation', ['Shift+F']], ['Loop region on / off', ['L']], ['Marker at the playhead', ['M']],
  ['Open / save / export', ['Ctrl+O', 'Ctrl+S', 'Ctrl+E']], ['Clear the selection', ['Esc']], ['This sheet', ['?']],
];
const MOUSE: [string, string][] = [
  ['Drag a number', 'changes it; Shift is fine, Ctrl is coarse; click to type'],
  ['Double-click a timeline row', 'adds a key there'],
  ['Drag keys', 'moves them; Alt turns snapping off'],
  ['Drag on empty timeline', 'selects keys in a box; Shift adds'],
  ['Drag the ends of the bar above the rows', 'scales the selected keys in time'],
  ['Drag the top edge of the ruler', 'sets the loop region'],
  ['Ctrl + wheel, Shift + wheel', 'zoom and pan the timeline; middle button drags it'],
  ['Curves: drag a key', 'moves it in time and value; Shift keeps to one direction'],
  ['Curves: drag a handle', 'shapes the curve; Alt breaks the two handles of a key apart'],
  ['Curves: double-click a curve', 'adds a key on it; the wheel zooms the values'],
];

function Help() {
  return (
    <Dialog title="Shortcuts" onClose={close} wide testId="dlg-help">
      <div className="shortcuts">
        {SHORTCUTS.map(([what, keys]) => <div key={what} className="shortcut"><span>{what}</span><span>{keys.map((k) => <span key={k} className="kbd">{k}</span>)}</span></div>)}
      </div>
      <table className="plain"><tbody>{MOUSE.map(([a, b]) => <tr key={a}><th scope="row">{a}</th><td>{b}</td></tr>)}</tbody></table>
    </Dialog>
  );
}

function PickIfs({ d }: { d: Extract<DialogState, { type: 'pickIfs' }> }) {
  const pick = (i: number) => { if (d.purpose === 'open') openSource(d.source, i, d.fileName); else if (d.purpose === 'base') applyBase(d.source, i, d.fileName); else pickState?.(d.source, i, d.fileName); };
  return (
    <Dialog title={`${d.fileName} holds ${d.names.length} flames`} onClose={close} testId="dlg-pick">
      <p>Pick the one to animate. The others stay in the file exactly as they are.</p>
      <div className="menu" style={{ padding: 0 }}>
        {d.names.map((n, i) => <button key={i} type="button" onClick={() => pick(i)} data-testid={`pick-${i}`}><span className="count">{i + 1}</span>{n || 'Unnamed flame'}</button>)}
      </div>
    </Dialog>
  );
}
/** Set by the morph module: what picking a flame means when adding a state. */
let pickState: ((source: string, ifsIndex: number, fileName: string) => void) | null = null;
export function setStatePicker(f: typeof pickState): void { pickState = f; }

function ExportBlocked({ d }: { d: Extract<DialogState, { type: 'exportBlocked' }> }) {
  const overridable = d.problems.length > 0 && d.problems.every((p) => p.exportAnyway);
  return (
    <Dialog title="The export is blocked" onClose={close} testId="dlg-blocked" wide
      footer={<>{overridable ? <Button kind="line" onClick={() => { close(); void exportChaos(true); }} testId="export-anyway">Export anyway</Button> : null}<Button kind="primary" onClick={close}>Close</Button></>}>
      <p>Chaotica would refuse this file, render it blank or render it wrong. Nothing was written.</p>
      <div>{d.problems.map((p, i) => <ProblemItem key={i} p={p} />)}</div>
    </Dialog>
  );
}

function Exported({ d }: { d: Extract<DialogState, { type: 'exported' }> }) {
  return (
    <Dialog title={`${d.fileName} written`} onClose={close} testId="dlg-exported" wide
      footer={<><Button kind="line" onClick={downloadReport}>Save the report</Button><Button kind="primary" onClick={close} testId="exported-close">Done</Button></>}>
      <p>The file is in your downloads folder. In Chaotica: File › Open World, then Render › Render Animation.</p>
      <pre data-testid="export-report">{d.report}</pre>
    </Dialog>
  );
}

function Reassign({ d }: { d: Extract<DialogState, { type: 'reassign' }> }) {
  const project = store.get().project;
  const flame = makeCtx(project).flame;
  const track = project.tracks.find((t) => t.id === d.trackId);
  const [q, setQ] = useState('');
  const taken = useMemo(() => new Set(project.tracks.filter((t) => !t.missing).map((t) => t.channel)), [project]);
  const options = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return flame.params.filter((p) => p.animatable).flatMap((p) => channelsOf(p)).filter((c) => !taken.has(c))
      .map((c) => ({ c, title: channelTitle(flame, c, 4) })).filter((o) => words.every((w) => o.title.toLowerCase().includes(w))).slice(0, 200);
  }, [flame, q, taken]);
  if (!track) return null;
  return (
    <Dialog title="Reassign track" onClose={close} testId="dlg-reassign">
      <p>The parameter <code>{track.channel}</code> is not in the new base file. Pick the parameter that should take its keys.</p>
      <input className="field" type="search" aria-label="Search parameters" placeholder="Search parameters" value={q} onChange={(e) => setQ(e.target.value)} data-autofocus />
      <div className="menu" style={{ padding: 0, maxHeight: 280, overflow: 'auto' }}>
        {options.map((o) => <button key={o.c} type="button" onClick={() => reassign(d.trackId, o.c)}>{o.title}</button>)}
        {!options.length ? <p className="hint">No free parameter matches.</p> : null}
      </div>
    </Dialog>
  );
}

/** Dialogs owned by later modules (connect, calibrate, morph, midi) register here. */
const extra: Partial<Record<NonNullable<DialogState>['type'], (d: NonNullable<DialogState>) => React.ReactNode>> = {};
export function registerDialog<T extends NonNullable<DialogState>['type']>(type: T, render: (d: Extract<DialogState, { type: T }>) => React.ReactNode): void {
  extra[type] = render as (d: NonNullable<DialogState>) => React.ReactNode;
}

export function Dialogs({ dialog }: { dialog: DialogState }) {
  if (!dialog) return null;
  switch (dialog.type) {
    case 'help': return <Help />;
    case 'pickIfs': return <PickIfs d={dialog} />;
    case 'exportBlocked': return <ExportBlocked d={dialog} />;
    case 'exported': return <Exported d={dialog} />;
    case 'reassign': return <Reassign d={dialog} />;
    case 'connect': return <ConnectDialog />;
    case 'message': return <Dialog title={dialog.title} onClose={close} testId="dlg-message" footer={<Button kind="primary" onClick={close}>Close</Button>}><p style={{ whiteSpace: 'pre-wrap' }}>{dialog.body}</p></Dialog>;
    default: {
      const r = extra[dialog.type];
      return r ? <>{r(dialog)}</> : <Dialog title="Not available" onClose={close}><p>This part of Flamekeys is not in this build.</p></Dialog>;
    }
  }
}
