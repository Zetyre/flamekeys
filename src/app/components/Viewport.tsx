/** Centre: the picture, what is drawn over it, and the playback controls. */
import { useEffect, useRef, useState } from 'react';
import { PreviewEngine, PreviewStatus } from '../preview/engine';
import { store, useStore } from '../store';
import { Check, IconButton, Select } from './controls';
import { Icon } from './icons';
import { Transport } from './Transport';

/** The running preview, for the end-to-end tests. */
export const previewDebug: { engine: PreviewEngine | null } = { engine: null };

function Stage() {
  const stage = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const gl = useRef<HTMLCanvasElement>(null);
  const ov = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<PreviewStatus>({ error: null, notPreviewed: [] });
  const exported = useStore((s) => s.ui.previewExported);

  useEffect(() => {
    const engine = new PreviewEngine(stage.current!, box.current!, gl.current!, ov.current!, setStatus);
    previewDebug.engine = engine;
    return () => { previewDebug.engine = null; engine.dispose(); };
  }, []);

  const missing = status.notPreviewed;
  return (
    <div className="stage" ref={stage}>
      <div className="picture" ref={box}>
        <canvas ref={gl} className="gl" data-testid="preview" aria-label="Preview of the flame at the playhead" role="img" />
        <canvas ref={ov} className="overlay" data-testid="overlay" />
      </div>
      {status.error ? <p className="stage-error" role="status">{status.error}</p> : null}
      <p className="stage-note">The look is approximate. The motion is exact.</p>
      <div className="stage-badges">
        {exported ? <span className="pill" title="The picture is drawn from the curves the export will write, not from the tracks.">exported curves</span> : null}
        {missing.length ? (
          <button type="button" className="pill warn" data-testid="not-previewed" onClick={() => store.ui({ dialog: { type: 'connect' } })}
            title={`Drawn as linear in the preview (the export is not affected):\n${missing.map((m) => `${m.name}: ${m.reason}`).join('\n')}\n\nClick to connect your Chaotica library.`}>
            <Icon name="warn" size={12} />{missing.length} not previewed
          </button>
        ) : null}
      </div>
    </div>
  );
}

function ViewOptions() {
  const { quality, overlays, exported } = useStore((s) => ({ quality: s.ui.quality, overlays: s.ui.overlays, exported: s.ui.previewExported }));
  const toggle = (k: keyof typeof overlays) => store.ui({ overlays: { ...overlays, [k]: !overlays[k] } });
  return (
    <>
      <IconButton icon="triangle" label="Iterator triangles" title="Iterator triangles: drag the dot to move, a corner to turn and scale (Shift: turn only, Alt: one axis)" on={overlays.gizmos} onClick={() => toggle('gizmos')} testId="ov-gizmos" />
      <IconButton icon="camera" label="Camera frame" title="Camera frame: drag the picture to move the camera, wheel to zoom, the corner arc to rotate" on={overlays.camera} onClick={() => toggle('camera')} testId="ov-camera" />
      <IconButton icon="path" label="Motion paths" title="Motion path of the selected offset or camera position, with a dot per key (drag a dot)" on={overlays.paths} onClick={() => toggle('paths')} testId="ov-paths" />
      <IconButton icon="frame" label="Safe-frame guides" title="Safe-frame guides" on={overlays.guides} onClick={() => toggle('guides')} testId="ov-guides" />
      <span className="sep" />
      <Check checked={exported} onChange={(v) => store.ui({ previewExported: v })} title="Draw the picture from the curves the export will write instead of from the tracks">Exported</Check>
      <Select label="Preview quality" value={quality} testId="quality" options={[{ value: 'draft', label: 'Draft' }, { value: 'normal', label: 'Normal' }, { value: 'fine', label: 'Fine' }]} onChange={(v) => store.ui({ quality: v })} />
    </>
  );
}

export function Viewport() {
  return (
    <section className="viewport" aria-label="Preview">
      <Stage />
      <Transport><ViewOptions /></Transport>
    </section>
  );
}
