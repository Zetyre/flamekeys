/** Help > Calibrate (spec 10): two files to render in Chaotica, and what their frames say about its curve law. */
import { useState } from 'react';
import { CAL, CalKind, CalResult, Calibration, MODELS, calibrationFlame, tensionConfirmed, wrapConfirmed } from '../../core/calibrate';
import { synthChaos } from '../../core/synth';
import { getCalibration, parseCalibration, readFrames, setCalibration } from '../calibration';
import { download, downloadBinary, pickFiles } from '../files';
import { store } from '../store';
import { Button, Dialog } from './controls';

const FILE = (kind: CalKind) => `flamekeys_calibration_${kind}.chaos`;
const fmt = (x: number) => (x >= 100 ? x.toFixed(0) : x >= 1 ? x.toFixed(2) : x.toPrecision(2));

/** The files of a dropped folder (or the dropped files themselves). */
async function droppedFiles(dt: DataTransfer): Promise<File[]> {
  const entries = Array.from(dt.items).map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.some((e) => e.isDirectory)) return Array.from(dt.files);
  const out: File[] = [];
  const walk = async (e: FileSystemEntry): Promise<void> => {
    if (e.isFile) { out.push(await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej))); return; }
    const reader = (e as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const b of batch) await walk(b);
    }
  };
  for (const e of entries) await walk(e);
  return out;
}

function ResultTable({ r }: { r: CalResult }) {
  const models = MODELS[r.kind];
  return (
    <>
      <p className={`cal-verdict ${r.verdict}`} role="status" data-testid={`cal-verdict-${r.kind}`}><b>{r.verdict === 'confirmed' ? 'Confirmed.' : r.verdict === 'other' ? 'Different.' : 'Not clear.'}</b> {r.reason}</p>
      <table className="plain cal-table">
        <thead><tr><th scope="col">Error (rms) of each candidate</th>{models.map((m) => <th scope="col" key={m.id} title={m.name}>{m.expected ? 'Flamekeys’ model' : m.id === 'ignored' ? 'No effect' : m.id === 'cardinal' ? 'Towards zero' : 'No wrap'}</th>)}<th scope="col" title="Three times the scatter of the frames where nothing moves">Noise limit</th></tr></thead>
        <tbody>
          {r.quantities.map((q) => (
            <tr key={q.quantity}>
              <th scope="row">{q.quantity} <span className="count">{q.unit}</span></th>
              {models.map((m) => { const f = q.fits.find((x) => x.model === m.id)!; return <td key={m.id} className={f.rms <= q.limit ? 'fits' : undefined}>{fmt(f.rms)}{f.rms <= q.limit ? ' ✓' : ''}</td>; })}
              <td>{fmt(q.limit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function FramesStep({ kind, result, onResult }: { kind: CalKind; result: CalResult | null; onResult: (r: CalResult) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const read = async (files: File[]) => {
    if (!files.length) return;
    setError(null);
    setBusy('Reading…');
    try { onResult(await readFrames(kind, files, (d, n) => setBusy(`Reading frame ${d} of ${n}…`))); } catch (e) { setError((e as Error).message); }
    setBusy(null);
  };
  return (
    <section className="cal-step">
      <h3>File {kind}<span className="count">{kind === 'A' ? 'tension 0, 0.5 and 1' : '“Wrap animation” on'}</span></h3>
      <div className={`cal-drop${over ? ' over' : ''}`} data-testid={`cal-drop-${kind}`}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void droppedFiles(e.dataTransfer).then(read); }}>
        <Button kind="line" small icon="save" testId={`cal-save-${kind}`} onClick={() => downloadBinary(FILE(kind), synthChaos(calibrationFlame(kind)))}>Save {FILE(kind)}</Button>
        <span className="hint">then drop the folder of its {CAL.length * CAL.fps} rendered frames here, or</span>
        <Button kind="line" small icon="open" disabled={!!busy} testId={`cal-frames-${kind}`} onClick={() => void pickFiles('image/*', true).then(read)}>Choose the frames…</Button>
      </div>
      {busy ? <p className="hint" role="status">{busy}</p> : null}
      {error ? <p className="cal-verdict unclear" role="alert" data-testid={`cal-error-${kind}`}>{error}</p> : null}
      {result && !busy ? <ResultTable r={result} /> : null}
    </section>
  );
}

export function CalibrateDialog() {
  const [cal, setCal] = useState<Calibration | null>(getCalibration());
  const [version, setVersion] = useState(cal?.chaotica ?? '');
  const close = () => store.ui({ dialog: null });
  const keep = (next: Calibration | null) => { setCal(next); setCalibration(next); };
  const withResult = (kind: CalKind) => (r: CalResult) => {
    const now = getCalibration();
    keep({ format: 'flamekeys-calibration', version: 1, chaotica: version.trim(), date: new Date().toISOString().slice(0, 10), A: now?.A ?? null, B: now?.B ?? null, [kind]: r });
  };
  const load = async () => {
    const [f] = await pickFiles('.json,application/json');
    if (!f) return;
    try { const c = parseCalibration(await f.text()); setVersion(c.chaotica); keep(c); } catch (e) { store.ui({ dialog: { type: 'message', title: 'This file could not be used', body: (e as Error).message } }); }
  };
  const tension = tensionConfirmed(cal);
  const wrap = wrapConfirmed(cal);
  return (
    <Dialog title="Calibrate against your Chaotica" onClose={close} wide testId="dlg-calibrate"
      footer={<>
        <Button kind="line" onClick={() => void load()} title="A result someone else measured on the same Chaotica version">Load a result…</Button>
        <Button kind="line" disabled={!cal} testId="cal-export" onClick={() => cal && download('flamekeys_calibration.json', JSON.stringify({ ...cal, chaotica: version.trim() }, null, 2), 'application/json')}>Save the result</Button>
        <Button kind="line" disabled={!cal} onClick={() => keep(null)}>Forget</Button>
        <Button kind="primary" onClick={close}>Done</Button>
      </>}>
      <p>Flamekeys works without this. Its curve law was measured on Chaotica 2.2.2 for knots with tension 0, which is all it writes. Two things were never measured: what a tension other than 0 does, and how a curve repeats when “Wrap animation” is on. Two small renders settle both for your version.</p>
      <ol className="cal-how">
        <li>Save the two files below. Each is two blurred dots, 6 s at 10 fps, {CAL.size} px.</li>
        <li>Open one in Chaotica and choose Render › Render Animation. Do not change the size. Chaotica names the frames frame000000.png and so on for every file, so when the render is done, move its {CAL.length * CAL.fps} frames into a folder of their own before you open the other file.</li>
        <li>Give each folder back here. Nothing leaves this computer.</li>
      </ol>
      <label className="cal-version">Chaotica version <input className="field" value={version} placeholder="for example 2.2.2" aria-label="Chaotica version" onChange={(e) => setVersion(e.target.value)} onKeyDown={(e) => e.stopPropagation()} /><span className="hint">It is kept with the result, for whoever you share it with.</span></label>
      <FramesStep kind="A" result={cal?.A ?? null} onResult={withResult('A')} />
      <FramesStep kind="B" result={cal?.B ?? null} onResult={withResult('B')} />
      <section className="cal-step" data-testid="cal-effect">
        <h3>What this changes</h3>
        <ul className="cal-how">
          <li>{tension ? <><b>On:</b> linear moves and holds are written as straight segments (tension 1) with far fewer knots, and imported curves with tension carry no notice.</> : <>Straight segments (tension 1) stay <b>off</b>: every curve is written with tension 0, as measured. Imported curves that use tension keep their notice.</>}</li>
          <li>{wrap ? <><b>On:</b> files with “Wrap animation” are previewed without a notice.</> : <>Files with “Wrap animation” keep their notice: the preview of their curves follows a model that is not confirmed.</>}</li>
        </ul>
      </section>
    </Dialog>
  );
}
