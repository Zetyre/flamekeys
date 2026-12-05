/** Motions (spec 4.3): one click writes ordinary keys or modifiers for what is selected. Also the loop maker and the dice. */
import { useState } from 'react';
import { makeCtx } from '../../core/eval';
import { MOTION_NAMES, Motion, MotionKind, applyMotion, makeLoop, motionTargets, motionsFor, rollSeeds, seedsOf, setSeeds } from '../../core/motions';
import { store, useStore } from '../store';
import { Button, IconButton, NumberField, Prop } from './controls';

interface Field { key: string; label: string; def: number; min?: number; max?: number; step?: number; unit?: string; title?: string }

const FIELDS: Record<MotionKind, { hint: string; fields: Field[] }> = {
  spin: { hint: 'Turns the triangle at constant speed. Whole turns loop.', fields: [{ key: 'turns', label: 'Turns', def: 1, step: 0.05, title: 'Negative turns the other way' }] },
  orbit: { hint: 'The triangle circles the place where it is now.', fields: [{ key: 'radius', label: 'Radius', def: 0.2, min: 0, step: 0.005 }, { key: 'turns', label: 'Turns', def: 1, step: 0.05 }] },
  breathe: { hint: 'The triangle grows and shrinks around its size.', fields: [{ key: 'amount', label: 'Amount', def: 10, min: 0, max: 95, step: 0.2, unit: '%' }, { key: 'cycles', label: 'Cycles', def: 2, min: 0.25, step: 0.05 }] },
  drift: { hint: 'Slow, smooth wandering. Amount 1 is a gentle drift for each kind of value.', fields: [{ key: 'amount', label: 'Amount', def: 1, min: 0, step: 0.02 }] },
  colourCycle: { hint: 'The colour swings along the palette and back, staying inside it.', fields: [{ key: 'amount', label: 'Swing', def: 0.25, min: 0, max: 1, step: 0.005 }, { key: 'cycles', label: 'Cycles', def: 1, min: 0.25, step: 0.05 }] },
  push: { hint: 'Zooms at constant speed. Above 1 moves in, below 1 moves out.', fields: [{ key: 'factor', label: 'Zoom', def: 2, min: 0.01, step: 0.02, unit: '×' }] },
  cameraSpin: { hint: 'Turns the camera at constant speed.', fields: [{ key: 'turns', label: 'Turns', def: 1, step: 0.05 }] },
  spiralZoom: {
    hint: 'Zooms and turns about one point of the picture, which stays where it is. 0, 0 is the centre; the edges are at −1 and 1.',
    fields: [{ key: 'factor', label: 'Zoom', def: 2, min: 0.01, step: 0.02, unit: '×' }, { key: 'turns', label: 'Turns', def: 0.5, step: 0.05 }, { key: 'px', label: 'Point X', def: 0, min: -1, max: 1, step: 0.01 }, { key: 'py', label: 'Point Y', def: 0, min: -1, max: 1, step: 0.01 }],
  },
  shake: { hint: 'Handheld shake. Amount 1 moves the picture by about a fiftieth of its width.', fields: [{ key: 'amount', label: 'Amount', def: 1, min: 0, step: 0.02 }, { key: 'rate', label: 'Rate', def: 8, min: 0.1, step: 0.1, unit: 'Hz' }] },
};

function build(kind: MotionKind, v: Record<string, number>): Motion {
  const seed = Math.floor(Math.random() * 100000);
  switch (kind) {
    case 'spin': return { kind, turns: v.turns };
    case 'orbit': return { kind, radius: v.radius, turns: v.turns };
    case 'breathe': return { kind, amount: v.amount / 100, cycles: v.cycles };
    case 'drift': return { kind, amount: v.amount, seed };
    case 'colourCycle': return { kind, amount: v.amount, cycles: v.cycles };
    case 'push': return { kind, factor: v.factor };
    case 'cameraSpin': return { kind, turns: v.turns };
    case 'spiralZoom': return { kind, factor: v.factor, turns: v.turns, point: [v.px, v.py] };
    case 'shake': return { kind, amount: v.amount, rate: v.rate, seed };
  }
}

/** Where a motion is written: the loop region when it is on, otherwise the whole animation. */
function motionRange(): { t0: number; t1: number } | undefined {
  const { loop } = store.get().project;
  return loop.on && loop.end > loop.start ? { t0: loop.start, t1: loop.end } : undefined;
}

export function runMotion(motion: Motion, channels: string[]): void {
  const before = store.get().project;
  const targets = motionTargets(makeCtx(before).flame, motion.kind, channels);
  store.apply(MOTION_NAMES[motion.kind], (p) => applyMotion(p, motion, channels, motionRange()));
  if (store.get().project === before) { store.toast('Nothing to move here.'); return; }
  store.toast(`${MOTION_NAMES[motion.kind]}: ${targets.length} parameter${targets.length === 1 ? '' : 's'}. Ctrl+Z takes it back.`);
}

export function runLoopMaker(): void {
  const r = makeLoop(store.get().project);
  if (!r.changed) { store.toast('The animation already loops.'); return; }
  store.commit('Make it loop', r.project);
  store.toast(`Loop: ${r.changed} track${r.changed === 1 ? '' : 's'} now end${r.changed === 1 ? 's' : ''} where ${r.changed === 1 ? 'it starts' : 'they start'}.`);
}

const DICE_KEEP = 8;

/** Roll every noise seed on the channels (all noise when none are given); the rolls are kept so an earlier one can come back. */
export function rollDice(channels?: string[]): void {
  const { project, ui } = store.get();
  const scope = channels && Object.keys(seedsOf(project, channels)).length ? channels : undefined;
  if (!Object.keys(seedsOf(project, scope)).length) return;
  let history = ui.dice.history;
  if (!history.length) history = [seedsOf(project)];
  const next = setSeeds(project, rollSeeds(project, Math.floor(Math.random() * 2 ** 31), scope));
  store.commit('Roll the dice', next);
  history = [...history, seedsOf(next)].slice(-DICE_KEEP);
  store.ui({ dice: { history, at: history.length - 1 } });
}

export function recallDice(i: number): void {
  const { ui } = store.get();
  const seeds = ui.dice.history[i];
  if (!seeds) return;
  store.apply('Earlier roll', (p) => setSeeds(p, seeds));
  store.ui({ dice: { history: ui.dice.history, at: i } });
}

export function Dice({ channels }: { channels?: string[] }) {
  const { project, dice } = useStore((s) => ({ project: s.project, dice: s.ui.dice }));
  const all = Object.keys(seedsOf(project)).length;
  if (!all) return null;
  const mine = channels ? Object.keys(seedsOf(project, channels)).length : 0;
  return (
    <div className="dice" data-testid="dice">
      <Button kind="line" small icon="dice" testId="dice-roll" onClick={() => rollDice(channels)} title={mine ? 'New random motion for the noise on the selected parameters' : 'New random motion for every noise in the project'}>
        {mine ? `Roll ${mine === 1 ? 'this noise' : `${mine} noises`}` : `Roll all ${all === 1 ? 'noise' : `${all} noises`}`}
      </Button>
      {dice.history.length > 1 ? (
        <div className="dice-strip" role="group" aria-label="Earlier rolls">
          {dice.history.map((_, i) => (
            <button key={i} type="button" className={`dice-pip${i === dice.at ? ' on' : ''}`} aria-pressed={i === dice.at} data-testid={`dice-${i}`} title={i === 0 ? 'Before the first roll' : `Roll ${i}`} onClick={() => recallDice(i)}>{i === 0 ? '·' : i}</button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Motions({ channels, title = 'Motions', only }: { channels: string[]; title?: string; only?: MotionKind[] }) {
  const { project } = useStore((s) => ({ project: s.project }));
  const flame = makeCtx(project).flame;
  const kinds = motionsFor(flame, channels).filter((k) => !only || only.includes(k));
  const [open, setOpen] = useState<MotionKind | null>(null);
  const [values, setValues] = useState<Record<string, Record<string, number>>>({});
  if (!kinds.length) return null;
  const kind = open && kinds.includes(open) ? open : null;
  const spec = kind ? FIELDS[kind] : null;
  const vals = (k: MotionKind) => ({ ...Object.fromEntries(FIELDS[k].fields.map((f) => [f.key, f.def])), ...values[k] });
  const range = project.loop.on && project.loop.end > project.loop.start ? `the loop region, ${project.loop.start.toFixed(2)} to ${project.loop.end.toFixed(2)} s` : 'the whole animation';
  return (
    <div className="motions" data-testid="motions">
      <div className="section-title" style={{ marginTop: 4 }}>{title}</div>
      <div className="chips" role="group" aria-label={title}>
        {kinds.map((k) => (
          <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} aria-expanded={kind === k} data-testid={`motion-${k}`} onClick={() => setOpen(kind === k ? null : k)}>{MOTION_NAMES[k]}</button>
        ))}
      </div>
      {kind && spec ? (
        <div className="mod" data-testid="motion-form">
          {spec.fields.map((f) => (
            <Prop key={f.key} label={f.label} title={f.title}>
              <NumberField label={f.label} value={vals(kind)[f.key]} min={f.min} max={f.max} step={f.step} unit={f.unit} testId={`motion-${f.key}`} onChange={(v) => setValues((old) => ({ ...old, [kind]: { ...vals(kind), [f.key]: v } }))} />
            </Prop>
          ))}
          <p className="hint">{spec.hint} Written over {range}.</p>
          <div className="prop-row">
            <Button kind="primary" small testId="motion-apply" onClick={() => runMotion(build(kind, vals(kind)), channels)}>Apply {MOTION_NAMES[kind].toLowerCase()}</Button>
          </div>
        </div>
      ) : null}
      <Dice channels={channels} />
    </div>
  );
}

const CAMERA = ['camera.rotate'];
const CAMERA_MOVES: MotionKind[] = ['push', 'cameraSpin', 'spiralZoom', 'shake'];

/** With nothing selected: the moves that need no selection. */
export function IdleMotions() {
  return (
    <div className="section" data-testid="idle-motions">
      <Motions channels={CAMERA} title="Camera motions" only={CAMERA_MOVES} />
      <div className="section-title" style={{ marginTop: 4 }}>Loop</div>
      <p className="hint">Ends every track on its first value with the same slope (angles may end whole turns away) and gives oscillators and noise periods that fit the length.</p>
      <div className="prop-row"><Button kind="line" small icon="loop" testId="make-loop" onClick={runLoopMaker}>Make it loop</Button></div>
    </div>
  );
}
