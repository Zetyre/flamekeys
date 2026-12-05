/** Right panel: the selected keys, the selected track with its modifiers, or the settings and the problems. */
import { useMemo, useState } from 'react';
import { channelsOf, splitChannel } from '../../core/chaos';
import type { Problem } from '../../core/checks';
import * as edit from '../../core/edit';
import { channelValue, makeCtx } from '../../core/eval';
import type { Project } from '../../core/project';
import { EASE_DIRS, EASE_NAMES, EaseDir, EaseName, Extrap, Interp, Key, Modifier, Track } from '../../core/tracks';
import { addModifier, changeSettings, changeValue, clearAnimation, deleteSelected, fps, keyAtPlayhead, reverseSelected, runFix, selectChannels, setMuted, setPlayhead } from '../actions';
import { metaText, paramMeta } from '../library';
import { channelTitle, isAnimatedTrack, trackMap } from '../rows';
import { store, useStore } from '../store';
import { Button, Check, IconButton, NumberField, Prop, Seg, Select } from './controls';
import { stepOf, unitOf } from './Tree';

const gesture = (label: string) => ({ onStart: () => store.beginGesture(label), onEnd: () => store.endGesture() });

// ---------------------------------------------------------------- problems

const LEVEL_DOT = { error: 'err', warning: 'warn', info: 'info' } as const;

function goTo(p: Problem): void {
  const flame = makeCtx(store.get().project).flame;
  if (p.time !== undefined) setPlayhead(p.time, false);
  const param = p.path ? flame.byPath.get(p.path) : undefined;
  if (param) selectChannels(channelsOf(param));
  if (param) store.ui({ inspectorTab: 'inspect', selectedKeys: new Set() });
}

export function ProblemItem({ p }: { p: Problem }) {
  const flame = makeCtx(store.get().project).flame;
  const where = p.path && flame.byPath.get(p.path) ? channelTitle(flame, channelsOf(flame.byPath.get(p.path)!)[0]).replace(/ [XY]$/, '') : null;
  return (
    <div className="problem" data-check={p.check} data-level={p.level}>
      <span className={`dot ${LEVEL_DOT[p.level]}`} role="img" aria-label={p.level} />
      <div className="problem-title">{p.title}</div>
      <div className="problem-detail">{p.detail}</div>
      {where || p.time !== undefined ? (
        <div className="problem-detail">
          <button type="button" className="linkish" onClick={() => goTo(p)}>{where ?? 'Go'}{p.time !== undefined ? ` at ${p.time.toFixed(2)} s` : ''}</button>
        </div>
      ) : null}
      {p.list?.length ? <div className="problem-list">{p.list.slice(0, 12).map((l, i) => <div key={i}>{l}</div>)}{p.list.length > 12 ? <div>and {p.list.length - 12} more</div> : null}</div> : null}
      {p.fixes.length ? (
        <div className="problem-actions">
          {p.fixes.map((f, i) => <Button key={i} kind="line" small onClick={() => runFix(f.action)}>{f.label}</Button>)}
        </div>
      ) : null}
    </div>
  );
}

export function ProblemList() {
  const problems = useStore((s) => s.problems);
  if (!problems.length) {
    return <div className="empty" role="status"><h3>No problems</h3><p>Flamekeys checks the export while you work: the limits of Chaotica's curve table, values that render blank, transforms a renderer may not have.</p></div>;
  }
  return <div data-testid="problems">{problems.map((p, i) => <ProblemItem key={`${p.check}:${p.path ?? ''}:${i}`} p={p} />)}</div>;
}

// ---------------------------------------------------------------- keys

const INTERP_KINDS: { value: string; label: string }[] = [
  { value: 'smooth', label: 'Smooth' }, { value: 'linear', label: 'Linear' }, { value: 'hold', label: 'Hold' }, { value: 'bezier', label: 'Bezier (handles)' },
  ...EASE_NAMES.map((n) => ({ value: n, label: `Ease: ${n}` })),
];

function KeySection({ project, ids }: { project: Project; ids: Set<string> }) {
  const flame = makeCtx(project).flame;
  const picked = useMemo(() => {
    const out: { key: Key; track: Track }[] = [];
    for (const t of project.tracks) if (!t.missing) for (const k of edit.shownKeys(t)) if (ids.has(k.id)) out.push({ key: k, track: t });
    return out;
  }, [project, ids]);
  if (!picked.length) return null;
  const first = picked[0].key;
  const f = fps();
  const mixedT = picked.some((x) => Math.abs(x.key.t - first.t) > 1e-9);
  const mixedV = picked.some((x) => x.key.v !== first.v);
  const mixedI = picked.some((x) => x.key.interp !== first.interp);
  const params = picked.map((x) => splitChannel(flame, x.track.channel)?.param);
  const allAngles = params.every((p) => p && (p.role === 'angle' || p.role === 'rotate'));
  const anyNative = picked.some((x) => !!x.track.native);
  const [stagger, setStagger] = useState(2);
  const iterators = new Set(picked.map((x) => /^iterators[(d+)]/.exec(x.track.channel)?.[1] ?? 'camera')).size;
  const handled = picked.some((x) => x.key.ho || x.key.hi);
  const [easeName, easeDir] = first.interp.includes('-') ? (first.interp.split('-') as [EaseName, EaseDir]) : [null, null];
  const kind = easeName ?? first.interp;
  const base = () => (store.inGesture ? store.gestureStart() : store.get().project);
  const move = (dt: number, dv: number, label: string) => store.commit(label, edit.moveKeys(base(), ids, dt, dv));
  const setInterp = (i: Interp) => store.apply('Change interpolation', (p) => edit.setKeyProps(p, ids, { interp: i }));
  const p0 = params[0];
  /** The first key's time or value before the running drag began. */
  const start = (prop: 't' | 'v'): number => {
    const tr = base().tracks.find((t) => t.id === picked[0].track.id) ?? picked[0].track;
    return edit.shownKeys(tr).find((k) => k.id === first.id)?.[prop] ?? first[prop];
  };
  return (
    <div className="section" data-testid="key-section">
      <div className="section-title">{picked.length === 1 ? 'Key' : `${picked.length} keys`}<span className="spacer" />
        <IconButton icon="trash" label="Delete keys" title="Delete (Del)" small onClick={deleteSelected} />
      </div>
      <Prop label="Time">
        <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
          <NumberField label="Key time in seconds" value={first.t} mixed={mixedT} min={0} unit="s" step={1 / f / 4} digits={4} testId="key-time" {...gesture('Move keys')} onChange={(v) => move(v - start('t'), 0, 'Move keys')} />
          <NumberField label="Key time in frames" value={first.t * f} mixed={mixedT} min={0} unit="f" step={0.05} digits={2} {...gesture('Move keys')} onChange={(v) => move(v / f - start('t'), 0, 'Move keys')} />
        </div>
      </Prop>
      <Prop label="Value">
        <NumberField label="Key value" value={first.v} mixed={mixedV} unit={p0 ? unitOf(p0) : undefined} step={p0 ? stepOf(p0) : undefined} digits={5} testId="key-value" {...gesture('Change key value')} onChange={(v) => move(0, v - start('v'), 'Change key value')} />
      </Prop>
      <Prop label="To next key" title="How the value travels from this key to the next one.">
        <select className="field" aria-label="Interpolation" data-testid="key-interp" value={mixedI ? '' : kind} onChange={(e) => { const v = e.target.value; if (!v) return; setInterp((EASE_NAMES as readonly string[]).includes(v) ? (`${v}-${easeDir ?? 'inout'}` as Interp) : (v as Interp)); }}>
          {mixedI ? <option value="">Mixed</option> : null}
          {INTERP_KINDS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </Prop>
      {easeName && !mixedI ? (
        <Prop label="Easing">
          <Seg label="Easing direction" value={easeDir!} options={EASE_DIRS.map((d) => ({ value: d, label: d === 'inout' ? 'In-out' : d === 'in' ? 'In' : 'Out' }))} onChange={(d) => setInterp(`${easeName}-${d}` as Interp)} />
        </Prop>
      ) : null}
      {allAngles ? (
        <div className="prop-row">
          <Button kind="line" small onClick={() => store.apply('Turn key', (p) => edit.turnKey(p, ids, -1))} title="Subtract 360 degrees: the same picture at this key, one more turn on the way to it">−1 turn</Button>
          <Button kind="line" small onClick={() => store.apply('Turn key', (p) => edit.turnKey(p, ids, 1))} title="Add 360 degrees">+1 turn</Button>
          <Button kind="line" small onClick={() => store.apply('Shortest way', (p) => edit.turnKey(p, ids, 'shortest'))} title="Bring this key within half a turn of the key before it">Shortest way</Button>
        </div>
      ) : null}
      {picked.length > 1 ? (
        <div className="prop-row">
          <Button kind="line" small onClick={reverseSelected} title="Mirror the selected keys in time">Reverse</Button>
        </div>
      ) : null}
      {iterators > 1 ? (
        <Prop label="Stagger" title="Delay the selected keys of each iterator by this many frames more than the one before: the same move, one after another.">
          <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
            <NumberField label="Stagger in frames" value={stagger} unit="f" step={0.1} integer testId="stagger-frames" onChange={setStagger} />
            <Button kind="line" small testId="stagger-apply" onClick={() => store.apply('Stagger keys', (p) => edit.staggerKeys(p, ids, stagger / f))}>Stagger</Button>
          </div>
        </Prop>
      ) : null}
      {handled ? (
        <Check checked={!!first.broken} onChange={(broken) => store.apply(broken ? 'Break handles' : 'Join handles', (p) => edit.setKeyProps(p, ids, { broken }))} title="Broken: the two handles of a key move on their own (Alt+drag a handle in the curve view does the same).">Broken handles</Check>
      ) : null}
      {anyNative ? <p className="hint">These knots belong to a curve from the file. It is written back unchanged until you edit it; the first edit turns it into keys.</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- modifiers

const MOD_NAMES: Record<Modifier['type'], string> = { osc: 'Oscillator', noise: 'Noise', audio: 'Audio follower', link: 'Link', clamp: 'Clamp', loopable: 'Loopable' };

function ModifierCard({ channel, m, index, count, project }: { channel: string; m: Modifier; index: number; count: number; project: Project }) {
  const up = (props: Partial<Modifier>, label = `Change ${MOD_NAMES[m.type].toLowerCase()}`) => store.apply(label, (p) => edit.updateModifier(p, channel, m.id, props));
  const g = gesture(`Change ${MOD_NAMES[m.type].toLowerCase()}`);
  const flame = makeCtx(project).flame;
  const param = splitChannel(flame, channel)?.param;
  const unit = param ? unitOf(param) : undefined;
  return (
    <div className={`mod${m.on ? '' : ' off'}`} data-testid={`mod-${m.type}`}>
      <div className="mod-head">
        <Check checked={m.on} onChange={(on) => up({ on }, on ? 'Enable modifier' : 'Disable modifier')}>{MOD_NAMES[m.type]}</Check>
        <span className="spacer" />
        <IconButton icon="up" label="Move up" small disabled={index === 0} onClick={() => store.apply('Reorder modifiers', (p) => edit.moveModifier(p, channel, m.id, -1))} />
        <IconButton icon="down" label="Move down" small disabled={index === count - 1} onClick={() => store.apply('Reorder modifiers', (p) => edit.moveModifier(p, channel, m.id, 1))} />
        <IconButton icon="close" label={`Remove ${MOD_NAMES[m.type]}`} small onClick={() => store.apply('Remove modifier', (p) => edit.removeModifier(p, channel, m.id))} />
      </div>
      {m.type === 'osc' ? (
        <>
          <Prop label="Shape"><Select label="Wave shape" value={m.shape} options={['sine', 'triangle', 'saw', 'square']} onChange={(shape) => up({ shape })} /></Prop>
          <Prop label={m.unit === 'hz' ? 'Rate' : 'Cycle'} title={m.unit === 'hz' ? 'Cycles per second' : 'Length of one cycle in beats'}>
            <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
              <NumberField label="Rate" value={m.rate} min={0.001} step={0.005} {...g} onChange={(rate) => up({ rate })} testId="osc-rate" />
              <Seg label="Rate unit" value={m.unit} options={[{ value: 'hz', label: 'Hz' }, { value: 'beats', label: 'Beats' }]} onChange={(u) => up({ unit: u, rate: u === 'beats' ? Math.max(0.25, Math.round((project.tempo.bpm / 60 / Math.max(m.rate, 1e-3)) * 4) / 4) : Math.max(0.01, project.tempo.bpm / 60 / Math.max(m.rate, 1e-3)) })} />
            </div>
          </Prop>
          <Prop label="Amplitude"><NumberField label="Amplitude" value={m.amp} unit={unit} {...g} onChange={(amp) => up({ amp })} testId="osc-amp" /></Prop>
          <Prop label="Phase" title="Where in the cycle it starts, 0 to 1"><NumberField label="Phase" value={m.phase} min={0} max={1} step={0.004} {...g} onChange={(phase) => up({ phase })} /></Prop>
          <Check checked={!!m.env} onChange={(on) => up({ env: on ? { start: 0, end: project.settings.length, fadeIn: 0.5, fadeOut: 0.5 } : null })}>Limit to a time range</Check>
          {m.env ? (
            <>
              <Prop label="From / to">
                <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
                  <NumberField label="Envelope start" value={m.env.start} min={0} unit="s" step={0.02} {...g} onChange={(start) => up({ env: { ...m.env!, start } })} />
                  <NumberField label="Envelope end" value={m.env.end} min={0} unit="s" step={0.02} {...g} onChange={(end) => up({ env: { ...m.env!, end } })} />
                </div>
              </Prop>
              <Prop label="Fade in / out">
                <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
                  <NumberField label="Fade in" value={m.env.fadeIn} min={0} unit="s" step={0.01} {...g} onChange={(fadeIn) => up({ env: { ...m.env!, fadeIn } })} />
                  <NumberField label="Fade out" value={m.env.fadeOut} min={0} unit="s" step={0.01} {...g} onChange={(fadeOut) => up({ env: { ...m.env!, fadeOut } })} />
                </div>
              </Prop>
            </>
          ) : null}
        </>
      ) : null}
      {m.type === 'noise' ? (
        <>
          <Prop label="Amount"><NumberField label="Noise amount" value={m.amp} unit={unit} {...g} onChange={(amp) => up({ amp })} /></Prop>
          <Prop label="Rate" title="Changes of direction per second"><NumberField label="Noise rate" value={m.rate} min={0.01} step={0.01} {...g} onChange={(rate) => up({ rate })} /></Prop>
          <Prop label="Seed">
            <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
              <NumberField label="Seed" value={m.seed} integer min={0} step={0.2} {...g} onChange={(seed) => up({ seed })} />
              <IconButton icon="dice" label="New seed" small onClick={() => up({ seed: Math.floor(Math.random() * 100000) }, 'Roll seed')} />
            </div>
          </Prop>
        </>
      ) : null}
      {m.type === 'audio' ? (
        <>
          <Prop label="Band"><Select label="Band" value={m.band} options={[{ value: 'low', label: 'Low' }, { value: 'mid', label: 'Mid' }, { value: 'high', label: 'High' }, { value: 'full', label: 'Full' }]} onChange={(band) => up({ band })} /></Prop>
          <Prop label="Amount" title="Added to the value when the band is at full energy"><NumberField label="Amount" value={m.amount} unit={unit} {...g} onChange={(amount) => up({ amount })} /></Prop>
          <Prop label="Attack"><NumberField label="Attack" value={m.attack} min={0} unit="s" step={0.002} {...g} onChange={(attack) => up({ attack })} /></Prop>
          <Prop label="Release"><NumberField label="Release" value={m.release} min={0} unit="s" step={0.005} {...g} onChange={(release) => up({ release })} /></Prop>
          {!project.audio?.bands ? <p className="hint">No audio is loaded yet, so this adds nothing.</p> : null}
        </>
      ) : null}
      {m.type === 'link' ? (
        <>
          <Prop label="Follows">
            <select className="field" aria-label="Source parameter" value={m.source} onChange={(e) => up({ source: e.target.value })}>
              {flame.params.filter((p) => p.animatable || channelsOf(p).includes(m.source)).flatMap((p) => channelsOf(p)).filter((c) => c !== channel).map((c) => <option key={c} value={c}>{channelTitle(flame, c)}</option>)}
            </select>
          </Prop>
          <Prop label="Factor"><NumberField label="Factor" value={m.factor} step={0.01} {...g} onChange={(factor) => up({ factor })} /></Prop>
          <Prop label="Offset"><NumberField label="Offset" value={m.offset} unit={unit} {...g} onChange={(offset) => up({ offset })} /></Prop>
          <p className="hint">The value becomes factor × source + offset. Keys on this track are ignored while the link is on.</p>
        </>
      ) : null}
      {m.type === 'clamp' ? (
        <>
          <Prop label="Minimum">
            <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
              <Check checked={m.min !== null} onChange={(on) => up({ min: on ? 0 : null })}><span className="sr-only">Limit below</span></Check>
              {m.min !== null ? <NumberField label="Minimum" value={m.min} unit={unit} {...g} onChange={(min) => up({ min })} /> : <span className="hint">none</span>}
            </div>
          </Prop>
          <Prop label="Maximum">
            <div className="prop-row" style={{ flexWrap: 'nowrap' }}>
              <Check checked={m.max !== null} onChange={(on) => up({ max: on ? 1 : null })}><span className="sr-only">Limit above</span></Check>
              {m.max !== null ? <NumberField label="Maximum" value={m.max} unit={unit} {...g} onChange={(max) => up({ max })} /> : <span className="hint">none</span>}
            </div>
          </Prop>
        </>
      ) : null}
      {m.type === 'loopable' ? <p className="hint">Oscillators and noise on this track use rates that fit the animation length a whole number of times, so the end meets the start.</p> : null}
    </div>
  );
}

// ---------------------------------------------------------------- track

const EXTRAPS: { value: Extrap; label: string }[] = [{ value: 'hold', label: 'Hold' }, { value: 'slope', label: 'Continue the slope' }, { value: 'loop', label: 'Loop' }, { value: 'pingpong', label: 'Ping-pong' }];
const ADDABLE: Modifier['type'][] = ['osc', 'noise', 'audio', 'link', 'clamp', 'loopable'];

function TrackSection({ project, channel, playhead, autoKey, extra }: { project: Project; channel: string; playhead: number; autoKey: boolean; extra?: React.ReactNode }) {
  const ctx = makeCtx(project);
  const sp = splitChannel(ctx.flame, channel);
  if (!sp) return null;
  const { param } = sp;
  const track = trackMap(project).get(channel);
  const animated = isAnimatedTrack(track);
  const title = channelTitle(ctx.flame, channel, 2);
  const canLog = param.role === 'zoom' || param.role === 'length';
  const meta = paramMeta(param);
  return (
    <div className="section" data-testid="track-section">
      <div className="section-title" title={channel}>{title}</div>
      <Prop label={animated && !autoKey ? 'Value (offsets track)' : 'Value'} title={animated && !autoKey ? 'Auto-key is off: a change moves every key of this track by the same amount.' : undefined}>
        <NumberField label={`Value of ${title}`} value={channelValue(ctx, channel, playhead)} unit={unitOf(param)} step={stepOf(param)} digits={5} readOnly={!param.animatable} testId="track-value"
          {...gesture(`Change ${param.label}`)} onChange={(v) => changeValue(channel, v, `Change ${param.label}`)} />
      </Prop>
      {!param.animatable ? <p className="hint">{param.readOnlyReason ?? 'Chaotica cannot animate this value.'}</p> : null}
      {meta ? (
        <div className="prop-row" data-testid="param-meta">
          <p className="hint" style={{ whiteSpace: 'pre-wrap', flex: 1 }}>{metaText(meta)}</p>
          {param.animatable ? <Button kind="line" small title="Set the value at the playhead to the transform's default" onClick={() => changeValue(channel, meta.def, `Reset ${param.label}`)}>Default</Button> : null}
        </div>
      ) : null}
      {track?.native ? (
        <>
          <p className="hint">Curve from the file ({track.native.knots.length} knots). It is written back unchanged until you edit it.</p>
          <div className="prop-row"><Button kind="line" small onClick={() => store.apply('Convert to keys', (p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === track.id ? edit.editable(t) : t)) }))}>Convert to keys</Button></div>
        </>
      ) : null}
      {track && track.keys.length ? (
        <>
          <Prop label="Before first key"><Select label="Before the first key" value={track.pre} options={EXTRAPS} onChange={(v) => store.apply('Change extrapolation', (p) => edit.setExtrap(p, channel, 'pre', v))} /></Prop>
          <Prop label="After last key"><Select label="After the last key" value={track.post} options={EXTRAPS} onChange={(v) => store.apply('Change extrapolation', (p) => edit.setExtrap(p, channel, 'post', v))} /></Prop>
        </>
      ) : null}
      {track && canLog && !track.native ? (
        <Check checked={!!track.log} onChange={(log) => store.apply('Change interpolation space', (p) => edit.setTrackProps(p, channel, { log }))} title="On: equal ratios in equal times (a zoom at constant speed). Off: equal differences.">Constant-speed (log) interpolation</Check>
      ) : null}
      {track ? <Check checked={!!track.muted} onChange={(m) => setMuted(channel, m)} title="A muted track is ignored by the preview and the export.">Mute</Check> : null}
      {param.animatable ? (
        <>
          <div className="section-title" style={{ marginTop: 4 }}>Modifiers</div>
          {track?.modifiers.map((m, i) => <ModifierCard key={m.id} channel={channel} m={m} index={i} count={track.modifiers.length} project={project} />)}
          <div className="chips" role="group" aria-label="Add a modifier">
            {ADDABLE.map((t) => <button key={t} type="button" className="chip" data-testid={`add-${t}`} onClick={() => addModifier(channel, t)}>+ {MOD_NAMES[t]}</button>)}
          </div>
          {extra}
          <div className="prop-row" style={{ marginTop: 4 }}>
            <Button kind="line" small icon="key" onClick={() => keyAtPlayhead([channel])} title="K">Key here</Button>
            {animated ? <Button kind="line" small icon="trash" onClick={() => clearAnimation([channel])}>Clear animation</Button> : null}
          </div>
        </>
      ) : null}
    </div>
  );
}

function ManySection({ project, channels, extra }: { project: Project; channels: string[]; extra?: React.ReactNode }) {
  const flame = makeCtx(project).flame;
  const tracks = trackMap(project);
  const animated = channels.filter((c) => isAnimatedTrack(tracks.get(c)));
  return (
    <div className="section" data-testid="many-section">
      <div className="section-title">{channels.length} parameters</div>
      <div className="problem-list" style={{ maxHeight: 110, overflow: 'auto' }}>{channels.map((c) => <div key={c}>{channelTitle(flame, c)}</div>)}</div>
      <div className="section-title" style={{ marginTop: 4 }}>Add to all</div>
      <div className="chips" role="group" aria-label="Add a modifier to all">
        {(['osc', 'noise', 'audio', 'clamp', 'loopable'] as Modifier['type'][]).map((t) => (
          <button key={t} type="button" className="chip" onClick={() => { store.beginGesture(`Add ${MOD_NAMES[t].toLowerCase()}`); channels.forEach((c) => addModifier(c, t)); store.endGesture(); }}>+ {MOD_NAMES[t]}</button>
        ))}
      </div>
      {extra}
      <div className="prop-row" style={{ marginTop: 4 }}>
        <Button kind="line" small icon="key" onClick={() => keyAtPlayhead(channels)} title="K">Key all here</Button>
        {animated.length ? <Button kind="line" small icon="trash" onClick={() => clearAnimation(animated)}>Clear animation</Button> : null}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- settings

function SettingsSection({ project }: { project: Project }) {
  const s = project.settings;
  const flame = makeCtx(project).flame;
  return (
    <div className="section" data-testid="settings-section">
      <div className="section-title">Export</div>
      <Prop label="Accuracy" title="How closely the exported curves must follow the tracks on every frame. Draft allows 4 times the normal error and uses less curve data; Exact allows a quarter.">
        <Seg label="Accuracy" value={s.tolerance} options={[{ value: 'draft', label: 'Draft' }, { value: 'normal', label: 'Normal' }, { value: 'exact', label: 'Exact' }]} onChange={(tolerance) => changeSettings({ tolerance }, 'Change accuracy')} />
      </Prop>
      <Prop label="Low efficiency" title="Warn when less than this share of the samples lands inside the picture.">
        <NumberField label="Efficiency warning threshold" value={s.efficiencyThreshold} min={0} max={50} unit="%" step={0.05} {...gesture('Change threshold')} onChange={(v) => changeSettings({ efficiencyThreshold: v }, 'Change threshold')} />
      </Prop>
      <Prop label="Licence check" title="Chaotica's licence tiers limit the picture size. Pick yours to be told when the export goes beyond it.">
        <Select label="Licence tier" value={s.licenceTier} options={[{ value: 'none', label: "Don't check" }, { value: 'free', label: 'Free' }, { value: 'hd', label: 'HD' }, { value: 'studio', label: 'Studio' }]} onChange={(licenceTier) => changeSettings({ licenceTier }, 'Change licence tier')} />
      </Prop>
      <p className="hint">{flame.name ? `“${flame.name}”: ` : ''}{flame.iterators.length} iterator{flame.iterators.length === 1 ? '' : 's'}, {flame.imaging.width} × {flame.imaging.height} px{flame.ifsCount > 1 ? `, flame ${flame.ifsIndex + 1} of ${flame.ifsCount} in the file` : ''}. Length, frame rate and exposure are in the top bar.</p>
    </div>
  );
}

// ---------------------------------------------------------------- panel

export function Inspector({ trackExtra, idleExtra }: { trackExtra?: (channels: string[]) => React.ReactNode; idleExtra?: React.ReactNode }) {
  const { project, selectedKeys, selectedChannels, tab, playhead, autoKey, count } = useStore((s) => ({
    project: s.project, library: s.libraryVersion, selectedKeys: s.ui.selectedKeys, selectedChannels: s.ui.selectedChannels, tab: s.ui.inspectorTab, playhead: s.ui.playhead, autoKey: s.ui.autoKey, count: s.problems.length,
  }));
  const flame = makeCtx(project).flame;
  const channels = selectedChannels.filter((c) => splitChannel(flame, c));
  const nothing = !selectedKeys.size && !channels.length;
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Inspector">
        <button type="button" role="tab" aria-selected={tab === 'inspect'} className={`tab${tab === 'inspect' ? ' on' : ''}`} onClick={() => store.ui({ inspectorTab: 'inspect' })}>Inspector</button>
        <button type="button" role="tab" aria-selected={tab === 'problems'} className={`tab${tab === 'problems' ? ' on' : ''}`} data-testid="tab-problems" onClick={() => store.ui({ inspectorTab: 'problems' })}>Problems{count ? <span className="count">{count}</span> : null}</button>
      </div>
      <div className="insp" role="tabpanel">
        {tab === 'problems' ? <ProblemList /> : (
          <>
            {selectedKeys.size ? <KeySection project={project} ids={selectedKeys} /> : null}
            {channels.length === 1 ? <TrackSection project={project} channel={channels[0]} playhead={playhead} autoKey={autoKey} extra={trackExtra?.(channels)} /> : null}
            {channels.length > 1 ? <ManySection project={project} channels={channels} extra={trackExtra?.(channels)} /> : null}
            {nothing ? (
              <>
                <SettingsSection project={project} />
                {idleExtra}
                <div className="section-title" style={{ padding: '12px 12px 4px' }}>Problems</div>
                <ProblemList />
              </>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
