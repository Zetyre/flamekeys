/**
 * Morph between flames (spec 4.4), structural side: two flames can only be interpolated when they have the same
 * parts. This compares a new state with the project's flame, repairs what is safe to repair in both files, and
 * refuses the rest with the reason. The evaluation side is morph.ts.
 */
import { Flame, IteratorInfo, ListKind, TransformInfo, VariationInfo, openFlame } from './chaos';
import { formatNumber } from './num';
import type { FlameState, Project, StateKey } from './project';
import { Interp, newId } from './tracks';
import { Splice, XDoc, XNode, applySplices, child, indentOf } from './xml';

export interface StateReport {
  ok: boolean;
  /** Why the two flames cannot morph (when not ok). */
  refusal: string | null;
  /** What was added to make them fit. */
  repairs: string[];
  /** What the user should know or check. */
  notes: string[];
  palettesDiffer: boolean;
}

export interface Compatible { report: StateReport; base: string; state: string }

const CHAIN_WHY = 'A chain feeds each variation into the next, so a variation cannot be faded in or out of it: at weight 0 it collapses the picture (black frames). Make the chains the same in Chaotica first.';
const LIST_TITLE: Record<ListKind, string> = { pre_transforms: 'pre transform chain', transforms: 'summed transforms', post_transforms: 'post transform chain' };

/** A node's own text, with the inner text of some of its leaves replaced. */
function textWith(doc: XDoc, node: XNode, edits: { leaf: XNode; inner: string }[]): string {
  const splices: Splice[] = edits.map(({ leaf, inner }) => leaf.selfClosing
    ? { start: leaf.start - node.start, end: leaf.end - node.start, text: `${doc.src.slice(leaf.start, leaf.end).replace(/\s*\/>$/, '>')}${inner}</${leaf.tag}>` }
    : { start: leaf.innerStart - node.start, end: leaf.innerEnd - node.start, text: inner });
  return applySplices(doc.src.slice(node.start, node.end), splices);
}

/** Add children at the end of a list node, on their own lines like the ones before them. */
function appendTo(doc: XDoc, list: XNode, texts: string[]): Splice {
  const last = list.children[list.children.length - 1];
  if (last) {
    const ind = indentOf(doc, last);
    return { start: last.end, end: last.end, text: texts.map((t) => `${doc.newline}${ind}${t}`).join('') };
  }
  const ind = indentOf(doc, list);
  const inner = `${texts.map((t) => `${doc.newline}${ind}\t${t}`).join('')}${doc.newline}${ind}`;
  if (!list.selfClosing) return { start: list.innerStart, end: list.innerEnd, text: inner };
  return { start: list.start, end: list.end, text: `${doc.src.slice(list.start, list.end).replace(/\s*\/>$/, '>')}${inner}</${list.tag}>` };
}

const names = (items: VariationInfo[]) => items.map((v) => v.name);
const show = (list: string[]) => (list.length ? list.join(' → ') : 'nothing');

/** A copy of a variation with its weight at 0, or null when it has no weight to fade. */
function silent(flame: Flame, v: VariationInfo): string | null {
  const w = v.weightPath ? flame.byPath.get(v.weightPath) : undefined;
  return w ? textWith(flame.doc, v.node, [{ leaf: w.node, inner: '0' }]) : null;
}

interface Side { flame: Flame; label: string; splices: Splice[] }

/** Make the summed lists of two transforms the same: `a` keeps its order and gains what only `b` has, `b` is put in that order. */
function uniteSums(a: Side, ta: TransformInfo, b: Side, tb: TransformInfo, where: string, report: StateReport): string | null {
  const la = ta.lists.transforms;
  const lb = tb.lists.transforms;
  if (names(la.items).join('\n') === names(lb.items).join('\n')) return null;
  if (!la.node || !lb.node) return `${where}: one flame has no summed transforms list. Add a transform there in Chaotica first.`;
  // Match by name, in order; what is left in b is new to a.
  const left = lb.items.slice();
  const order: { own: VariationInfo | null; other: VariationInfo | null }[] = [];
  for (const va of la.items) {
    const k = left.findIndex((vb) => vb.name === va.name);
    order.push({ own: va, other: k >= 0 ? left.splice(k, 1)[0] : null });
  }
  for (const vb of left) order.push({ own: null, other: vb });
  const addA: string[] = [];
  const listB: string[] = [];
  for (const o of order) {
    if (o.own && o.other) { listB.push(b.flame.doc.src.slice(o.other.node.start, o.other.node.end)); continue; }
    const from = o.own ? a : b;
    const v = (o.own ?? o.other)!;
    const text = silent(from.flame, v);
    if (text === null) return `${where}: "${v.name}" is only in ${from.label} and has no weight parameter, so it cannot be faded in.`;
    if (o.own) listB.push(text); else { addA.push(text); listB.push(b.flame.doc.src.slice(v.node.start, v.node.end)); }
    report.repairs.push(`${where}: "${v.name}" is only in ${from.label}; it was added to ${o.own ? b.label : a.label} at weight 0.`);
  }
  if (addA.length) a.splices.push(appendTo(a.flame.doc, la.node, addA));
  // b's variations in the shared order, then whatever else its list holds.
  const vars = new Set(lb.items.map((v) => v.node));
  const others = lb.node.children.filter((c) => !vars.has(c)).map((c) => b.flame.doc.src.slice(c.start, c.end));
  const first = lb.node.children[0];
  const all = [...listB, ...others];
  if (first) {
    const ind = indentOf(b.flame.doc, first);
    b.splices.push({ start: first.start, end: lb.node.children[lb.node.children.length - 1].end, text: all.join(`${b.flame.doc.newline}${ind}`) });
  } else b.splices.push(appendTo(b.flame.doc, lb.node, all));
  return null;
}

function compareTransforms(a: Side, ta: TransformInfo | null, b: Side, tb: TransformInfo | null, where: string, report: StateReport): string | null {
  if (!ta || !tb) return ta === tb ? null : `${where}: only one of the two flames has a transform here.`;
  for (const lk of ['pre_transforms', 'post_transforms'] as ListKind[]) {
    const na = names(ta.lists[lk].items);
    const nb = names(tb.lists[lk].items);
    if (na.join('\n') !== nb.join('\n')) return `${where}: the ${LIST_TITLE[lk]} differs (${show(na)} in ${a.label}, ${show(nb)} in ${b.label}). ${CHAIN_WHY}`;
  }
  for (const part of ['pre', 'post'] as const) {
    if (!!ta[part] !== !!tb[part]) {
      const has = ta[part] ? a : b;
      const lacks = ta[part] ? b : a;
      const node = (ta[part] ?? tb[part])!;
      const tl = ta[part] ? tb : ta;
      // An affine at rest: axes at 0 and 90 degrees with length 1, no offset.
      const rest: Record<string, string> = { x_axis_angle: '0', x_axis_length: '1', y_axis_angle: '90', y_axis_length: '1', offset: '0 0' };
      const edits = node.children.filter((c) => c.attrs.name in rest).map((leaf) => ({ leaf, inner: rest[leaf.attrs.name] }));
      if (edits.length !== 5) return `${where}: only ${has.label} has a ${part} affine, and its layout is not one Flamekeys can copy.`;
      const text = textWith(has.flame.doc, node, edits);
      const anchor = part === 'post' && tl.pre ? tl.pre : null;
      const doc = lacks.flame.doc;
      if (anchor) lacks.splices.push({ start: anchor.end, end: anchor.end, text: `${doc.newline}${indentOf(doc, anchor)}${text}` });
      else {
        const firstChild = tl.node.children[0];
        if (!firstChild) return `${where}: only ${has.label} has a ${part} affine.`;
        lacks.splices.push({ start: firstChild.start, end: firstChild.start, text: `${text}${doc.newline}${indentOf(doc, firstChild)}` });
      }
      report.repairs.push(`${where}: only ${has.label} has a ${part} affine; one at rest (it changes nothing) was added to ${lacks.label}.`);
    }
  }
  return uniteSums(a, ta, b, tb, where, report);
}

function refuse(report: StateReport, reason: string, base: string, state: string): Compatible {
  return { report: { ...report, ok: false, refusal: reason, repairs: [] }, base, state };
}

function paletteDiffers(a: Flame, b: Flame): boolean {
  if (a.palette.length !== b.palette.length) return true;
  for (let i = 0; i < a.palette.length; i++) if (Math.abs(a.palette[i] - b.palette[i]) > 1e-6) return true;
  return false;
}

/**
 * Compare a state with the base flame and return both sources made compatible (unchanged where nothing was needed).
 * Only additions are made, and the base keeps the order of everything it has, so its parameter paths stay valid.
 */
export function makeCompatible(baseSrc: string, baseIfs: number, stateSrc: string, stateIfs: number): Compatible {
  const report: StateReport = { ok: true, refusal: null, repairs: [], notes: [], palettesDiffer: false };
  let fb: Flame;
  let fs: Flame;
  try { fb = openFlame(baseSrc, baseIfs); } catch (e) { return refuse(report, `The project's flame could not be read: ${e instanceof Error ? e.message : String(e)}`, baseSrc, stateSrc); }
  try { fs = openFlame(stateSrc, stateIfs); } catch (e) { return refuse(report, `This file could not be read: ${e instanceof Error ? e.message : String(e)}`, baseSrc, stateSrc); }
  const A: Side = { flame: fb, label: 'the first flame', splices: [] };
  const B: Side = { flame: fs, label: 'the new state', splices: [] };

  // The camera's lens transform.
  const lens = compareTransforms(A, fb.camera.lens, B, fs.camera.lens, 'Camera lens', report);
  if (lens) return refuse(report, lens, baseSrc, stateSrc);

  // Iterators both flames have.
  const shared = Math.min(fb.iterators.length, fs.iterators.length);
  if (!shared) return refuse(report, 'One of the two flames has no iterators.', baseSrc, stateSrc);
  for (let i = 0; i < shared; i++) {
    const r = compareTransforms(A, fb.iterators[i].transform, B, fs.iterators[i].transform, `Iterator ${i + 1}`, report);
    if (r) return refuse(report, r, baseSrc, stateSrc);
  }

  // Iterators only one flame has: the other gets copies that are never chosen (base weight 0).
  if (fb.iterators.length !== fs.iterators.length) {
    const long = fb.iterators.length > fs.iterators.length ? A : B;
    const short = long === A ? B : A;
    const li = long.flame.iterators;
    const si = short.flame.iterators;
    const list = si[0].node.parent;
    if (!list) return refuse(report, 'The iterator list of one flame could not be found.', baseSrc, stateSrc);
    const copies: string[] = [];
    for (let k = shared; k < li.length; k++) {
      const bw = long.flame.byPath.get(`iterators[${k}].weights.base`);
      if (!bw) return refuse(report, `Iterator ${k + 1} of ${long.label} has no base weight, so it cannot be faded in.`, baseSrc, stateSrc);
      copies.push(textWith(long.flame.doc, li[k].node, [{ leaf: bw.node, inner: '0' }]));
    }
    short.splices.push(appendTo(short.flame.doc, list, copies));
    // Every iterator of the shorter flame needs a transition weight to each new one: the longer flame's, so it does not move.
    for (let i = 0; i < shared; i++) {
      const it: IteratorInfo = si[i];
      const per = it.weights ? child(it.weights, 'node', 'per_iterator_weights') ?? child(it.weights, 'node') : null;
      if (!per || it.toCount !== si.length) {
        report.notes.push(`Iterator ${i + 1} of ${short.label} does not list a weight to every iterator; its row was left as it is.`);
        continue;
      }
      const extra: string[] = [];
      for (let k = shared; k < li.length; k++) {
        const w = long.flame.byPath.get(`iterators[${i}].weights.to[${k}]`);
        extra.push(`<real name="Iterator ${k + 1} weight">${formatNumber(w ? w.value[0] : 1)}</real>`);
      }
      short.splices.push(appendTo(short.flame.doc, per, extra));
    }
    const n = li.length - shared;
    report.repairs.push(`${long.label[0].toUpperCase()}${long.label.slice(1)} has ${li.length} iterators and ${short.label} has ${si.length}: ${n === 1 ? `iterator ${li.length} was` : `iterators ${shared + 1} to ${li.length} were`} added to ${short.label} with base weight 0.`);
    report.notes.push('An iterator that fades in from weight 0 changes how many samples land in the picture: check the efficiency lane and the look across the morph.');
  }

  let base = baseSrc;
  let state = stateSrc;
  try {
    base = applySplices(baseSrc, A.splices);
    state = applySplices(stateSrc, B.splices);
  } catch { return refuse(report, 'The two flames differ in a way Flamekeys cannot repair.', baseSrc, stateSrc); }

  // What came out must have the same parts.
  const nb = A.splices.length ? openFlame(base, baseIfs) : fb;
  const ns = B.splices.length ? openFlame(state, stateIfs) : fs;
  const missing: string[] = [];
  for (const p of nb.params) if (p.animatable && !ns.byPath.has(p.path)) missing.push(p.path);
  const extra: string[] = [];
  for (const p of ns.params) if (p.animatable && !nb.byPath.has(p.path)) extra.push(p.path);
  if (nb.iterators.length !== ns.iterators.length) return refuse(report, 'The two flames differ in a way Flamekeys cannot repair.', baseSrc, stateSrc);
  if (missing.length) report.notes.push(`${missing.length} parameter${missing.length === 1 ? ' is' : 's are'} only in the first flame and keep${missing.length === 1 ? 's its' : ' their'} value there: ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ', …' : ''}.`);
  if (extra.length) report.notes.push(`${extra.length} parameter${extra.length === 1 ? '' : 's'} of the new state ${extra.length === 1 ? 'has' : 'have'} no counterpart in the first flame and ${extra.length === 1 ? 'is' : 'are'} ignored: ${extra.slice(0, 4).join(', ')}${extra.length > 4 ? ', …' : ''}.`);
  if (report.repairs.some((r) => r.includes('at weight 0'))) report.notes.push('A variation whose formula divides by its weight can give blank frames at weight 0: play the morph and watch the efficiency lane.');
  if (fs.params.some((p) => p.curve)) report.notes.push('The new state holds animation curves: their first values are the state.');
  report.palettesDiffer = paletteDiffers(fb, fs);
  if (report.palettesDiffer) report.notes.push("The palettes differ. Chaotica has one palette per file and it cannot be keyed: the first flame's palette is used for the whole morph.");
  if (fb.imaging.width !== fs.imaging.width || fb.imaging.height !== fs.imaging.height) report.notes.push(`The picture sizes differ (${fb.imaging.width} × ${fb.imaging.height} and ${fs.imaging.width} × ${fs.imaging.height}): the first flame's size and imaging are used.`);
  else report.notes.push("The first flame's imaging (brightness, gamma, background) is used for the whole morph.");
  return { report, base, state };
}

// ---------------------------------------------------------------- the project's states

export const BASE_STATE = 'base';

export function stateName(project: Project, id: string, baseName = 'First flame'): string {
  if (id === BASE_STATE) return baseName;
  return project.states.find((s) => s.id === id)?.name ?? 'Missing state';
}

/**
 * Add a flame as a state. The project's flame and the states it already has are made to fit the new one; the first
 * state also gets its two keys (the first flame at the start, the new state at the end), so the morph plays at once.
 */
export function addState(project: Project, source: string, ifsIndex: number, name: string): { project: Project; report: StateReport } {
  const made = makeCompatible(project.source, project.ifsIndex, source, ifsIndex);
  if (!made.report.ok) return { project, report: made.report };
  const report = made.report;
  const states: FlameState[] = [];
  for (const s of project.states) {
    // The first flame may have gained parts: the earlier states get them too.
    const again = made.base === project.source ? null : makeCompatible(made.base, project.ifsIndex, s.source, s.ifsIndex);
    if (again && !again.report.ok) return { project, report: { ...report, ok: false, refusal: `With this state the first flame would no longer fit "${s.name}": ${again.report.refusal}`, repairs: [] } };
    states.push(again ? { ...s, source: again.state } : s);
  }
  const state: FlameState = { id: newId('s'), name, source: made.state, ifsIndex };
  let stateKeys = project.stateKeys;
  if (!stateKeys.length) {
    stateKeys = [
      { id: newId('sk'), t: 0, state: BASE_STATE, interp: 'smooth' },
      { id: newId('sk'), t: project.settings.length, state: state.id, interp: 'smooth' },
    ];
  }
  return { project: { ...project, source: made.base, states: [...states, state], stateKeys }, report };
}

/**
 * After the first flame changed (Update base): fit the first flame and every state to each other again. A state
 * that no longer fits stops the whole thing, with its name and the reason; nothing is changed then.
 */
export function refitStates(project: Project): { ok: true; project: Project; repairs: string[] } | { ok: false; state: string; reason: string } {
  if (!project.states.length) return { ok: true, project, repairs: [] };
  let base = project.source;
  let states = project.states;
  const repairs: string[] = [];
  // Twice: a part the first flame gains for a later state has to reach the earlier ones too.
  for (let pass = 0; pass < 2; pass++) {
    const next: FlameState[] = [];
    for (const s of states) {
      const made = makeCompatible(base, project.ifsIndex, s.source, s.ifsIndex);
      if (!made.report.ok) return { ok: false, state: s.name, reason: made.report.refusal ?? 'The structures differ.' };
      if (pass === 0) repairs.push(...made.report.repairs);
      base = made.base;
      next.push(made.state === s.source ? s : { ...s, source: made.state });
    }
    states = next;
  }
  return { ok: true, project: { ...project, source: base, states }, repairs };
}

export function removeState(project: Project, id: string): Project {
  const states = project.states.filter((s) => s.id !== id);
  let stateKeys = project.stateKeys.filter((k) => k.state !== id);
  // A lone key morphs nothing.
  if (!states.length) stateKeys = [];
  return { ...project, states, stateKeys };
}

const sortKeys = (keys: StateKey[]) => keys.slice().sort((a, b) => a.t - b.t);

/** A state key at a time: replaces the key that is already there (within the window). */
export function setStateKey(project: Project, t: number, state: string, window = 1e-6, interp?: Interp): Project {
  const hit = project.stateKeys.find((k) => Math.abs(k.t - t) <= window);
  const stateKeys = hit
    ? project.stateKeys.map((k) => (k === hit ? { ...k, state, interp: interp ?? k.interp } : k))
    : [...project.stateKeys, { id: newId('sk'), t, state, interp: interp ?? 'smooth' }];
  return { ...project, stateKeys: sortKeys(stateKeys) };
}

export function updateStateKey(project: Project, id: string, props: Partial<Pick<StateKey, 't' | 'state' | 'interp'>>): Project {
  const len = project.settings.length;
  return { ...project, stateKeys: sortKeys(project.stateKeys.map((k) => (k.id === id ? { ...k, ...props, t: Math.min(len, Math.max(0, props.t ?? k.t)) } : k))) };
}

export function removeStateKey(project: Project, id: string): Project {
  return { ...project, stateKeys: project.stateKeys.filter((k) => k.id !== id) };
}
