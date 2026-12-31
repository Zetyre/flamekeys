/** Top bar: the project, its files, undo, the animation settings, the curve data meter and the problems badge. */
import { useRef, useState } from 'react';
import { BUDGET, HARD_LIMIT } from '../../core/compile';
import { makeCtx } from '../../core/eval';
import { changeSettings, clearAnimation, exportChaos, openDialog, openExample, openGallery, redo, saveProject, undo, updateBaseDialog } from '../actions';
import { EXAMPLE_FLAMES } from '../example';
import { GALLERY } from '../gallery';
import { store, useStore } from '../store';
import { Button, IconButton, NumberField, Popover, Prop, Select } from './controls';
import { Icon, Logo } from './icons';
import { MorphButton } from './Morph';
import { MusicButton } from './Music';

function SettingsPopover({ anchor, onClose }: { anchor: HTMLElement | null; onClose: () => void }) {
  const { settings, project } = useStore((s) => ({ settings: s.project.settings, project: s.project }));
  const flame = makeCtx(project).flame;
  const frames = Math.round(settings.length * settings.fps);
  return (
    <Popover anchor={anchor} onClose={onClose} label="Animation settings">
      <div className="section-title">Animation</div>
      <Prop label="Length" title="Whole seconds: Chaotica stops rendering on a fractional length.">
        <NumberField label="Length in seconds" value={settings.length} integer min={1} max={3600} unit="s" step={0.05} onChange={(v) => changeSettings({ length: v }, 'Change length')} onStart={() => store.beginGesture('Change length')} onEnd={() => store.endGesture()} testId="set-length" />
      </Prop>
      <Prop label="Frame rate">
        <NumberField label="Frames per second" value={settings.fps} min={1} max={240} unit="fps" step={0.1} integer onChange={(v) => changeSettings({ fps: v }, 'Change frame rate')} onStart={() => store.beginGesture('Change frame rate')} onEnd={() => store.endGesture()} testId="set-fps" />
      </Prop>
      <Prop label="Exposure" title="Motion blur: how long the shutter stays open, in seconds. Written to the file; not previewed.">
        <NumberField label="Exposure time in seconds" value={settings.exposureTime} min={0} max={10} unit="s" step={0.0005} digits={5} onChange={(v) => changeSettings({ exposureTime: v }, 'Change exposure')} onStart={() => store.beginGesture('Change exposure')} onEnd={() => store.endGesture()} />
      </Prop>
      <Prop label="Shutter shape">
        <Select label="Exposure shape" value={settings.exposureShape} options={['uniform', 'triangular']} onChange={(v) => changeSettings({ exposureShape: v }, 'Change exposure shape')} />
      </Prop>
      <div className="section-title" style={{ marginTop: 4 }}>Picture</div>
      <Prop label="Width" title="Leave as it is to keep the size in the file.">
        <NumberField label="Picture width" value={settings.imageWidth ?? flame.imaging.width} integer min={16} max={32768} unit="px" step={1} onChange={(v) => changeSettings({ imageWidth: v === flame.imaging.width ? null : v }, 'Change picture size')} onStart={() => store.beginGesture('Change picture size')} onEnd={() => store.endGesture()} />
      </Prop>
      <Prop label="Height">
        <NumberField label="Picture height" value={settings.imageHeight ?? flame.imaging.height} integer min={16} max={32768} unit="px" step={1} onChange={(v) => changeSettings({ imageHeight: v === flame.imaging.height ? null : v }, 'Change picture size')} onStart={() => store.beginGesture('Change picture size')} onEnd={() => store.endGesture()} />
      </Prop>
      <p className="hint">{frames} frames. Chaotica renders {settings.length} s at {settings.fps} fps.</p>
    </Popover>
  );
}

function Meter() {
  const info = useStore((s) => s.compileInfo);
  const used = info?.totalCost ?? 0;
  const level = used > HARD_LIMIT ? 'err' : used > BUDGET ? 'warn' : '';
  return (
    <div className={`meter ${level}`} role="meter" aria-label="Curve data" aria-valuemin={0} aria-valuemax={HARD_LIMIT} aria-valuenow={used} data-testid="meter"
      title={`Curve data: ${used.toLocaleString('en-US')} of ${HARD_LIMIT.toLocaleString('en-US')} numbers.\nChaotica stores every curve in one table of 65,536 numbers; Flamekeys keeps exports under ${BUDGET.toLocaleString('en-US')}.`}>
      <div className="meter-bar"><div className="meter-fill" style={{ width: `${Math.min(100, (used / HARD_LIMIT) * 100)}%` }} /><div className="meter-mark" /></div>
      <span className="meter-text">{used.toLocaleString('en-US')}<span style={{ color: 'var(--fg-3)' }}> / 65,536</span></span>
    </div>
  );
}

function ProblemsBadge() {
  const problems = useStore((s) => s.problems);
  const n = { error: 0, warning: 0, info: 0 };
  for (const p of problems) n[p.level]++;
  const label = problems.length ? `${n.error} errors, ${n.warning} warnings, ${n.info} notes` : 'No problems';
  return (
    <button type="button" className="btn" aria-label={`Problems: ${label}`} title={label} data-testid="problems-badge" onClick={() => store.ui({ inspectorTab: 'problems' })}>
      {problems.length === 0 ? <span className="badge c-ok"><span className="dot ok" />OK</span> : null}
      {n.error ? <span className="badge c-err"><span className="dot err" />{n.error}</span> : null}
      {n.warning ? <span className="badge c-warn"><span className="dot warn" />{n.warning}</span> : null}
      {n.info ? <span className="badge c-info"><span className="dot info" />{n.info}</span> : null}
    </button>
  );
}

export function TopBar() {
  const { name, canUndo, canRedo, dirty, settings, undoLabel, redoLabel } = useStore((s) => ({
    name: s.project.name, canUndo: s.past.length > 0, canRedo: s.future.length > 0, dirty: s.project !== s.saved, settings: s.project.settings,
    undoLabel: s.past[s.past.length - 1]?.label, redoLabel: s.future[s.future.length - 1]?.label,
  }));
  const [pop, setPop] = useState<'settings' | 'more' | null>(null);
  const settingsBtn = useRef<HTMLButtonElement>(null);
  const moreBtn = useRef<HTMLSpanElement>(null);
  const menu = (f: () => void) => () => { setPop(null); f(); };
  return (
    <header className="topbar">
      <div className="brand"><Logo /><span>Flamekeys</span></div>
      <input className="project-name" aria-label="Project name" value={name} spellCheck={false} data-testid="project-name"
        onChange={(e) => store.apply('Rename project', (p) => ({ ...p, name: e.target.value }))} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }} />
      {dirty ? <span className="dirty" title="Changes not saved to a file (the session is kept in this browser)" /> : null}
      <span className="sep" />
      <Button icon="open" onClick={() => void openDialog()} title="Open a .chaos or .flamekeys file (Ctrl+O). You can also drop a file anywhere." testId="open">Open</Button>
      <Button icon="save" onClick={saveProject} title="Save the project as a .flamekeys file (Ctrl+S)" testId="save">Save</Button>
      <Button icon="export" kind="primary" onClick={() => void exportChaos()} title="Write the .chaos file for Chaotica (Ctrl+E)" testId="export">Export</Button>
      <span className="sep" />
      <IconButton icon="undo" label="Undo" title={canUndo ? `Undo: ${undoLabel} (Ctrl+Z)` : 'Nothing to undo'} disabled={!canUndo} onClick={undo} testId="undo" />
      <IconButton icon="redo" label="Redo" title={canRedo ? `Redo: ${redoLabel} (Ctrl+Y)` : 'Nothing to redo'} disabled={!canRedo} onClick={redo} testId="redo" />
      <span className="sep" />
      <button ref={settingsBtn} type="button" className={`btn${pop === 'settings' ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={pop === 'settings'} title="Animation settings" data-testid="settings"
        onClick={() => setPop(pop === 'settings' ? null : 'settings')}>
        <Icon name="sliders" />
        <span className="anim-summary">{settings.length} s<span style={{ color: 'var(--fg-3)' }}>·</span>{settings.fps} fps</span>
      </button>
      {pop === 'settings' ? <SettingsPopover anchor={settingsBtn.current} onClose={() => setPop(null)} /> : null}
      <MusicButton />
      <MorphButton />
      <span className="spacer" />
      <Meter />
      <ProblemsBadge />
      <span className="sep" />
      <span ref={moreBtn}><IconButton icon="dots" label="More" on={pop === 'more'} onClick={() => setPop(pop === 'more' ? null : 'more')} testId="more" /></span>
      {pop === 'more' ? (
        <Popover anchor={moreBtn.current} onClose={() => setPop(null)} label="More" className="menu" align="right">
          <button type="button" onClick={menu(() => void updateBaseDialog())} data-testid="menu-update-base"><Icon name="refresh" />Update base from Chaotica…</button>
          <button type="button" onClick={menu(() => store.ui({ dialog: { type: 'connect' } }))} data-testid="menu-connect"><Icon name="plug" />Connect Chaotica…</button>
          <div className="menu-sep" />
          {EXAMPLE_FLAMES.map((f, i) => (
            <button key={f.name} type="button" onClick={menu(() => openExample(i))} data-testid={`menu-example-${i}`}><Icon name="flame" />Example: {f.name}{i === 0 ? ' (animated)' : ''}</button>
          ))}
          {GALLERY.map((g, i) => (
            <button key={g.name} type="button" onClick={menu(() => openGallery(i))} data-testid={`menu-gallery-${i}`}><Icon name="flame" />Example: {g.name} (animated loop)</button>
          ))}
          <div className="menu-sep" />
          <button type="button" onClick={menu(() => clearAnimation())}><Icon name="trash" />Clear all animation</button>
          <div className="menu-sep" />
          <button type="button" onClick={menu(() => store.ui({ dialog: { type: 'calibrate' } }))} data-testid="menu-calibrate"><Icon name="frame" />Calibrate…</button>
          <div className="menu-sep" />
          <button type="button" onClick={menu(() => { moreBtn.current?.querySelector('button')?.focus(); store.ui({ dialog: { type: 'tips' } }); })} data-testid="menu-tips"><Icon name="flame" />Tips…</button>
          <button type="button" onClick={menu(() => store.ui({ dialog: { type: 'help' } }))}><Icon name="help" />Shortcuts<span className="kbd">?</span></button>
          <button type="button" onClick={menu(() => store.ui({ dialog: { type: 'about' } }))} data-testid="menu-about"><Icon name="help" />About and licence…</button>
        </Popover>
      ) : null}
    </header>
  );
}
