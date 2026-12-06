/**
 * The checks of spec section 6 ("problems"). Each names the parameter and time, says the consequence in one
 * sentence and offers a fix where one exists. Errors block the export.
 */
import { Flame, ListKind, Param, TransformInfo, VariationInfo } from './chaos';
import { BUDGET, CompileResult, HARD_LIMIT, SIGN_GUARDED, SIGN_SLACK, SUB_STEPS, compile } from './compile';
import { Ctx, baseValue, makeCtx, valuesOf } from './eval';
import { Built, buildExport } from './export';
import { Project } from './project';

export type Level = 'error' | 'warning' | 'info';

export type FixAction =
  | { type: 'tolerance'; mode: 'draft' | 'normal' | 'exact' }
  | { type: 'freeze'; path: string }
  | { type: 'roundLength' }
  | { type: 'minimums' }
  | { type: 'moveToSum'; path: string }
  | { type: 'clamp'; channel: string; min: number | null; max: number | null }
  | { type: 'resamplePalette' }
  | { type: 'copy'; text: string }
  | { type: 'zoomOut'; time: number; factor: number }
  | { type: 'exposureOneFrame' }
  | { type: 'bakeNative'; channels: string[] }
  | { type: 'deleteTrack'; trackId: string }
  | { type: 'reassignTrack'; trackId: string };

export interface Fix {
  label: string;
  action: FixAction;
}

export interface Problem {
  /** Row number of spec section 6. */
  check: number;
  level: Level;
  title: string;
  /** The consequence, in one sentence. */
  detail: string;
  path?: string;
  time?: number;
  fixes: Fix[];
  /** An error that may be overridden with an explicit "export anyway". */
  exportAnyway?: boolean;
  /** Extra lines (cost lists, file lists). */
  list?: string[];
}

export interface LibraryInfo {
  /** A Chaotica library has been connected (otherwise only the built-in set is known). */
  connected: boolean;
  has(name: string): boolean;
  isUser(name: string): boolean;
  /** The file a user transform comes from. */
  userFile(name: string): string | undefined;
  /** The transform's source divides by its weight (NaN at weight 0). */
  dividesByWeight(name: string): boolean;
}

export interface EfficiencySample {
  t: number;
  /** Percent of visible samples inside the picture. */
  eff: number;
  nan: boolean;
  /** Zoom-out factor (same centre) that would reach the threshold; 1 when not needed. */
  zoomOut: number;
}

export interface CheckInputs {
  library?: LibraryInfo | null;
  efficiency?: EfficiencySample[] | null;
  compiled?: CompileResult;
}

const fmt = (x: number) => (Math.abs(x) >= 1000 || (Math.abs(x) < 0.001 && x !== 0) ? x.toExponential(2) : String(Math.round(x * 1000) / 1000));
const fmtT = (t: number) => `${Math.round(t * 100) / 100} s`;

export function paramTitle(p: Param): string {
  return [...p.group, p.label].join(' > ');
}

function eachVariation(flame: Flame, f: (v: VariationInfo, list: ListKind, where: string, xf: TransformInfo) => void): void {
  const visit = (xf: TransformInfo | null, where: string) => {
    if (!xf) return;
    for (const lk of ['pre_transforms', 'transforms', 'post_transforms'] as ListKind[]) for (const v of xf.lists[lk].items) f(v, lk, where, xf);
  };
  visit(flame.camera.lens, 'Camera lens');
  flame.iterators.forEach((it, i) => visit(it.transform, `Iterator ${i + 1}`));
}

export function runChecks(ctx: Ctx, inputs: CheckInputs = {}): Problem[] {
  const { project, flame } = ctx;
  const compiled = inputs.compiled ?? compile(ctx);
  const s = project.settings;
  const out: Problem[] = [];
  const animated = compiled.hasAnimation;

  // 1, 2: curve data
  if (compiled.totalCost > BUDGET) {
    const over = compiled.totalCost > HARD_LIMIT;
    out.push({
      check: over ? 1 : 2, level: over ? 'error' : 'warning',
      title: `Curve data: ${compiled.totalCost.toLocaleString('en-US')} of ${HARD_LIMIT.toLocaleString('en-US')} doubles`,
      detail: over
        ? 'Chaotica refuses to load a file with more than 65,536 doubles of curve data. Shorten, simplify or split the animation.'
        : 'The file is close to the 65,536 doubles Chaotica can load; keep it under 62,000.',
      fixes: s.tolerance !== 'draft' ? [{ label: 'Use draft tolerance', action: { type: 'tolerance', mode: 'draft' } }] : [],
      list: compiled.costList.slice(0, 12).map((c) => `${c.path}: ${c.cost.toLocaleString('en-US')} doubles (${c.knots} knots)`),
    });
  }

  // 3: imaging values with a curve
  for (const p of flame.params) {
    if (p.role !== 'imaging' || !p.curve) continue;
    if (project.overrides[p.path] !== undefined) continue;
    out.push({
      check: 3, level: 'error', path: p.path,
      title: `${p.label} is keyed`,
      detail: 'Chaotica renders every frame fully transparent when an imaging value has a curve.',
      fixes: [{ label: "Freeze at the playhead's value", action: { type: 'freeze', path: p.path } }],
    });
  }

  if (animated) {
    // 4: whole seconds
    if (!Number.isInteger(s.length)) {
      out.push({
        check: 4, level: 'error',
        title: `Length is ${s.length} s`,
        detail: 'Chaotica stops short of the end and never writes the video when the length is not a whole number of seconds.',
        fixes: [{ label: `Round up to ${Math.ceil(s.length)} s`, action: { type: 'roundLength' } }],
      });
    }
    // 5: short or slow
    if (s.fps < 1) {
      out.push({ check: 5, level: 'error', title: `${s.fps} frames per second`, detail: 'Under 1 fps Chaotica stops rendering after the first frame.', fixes: [{ label: 'Set 5 fps', action: { type: 'minimums' } }] });
    } else if (s.fps < 5 || s.length < 3) {
      out.push({
        check: 5, level: 'warning',
        title: s.length < 3 ? `Length is ${s.length} s` : `${s.fps} frames per second`,
        detail: 'Very short or slow animations stall in Chaotica after the first frame; use at least 3 s and 5 fps.',
        fixes: [{ label: 'Set to the minimum', action: { type: 'minimums' } }],
      });
    }
    // 14: exposure
    if (s.exposureTime > 1 / s.fps + 1e-12) {
      out.push({
        check: 14, level: 'warning',
        title: `Exposure time ${fmt(s.exposureTime)} s is longer than a frame`,
        detail: `A frame lasts ${fmt(1 / s.fps)} s; a longer exposure smears each frame over its neighbours.`,
        fixes: [{ label: 'Set to one frame', action: { type: 'exposureOneFrame' } }],
      });
    }
  }

  // 6, 7: weights reaching 0
  const lib = inputs.library ?? null;
  const rangeOf = (path: string): { min: number; max: number; minAt: number } | null => {
    const c = compiled.byPath.get(path);
    if (c) return { min: c.min[0], max: c.max[0], minAt: c.minAt[0] };
    const p = flame.byPath.get(path);
    if (!p) return null;
    const v = baseValue(ctx, p, 0);
    return { min: v, max: v, minAt: 0 };
  };
  eachVariation(flame, (v, list, where) => {
    if (!v.weightPath) return;
    const r = rangeOf(v.weightPath);
    if (!r || !(r.min <= 0 && r.max >= 0)) return;
    const isStatic = r.min === r.max;
    if (list !== 'transforms') {
      const track = ctx.trackOf.get(v.weightPath);
      out.push({
        check: 6, level: 'error', path: v.weightPath, time: isStatic ? undefined : r.minAt,
        title: `${where}: ${v.name} ${isStatic ? 'has weight 0' : 'reaches weight 0'} in ${list === 'pre_transforms' ? 'the pre' : 'the post'} chain`,
        detail: 'A variation at weight 0 inside a chain collapses the picture: black frames or a flat dark field.',
        fixes: [
          { label: 'Move to the summed list', action: { type: 'moveToSum', path: v.weightPath } },
          ...(track ? [{ label: 'Clamp above 0', action: { type: 'clamp', channel: v.weightPath, min: 0.001, max: null } } as Fix] : []),
        ],
      });
    } else if (lib && (lib.isUser(v.name) || lib.dividesByWeight(v.name))) {
      out.push({
        check: 7, level: 'warning', path: v.weightPath, time: isStatic ? undefined : r.minAt,
        title: `${where}: ${v.name} ${isStatic ? 'has weight 0' : 'reaches weight 0'}`,
        detail: lib.dividesByWeight(v.name)
          ? 'This transform divides by its weight and can produce NaN at 0: test a still at weight 0 in Chaotica.'
          : 'A user transform may not survive weight 0: test a still at weight 0 in Chaotica.',
        fixes: [],
      });
    }
  });

  // 8: the exported curve leaves the allowed range
  for (const c of compiled.params) {
    if (c.mode === 'static' && !c.changed) continue;
    const p = c.param;
    const track = ctx.trackOf.get(p.path);
    if (p.role === 'zoom' && c.min[0] <= 0) {
      out.push({
        check: 8, level: 'error', path: p.path, time: c.minAt[0],
        title: `Zoom (sensor width) reaches ${fmt(c.min[0])}`,
        detail: 'A sensor width of 0 or less has no picture.',
        fixes: track ? [{ label: 'Clamp above 0', action: { type: 'clamp', channel: p.path, min: Math.max(1e-6, c.wantMin[0] > 0 ? c.wantMin[0] : 1e-4), max: null } }] : [],
      });
    } else if (c.mode === 'curve' && c.comps === 1 && SIGN_GUARDED.has(p.role) && c.wantMin[0] >= 0 && c.min[0] < -c.eps[0] * SIGN_SLACK) {
      out.push({
        check: 8, level: 'error', path: p.path, time: c.minAt[0],
        title: `${paramTitle(p)} dips to ${fmt(c.min[0])}`,
        detail: 'The keys never go below 0, but Chaotica overshoots around this sudden change and the value turns negative, which can blank frames.',
        fixes: [
          ...(track ? [{ label: 'Clamp just above 0', action: { type: 'clamp', channel: p.path, min: Math.max(c.eps[0] * 4, -c.min[0] * 2), max: null } } as Fix] : []),
          ...(s.tolerance !== 'exact' ? [{ label: 'Use exact tolerance', action: { type: 'tolerance', mode: 'exact' } } as Fix] : []),
        ],
      });
    }
  }
  if (flame.iterators.length) {
    const basePaths = flame.iterators.map((_, i) => `iterators[${i}].weights.base`).filter((p) => flame.byPath.has(p));
    if (basePaths.length === flame.iterators.length) {
      const moving = basePaths.some((p) => { const c = compiled.byPath.get(p); return !!c && c.mode !== 'static'; });
      const sumAt = (t: number) => basePaths.reduce((a, p) => a + Math.max(0, valuesOf(ctx, flame.byPath.get(p)!, t)[0]), 0);
      let zeroAt: number | null = null;
      if (!moving) { if (sumAt(0) <= 0) zeroAt = 0; } else {
        const steps = Math.ceil(s.length * s.fps * SUB_STEPS);
        for (let k = 0; k <= steps && zeroAt === null; k++) { const t = k / (s.fps * SUB_STEPS); if (sumAt(t) <= 0) zeroAt = t; }
      }
      if (zeroAt !== null) {
        out.push({ check: 8, level: 'error', time: moving ? zeroAt : undefined, title: 'All base weights are 0', detail: 'With every iterator at base weight 0 nothing is drawn.', fixes: [] });
      }
    }
  }

  // 9: palette
  if (flame.paletteNode && flame.paletteCount !== 256) {
    out.push({
      check: 9, level: 'error',
      title: `The palette has ${Math.round(flame.paletteCount * 100) / 100} entries`,
      detail: 'Chaotica needs exactly 256 palette entries; otherwise it silently falls back to another palette.',
      fixes: [{ label: 'Resample to 256', action: { type: 'resamplePalette' } }],
    });
  }

  // 10, 11: transforms and the library
  if (lib && lib.connected) {
    const missing = new Set<string>();
    const user = new Map<string, string>();
    eachVariation(flame, (v) => {
      if (!v.name) return;
      if (!lib.has(v.name)) missing.add(v.name);
      else if (lib.isUser(v.name)) user.set(v.name, lib.userFile(v.name) ?? `${v.name}.xml`);
    });
    for (const name of missing) {
      out.push({ check: 10, level: 'warning', title: `Transform "${name}" is not in the connected library`, detail: 'Chaotica refuses files that use a transform it does not have.', fixes: [] });
    }
    if (user.size) {
      const files = Array.from(new Set(user.values())).sort();
      out.push({
        check: 11, level: 'info',
        title: `${user.size} user transform${user.size === 1 ? '' : 's'} in use`,
        detail: 'These files must be installed in user_transforms wherever the file is rendered.',
        list: Array.from(user, ([n, f]) => `${n} (${f})`).sort(),
        fixes: [{ label: 'Copy list', action: { type: 'copy', text: files.join('\n') } }],
      });
    }
  }

  // 12, 13: efficiency
  if (inputs.efficiency && inputs.efficiency.length) {
    const eff = inputs.efficiency;
    const dead = eff.find((e) => e.nan || e.eff <= 0);
    if (dead) {
      out.push({
        check: 13, level: 'error', time: dead.t, exportAnyway: true,
        title: dead.nan ? `The flame produces NaN at ${fmtT(dead.t)}` : `Nothing lands in the picture at ${fmtT(dead.t)}`,
        detail: 'By this estimate Chaotica would render an empty or broken frame here.',
        fixes: [],
      });
    }
    let worst: EfficiencySample | null = null;
    for (const e of eff) if (!e.nan && e.eff > 0 && e.eff < s.efficiencyThreshold && (!worst || e.eff < worst.eff)) worst = e;
    if (worst) {
      out.push({
        check: 12, level: 'warning', time: worst.t,
        title: `Estimated efficiency ${fmt(worst.eff)}% at ${fmtT(worst.t)}`,
        detail: `Under ${s.efficiencyThreshold}% renders are dim and slow. Zooming out x${fmt(worst.zoomOut)} at that time would reach ${s.efficiencyThreshold}%.`,
        fixes: Number.isFinite(worst.zoomOut) && worst.zoomOut > 1 ? [{ label: `Zoom out x${fmt(worst.zoomOut)} there`, action: { type: 'zoomOut', time: worst.t, factor: worst.zoomOut } }] : [],
      });
    }
  }

  // 15: licence tiers
  if (s.licenceTier !== 'none' && s.licenceTier !== 'studio') {
    const w = s.imageWidth ?? flame.imaging.width;
    const h = s.imageHeight ?? flame.imaging.height;
    const lim = s.licenceTier === 'free' ? { secs: 30, h: 480, name: 'Free' } : { secs: 180, h: 720, name: 'HD' };
    const what: string[] = [];
    if (animated && s.length > lim.secs) what.push(`${s.length} s is longer than ${lim.secs} s`);
    if (animated && Math.min(w, h) > lim.h) what.push(`${w} x ${h} is larger than ${lim.h}p`);
    if (what.length) {
      out.push({ check: 15, level: 'info', title: `Beyond the ${lim.name} licence`, detail: `${what.join('; ')}. Chaotica's ${lim.name} licence limits animations to ${lim.h}p and ${lim.secs} s (limits may have changed).`, fixes: [] });
    }
  }

  // 16: unverified parts of the law
  const tens: string[] = [];
  for (const t of project.tracks) {
    if (!t.native || t.missing) continue;
    const nz = (a: number[] | null) => !!a && a.some((x) => x !== 0);
    // Once the calibration has confirmed a part of the model, that part needs no notice.
    const tension = !project.settings.tension1 && (nz(t.native.back) || nz(t.native.forw));
    const wrapped = !project.settings.wrapMeasured && !!t.native.wrapPeriod;
    if (tension || wrapped) tens.push(t.channel);
  }
  if (tens.length) {
    const wrap = !!flame.anim.wrap && !project.settings.wrapMeasured;
    out.push({
      check: 16, level: 'info',
      title: wrap ? 'This file uses "Wrap animation"' : `${tens.length} imported curve${tens.length === 1 ? ' has' : 's have'} non-zero tension`,
      detail: `Flamekeys evaluates ${wrap ? 'wrapped curves' : 'tension'} with a model that has not been measured in Chaotica, so the preview of these curves may differ. Calibrate (Help > Calibrate) to confirm it.`,
      list: tens.slice(0, 12),
      fixes: [{ label: 'Bake to keys', action: { type: 'bakeNative', channels: tens } }],
    });
  }

  // 17: passed through
  if (flame.notes.length) {
    out.push({ check: 17, level: 'info', title: 'Passed through unchanged', detail: 'Flamekeys does not edit these parts of the file; they are written back as they are.', list: flame.notes, fixes: [] });
  }

  // 19: tracks whose parameter is gone
  for (const t of project.tracks) {
    if (!t.missing) continue;
    out.push({
      check: 19, level: 'warning', path: t.channel,
      title: `${t.channel} no longer exists in the flame`,
      detail: 'This track is kept but not exported.',
      fixes: [{ label: 'Reassign', action: { type: 'reassignTrack', trackId: t.id } }, { label: 'Delete track', action: { type: 'deleteTrack', trackId: t.id } }],
    });
  }

  const order: Record<Level, number> = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level] || a.check - b.check);
}

export function blocking(problems: Problem[], force = false): Problem[] {
  return problems.filter((p) => p.level === 'error' && !(force && p.exportAnyway));
}

export interface ExportResult {
  ok: boolean;
  /** The .chaos text as a binary string (only when ok). */
  text?: string;
  built?: Built;
  problems: Problem[];
  blockedBy: Problem[];
}

/** The gate: compile, check, and write only when nothing blocks (promise 1). */
export function exportProject(project: Project, inputs: CheckInputs & { force?: boolean } = {}): ExportResult {
  const ctx = makeCtx(project);
  const compiled = inputs.compiled ?? compile(ctx);
  const problems = runChecks(ctx, { ...inputs, compiled });
  const blockedBy = blocking(problems, inputs.force);
  if (blockedBy.length) return { ok: false, problems, blockedBy };
  const built = buildExport(ctx, compiled);
  return { ok: true, text: built.text, built, problems, blockedBy };
}
