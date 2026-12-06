/**
 * Writing the .chaos file (spec 5): only the text of changed leaves is replaced, and the anim_* nodes are
 * inserted or updated. Everything else is the source, byte for byte.
 */
import { ANIM_NAMES, AnimName, Flame, animTag } from './chaos';
import { BUDGET, CompileResult, CompiledParam, HARD_LIMIT, compile } from './compile';
import { Ctx, makeCtx } from './eval';
import { formatNumber, formatTime } from './num';
import { Project, newProject, settingsFromFlame } from './project';
import { Splice, XDoc, XNode, applySplices, child, indentOf, startsLine } from './xml';

export interface ExportReport {
  name: string;
  length: number;
  fps: number;
  frames: number;
  curveData: { used: number; budget: number; limit: number };
  /** Curves written by Flamekeys. */
  curves: { path: string; knots: number; cost: number; maxErr: number; tolerance: number }[];
  /** Curves of the source written back verbatim. */
  nativeCurves: number;
  staticChanges: number;
  relaxed: { path: string; factor: number }[];
  notes: string[];
}

function indentUnit(doc: XDoc): string {
  const first = doc.root.children[0];
  if (first) {
    const ind = indentOf(doc, first);
    if (ind) return ind;
  }
  return '\t';
}

export function curveXml(c: { comps: number; knots: number[]; values: number[]; tension?: 0 | 1 }, pretty: { nl: string; indent: string; unit: string } | null): string {
  const n = c.knots.length;
  const zeros = new Array(n).fill(c.tension === 1 ? '1' : '0').join(' ');
  const tables: [string, string][] = [
    ['knots', c.knots.map(formatTime).join(' ')],
    ['values', c.values.map(formatNumber).join(' ')],
    ['back_tension', zeros],
    ['forw_tension', zeros],
  ];
  const tag = c.comps === 2 ? 'vec2_curve' : 'curve';
  if (!pretty) {
    return `<${tag} name="val_curve">${tables.map(([nm, v]) => `<table name="${nm}"><values>${v}</values></table>`).join('')}</${tag}>`;
  }
  const { nl, indent, unit } = pretty;
  const i1 = indent + unit;
  const i2 = i1 + unit;
  const i3 = i2 + unit;
  let s = `${nl}${i1}<${tag} name="val_curve">`;
  for (const [nm, v] of tables) s += `${nl}${i2}<table name="${nm}">${nl}${i3}<values>${v}</values>${nl}${i2}</table>`;
  return `${s}${nl}${i1}</${tag}>${nl}${indent}`;
}

function replaceInner(doc: XDoc, node: XNode, inner: string): Splice {
  if (!node.selfClosing) return { start: node.innerStart, end: node.innerEnd, text: inner };
  // <real name="x"/> becomes <real name="x">...</real>
  const open = doc.src.slice(node.start, node.end).replace(/\s*\/>$/, '>');
  return { start: node.start, end: node.end, text: `${open}${inner}</${node.tag}>` };
}

function paramSplice(doc: XDoc, c: CompiledParam, unit: string): Splice | null {
  if (!c.changed) return null;
  const node = c.param.node;
  if (c.mode === 'static') return replaceInner(doc, node, c.staticValue.map(formatNumber).join(' '));
  if (c.mode === 'curve') {
    const pretty = startsLine(doc, node) ? { nl: doc.newline, indent: indentOf(doc, node), unit } : null;
    return replaceInner(doc, node, curveXml(c, pretty));
  }
  return null;
}

function animSplices(flame: Flame, project: Project, compiled: CompileResult, unit: string): Splice[] {
  const { doc, ifs, anim } = flame;
  const s = project.settings;
  const has = (n: AnimName) => !!anim.nodes[n];
  const ownCurves = compiled.params.some((c) => c.mode === 'curve');
  // wrap_anim stays as the file has it only while nothing of Flamekeys' own is written.
  const wrap = anim.wrap && !ownCurves ? 'true' : 'false';
  const want: Record<AnimName, string> = {
    anim_length: formatNumber(s.length),
    anim_fps: formatNumber(s.fps),
    anim_exposure_time: formatNumber(s.exposureTime),
    anim_exposure_shape: s.exposureShape,
    wrap_anim: wrap,
  };
  // A setting the user never touched is left as the file has it, unless Flamekeys writes curves of its own
  // (then the file must say what the editor showed).
  const initial = settingsFromFlame(flame);
  const same = (n: AnimName): boolean => {
    switch (n) {
      case 'anim_length': return anim.length === s.length || (!ownCurves && s.length === initial.length);
      case 'anim_fps': return anim.fps === s.fps || (!ownCurves && s.fps === initial.fps);
      case 'anim_exposure_time': return anim.exposureTime === s.exposureTime || (!ownCurves && s.exposureTime === initial.exposureTime);
      case 'anim_exposure_shape': return anim.exposureShape === s.exposureShape || (!ownCurves && s.exposureShape === initial.exposureShape);
      case 'wrap_anim': return (anim.wrap ? 'true' : 'false') === wrap;
    }
  };
  // A node the file does not have. A still that gets its first curve receives all five. A file that is already
  // animated renders today with what it has: only what the editor shows differently from Chaotica's defaults
  // for an absent node (no motion blur, uniform, no wrap) is added.
  const wasStill = !has('anim_length');
  const touched = (n: AnimName): boolean => {
    switch (n) {
      case 'anim_length': return s.length !== initial.length;
      case 'anim_fps': return s.fps !== initial.fps;
      case 'anim_exposure_time': return s.exposureTime !== initial.exposureTime;
      case 'anim_exposure_shape': return s.exposureShape !== initial.exposureShape;
      case 'wrap_anim': return false;
    }
  };
  const needMissing = (n: AnimName): boolean => {
    if (touched(n)) return true;
    if (!ownCurves) return false;
    if (wasStill) return true;
    switch (n) {
      case 'anim_length': return true;
      case 'anim_fps': return true;
      case 'anim_exposure_time': return s.exposureTime !== 0;
      case 'anim_exposure_shape': return s.exposureShape !== 'uniform';
      case 'wrap_anim': return false;
    }
  };
  const out: Splice[] = [];
  // Where a missing node goes: after the previous anim node, else after imaging, else first in the IFS.
  let anchor: XNode | null = child(ifs, 'imaging');
  const pending: string[] = [];
  const flush = () => {
    if (!pending.length) return;
    let text = '';
    let at: number;
    if (anchor) {
      const lead = startsLine(doc, anchor) ? doc.newline + indentOf(doc, anchor) : '';
      text = pending.map((p) => lead + p).join('');
      at = anchor.end;
    } else {
      const first = ifs.children[0];
      const ind = first && startsLine(doc, first) ? indentOf(doc, first) : startsLine(doc, ifs) ? indentOf(doc, ifs) + unit : null;
      text = pending.map((p) => (ind === null ? p : doc.newline + ind + p)).join('');
      at = ifs.innerStart;
    }
    out.push({ start: at, end: at, text });
    pending.length = 0;
  };
  for (const n of ANIM_NAMES) {
    const node = anim.nodes[n];
    if (node) {
      flush();
      if (!same(n)) out.push(replaceInner(doc, node, want[n]));
      anchor = node;
    } else if (needMissing(n)) {
      pending.push(`<${animTag(n)} name="${n}">${want[n]}</${animTag(n)}>`);
    }
  }
  flush();
  return out;
}

export interface Built {
  text: string;
  report: ExportReport;
  compiled: CompileResult;
}

/** Build the export text. Does not judge it: see exportProject() in checks.ts for the gate. */
export function buildExport(ctx: Ctx, compiled: CompileResult = compile(ctx)): Built {
  const { flame, project } = ctx;
  const { doc } = flame;
  const unit = indentUnit(doc);
  const splices: Splice[] = [];
  for (const c of compiled.params) {
    const sp = paramSplice(doc, c, unit);
    if (sp) splices.push(sp);
  }
  splices.push(...animSplices(flame, project, compiled, unit));
  const { imageWidth, imageHeight } = project.settings;
  const sizeNote: string[] = [];
  for (const [nm, v] of [['image_width', imageWidth], ['image_height', imageHeight]] as const) {
    const node = flame.imaging.nodes[nm];
    if (v !== null && node && Number(flame.imaging.values[nm]) !== v) {
      splices.push(replaceInner(doc, node, String(Math.round(v))));
      sizeNote.push(`${nm} set to ${Math.round(v)}`);
    }
  }
  const text = applySplices(doc.src, splices);
  const curves = compiled.params.filter((c) => c.mode === 'curve');
  const report: ExportReport = {
    name: project.name,
    length: project.settings.length,
    fps: project.settings.fps,
    frames: compiled.frames,
    curveData: { used: compiled.totalCost, budget: BUDGET, limit: HARD_LIMIT },
    curves: curves.map((c) => ({ path: c.path, knots: c.knots.length, cost: c.cost, maxErr: Math.max(...c.maxErr), tolerance: Math.max(...c.eps) })),
    nativeCurves: compiled.params.filter((c) => c.mode === 'native').length,
    staticChanges: compiled.params.filter((c) => c.mode === 'static' && c.changed).length,
    relaxed: compiled.relaxed,
    notes: [
      ...sizeNote,
      ...(compiled.bakedWrap ? ['The source used "Wrap animation". Its curves were re-fitted with an unverified model of wrapping and the export has wrap off.'] : []),
      ...flame.notes,
    ],
  };
  return { text, report, compiled };
}

/** Open and export without touching anything: must give back the source, byte for byte. */
export function exportUnchanged(source: string, ifsIndex = 0): string {
  return buildExport(makeCtx(newProject(source, ifsIndex))).text;
}

export function reportText(r: ExportReport): string {
  const lines = [
    `Flamekeys export: ${r.name}`,
    `${r.length} s at ${r.fps} fps = ${r.frames} frames`,
    `Curve data: ${r.curveData.used} of ${r.curveData.limit} doubles (budget ${r.curveData.budget})`,
    `Curves written: ${r.curves.length}; curves kept from the source: ${r.nativeCurves}; static values changed: ${r.staticChanges}`,
  ];
  for (const c of r.curves) lines.push(`  ${c.path}: ${c.knots} knots, ${c.cost} doubles, worst frame error ${c.maxErr.toExponential(2)} (tolerance ${c.tolerance.toExponential(2)})`);
  if (r.relaxed.length) {
    lines.push('Tolerances relaxed to fit the curve data budget:');
    for (const x of r.relaxed) lines.push(`  ${x.path}: x${x.factor}`);
  }
  if (r.notes.length) {
    lines.push('Notes:');
    for (const n of r.notes) lines.push(`  ${n}`);
  }
  return lines.join('\n') + '\n';
}
