/**
 * Reading a .chaos file into the parameter tree (reference, section 2). Parameters are addressed by structural
 * paths with indices, never by the files' name attributes. Nothing here changes the file: see export.ts.
 */
import { XDoc, XNode, child, childrenOf, decodeUtf8, nodeText, parseXml } from './xml';
import { parseNumber, parseNumbers } from './num';

export type Role =
  | 'pos' | 'rotate' | 'zoom'
  | 'angle' | 'length' | 'offset'
  | 'weight' | 'varparam'
  | 'palette' | 'blend' | 'opacity'
  | 'baseweight' | 'xaos'
  | 'timescale' | 'imaging';

export type ListKind = 'pre_transforms' | 'transforms' | 'post_transforms';

/** A curve as the file holds it. `values` is flat: comps numbers per knot. */
export interface NativeCurve {
  comps: 1 | 2;
  knots: number[];
  values: number[];
  back: number[] | null;
  forw: number[] | null;
  node: XNode;
}

export interface Param {
  path: string;
  kind: 'real' | 'vec2';
  role: Role;
  node: XNode;
  /** Static value(s); for a curve, its first knot. */
  value: number[];
  curve: NativeCurve | null;
  /** False for imaging values, time_scale and anything else Chaotica cannot key (reference, section 3). */
  animatable: boolean;
  readOnlyReason?: string;
  label: string;
  /** Where the row sits in the tree, outermost first. */
  group: string[];
  iterator?: number;
  lens?: boolean;
  list?: ListKind;
  listIndex?: number;
  variation?: string;
  paramName?: string;
  /** The parameter named like its variation: the variation's weight. */
  isVarWeight?: boolean;
}

export interface VariationInfo {
  node: XNode;
  name: string;
  label: string;
  /** Parameter names in file order, with their paths. */
  params: { name: string; path: string }[];
  weightPath: string | null;
}

export interface TransformInfo {
  node: XNode;
  prefix: string;
  pre: XNode | null;
  post: XNode | null;
  lists: Record<ListKind, { node: XNode | null; items: VariationInfo[] }>;
}

export interface IteratorInfo {
  node: XNode;
  index: number;
  label: string;
  transform: TransformInfo | null;
  shader: XNode | null;
  weights: XNode | null;
  /** Number of per-iterator weights the file holds for this iterator. */
  toCount: number;
}

export interface AnimSettings {
  length: number | null;
  fps: number | null;
  exposureTime: number | null;
  exposureShape: string | null;
  wrap: boolean | null;
  nodes: Partial<Record<AnimName, XNode>>;
}

export const ANIM_NAMES = ['anim_length', 'anim_fps', 'anim_exposure_time', 'anim_exposure_shape', 'wrap_anim'] as const;
export type AnimName = (typeof ANIM_NAMES)[number];
const ANIM_TAGS: Record<AnimName, string> = {
  anim_length: 'real', anim_fps: 'real', anim_exposure_time: 'real', anim_exposure_shape: 'string', wrap_anim: 'bool',
};
export const animTag = (n: AnimName) => ANIM_TAGS[n];

export interface ImagingInfo {
  node: XNode | null;
  width: number;
  height: number;
  /** Every leaf of the imaging node by name: its text. */
  values: Record<string, string>;
  nodes: Record<string, XNode>;
  /** Tone curves by name ("overall", "0", "5", "10"). */
  toneCurves: Record<string, { knots: number[]; values: number[] }>;
}

export interface Flame {
  doc: XDoc;
  ifs: XNode;
  ifsIndex: number;
  ifsCount: number;
  name: string;
  formatVersion: number | null;
  params: Param[];
  byPath: Map<string, Param>;
  camera: { node: XNode | null; lens: TransformInfo | null };
  iterators: IteratorInfo[];
  anim: AnimSettings;
  imaging: ImagingInfo;
  /** Palette as r g b triples in 0..1, and how many entries the table really has. */
  palette: Float32Array;
  paletteCount: number;
  paletteNode: XNode | null;
  /** Things passed through unchanged that the user should know about (check 17). */
  notes: string[];
  /** Doubles used by every animation curve in the whole file (all IFS), as Chaotica counts them. */
  curveCostAll: number;
  /** Curves outside the parameter tree (other IFS, unknown nodes): passed through. */
  curveCostForeign: number;
}

export class LegacyFileError extends Error {
  constructor() {
    super('This is a legacy flam3_IFS file from before Chaotica 1.0. Open it in Chaotica 2 and save it again, then open that file here.');
    this.name = 'LegacyFileError';
  }
}

export class NotChaosError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotChaosError';
  }
}

export interface ChaosFile {
  doc: XDoc;
  formatVersion: number | null;
  ifsNodes: XNode[];
  ifsNames: string[];
  legacy: boolean;
}

export function parseChaos(src: string): ChaosFile {
  const doc = parseXml(src);
  if (doc.root.tag !== 'world') throw new NotChaosError(`Not a Chaotica world: the root element is <${doc.root.tag}>.`);
  const fv = child(doc.root, 'int', 'format_version');
  const ifsNodes = childrenOf(doc.root, 'IFS');
  const legacy = ifsNodes.length === 0 && !!child(doc.root, 'flam3_IFS');
  return {
    doc,
    formatVersion: fv ? parseNumber(nodeText(doc, fv)) : null,
    ifsNodes,
    ifsNames: ifsNodes.map((n) => decodeUtf8(n.attrs.name ?? '')),
    legacy,
  };
}

export function curveCost(knots: number, comps: number): number {
  return knots * (comps + 3);
}

function table(doc: XDoc, parent: XNode, name: string): number[] | null {
  const t = child(parent, 'table', name);
  if (!t) return null;
  const v = child(t, 'values');
  return parseNumbers(nodeText(doc, v ?? t));
}

export function readCurve(doc: XDoc, node: XNode): NativeCurve | null {
  const comps = node.tag === 'vec2_curve' ? 2 : node.tag === 'curve' ? 1 : 0;
  if (!comps) return null;
  const knots = table(doc, node, 'knots');
  const values = table(doc, node, 'values');
  if (!knots || !values || !knots.length || values.length !== knots.length * comps) return null;
  const back = table(doc, node, 'back_tension');
  const forw = table(doc, node, 'forw_tension');
  return {
    comps: comps as 1 | 2, knots, values,
    back: back && back.length === knots.length ? back : null,
    forw: forw && forw.length === knots.length ? forw : null,
    node,
  };
}

const AFFINE_FIELDS: { name: string; role: Role; label: string }[] = [
  { name: 'x_axis_angle', role: 'angle', label: 'X axis angle' },
  { name: 'x_axis_length', role: 'length', label: 'X axis length' },
  { name: 'y_axis_angle', role: 'angle', label: 'Y axis angle' },
  { name: 'y_axis_length', role: 'length', label: 'Y axis length' },
  { name: 'offset', role: 'offset', label: 'Offset' },
];

const IMAGING_REASON = 'Chaotica renders every frame transparent when an imaging value is keyed, so these cannot be animated.';

export function readFlame(file: ChaosFile, ifsIndex = 0): Flame {
  if (file.legacy) throw new LegacyFileError();
  const { doc } = file;
  const ifs = file.ifsNodes[ifsIndex];
  if (!ifs) throw new NotChaosError('This world holds no IFS.');

  const params: Param[] = [];
  const byPath = new Map<string, Param>();
  const notes: string[] = [];

  const add = (node: XNode, path: string, role: Role, label: string, group: string[], extra: Partial<Param> = {}): Param | null => {
    if (node.tag !== 'real' && node.tag !== 'vec2') return null;
    const kind = node.tag as 'real' | 'vec2';
    const comps = kind === 'vec2' ? 2 : 1;
    let curve: NativeCurve | null = null;
    let value: number[];
    const cn = node.children.find((c) => c.tag === 'curve' || c.tag === 'vec2_curve');
    if (cn) {
      curve = readCurve(doc, cn);
      if (curve && curve.comps !== comps) curve = null;
      value = curve ? curve.values.slice(0, comps) : new Array(comps).fill(0);
      if (!curve) notes.push(`${path}: holds a curve Flamekeys cannot read; it is passed through unchanged.`);
    } else {
      value = parseNumbers(nodeText(doc, node));
      if (value.length !== comps || value.some((v) => !Number.isFinite(v))) {
        notes.push(`${path}: "${nodeText(doc, node).trim().slice(0, 40)}" is not ${comps === 2 ? 'two numbers' : 'a number'}; it is passed through unchanged.`);
        return null;
      }
    }
    if (byPath.has(path)) {
      let k = 2;
      while (byPath.has(`${path}#${k}`)) k++;
      path = `${path}#${k}`;
    }
    const animatable = role !== 'imaging' && role !== 'timescale' && (!cn || !!curve);
    const p: Param = { path, kind, role, node, value, curve, animatable, label, group, ...extra };
    if (role === 'imaging') p.readOnlyReason = IMAGING_REASON;
    if (role === 'timescale') p.readOnlyReason = 'Time scale is never keyed in Chaotica; it is passed through.';
    params.push(p);
    byPath.set(path, p);
    return p;
  };

  const readTransform = (node: XNode, prefix: string, group: string[], extra: Partial<Param>): TransformInfo => {
    const affines = childrenOf(node, 'affine2');
    const named = (re: RegExp) => affines.find((a) => re.test(a.attrs.name ?? '')) ?? null;
    let pre = named(/^\s*pre/i);
    let post = named(/^\s*post/i);
    if (!pre && affines.length && affines[0] !== post) pre = affines[0];
    if (!post && affines.length > 1 && affines[1] !== pre) post = affines[1];
    for (const [key, an, title] of [['pre', pre, 'Pre affine'], ['post', post, 'Post affine']] as const) {
      if (!an) continue;
      for (const f of AFFINE_FIELDS) {
        const leaf = an.children.find((c) => c.attrs.name === f.name);
        if (leaf) add(leaf, `${prefix}.${key}.${f.name}`, f.role, f.label, [...group, title], extra);
      }
    }
    const lists = {} as TransformInfo['lists'];
    const titles: Record<ListKind, string> = { pre_transforms: 'Pre transforms', transforms: 'Transforms', post_transforms: 'Post transforms' };
    for (const lk of ['pre_transforms', 'transforms', 'post_transforms'] as ListKind[]) {
      const ln = child(node, 'node', lk);
      const items: VariationInfo[] = [];
      if (ln) {
        ln.children.forEach((vn) => {
          if (vn.tag !== 'flam3_variation' && vn.tag !== 'transform') return;
          const nameNode = child(vn, 'string', 'variation_name') ?? child(vn, 'string', 'type_name') ?? child(vn, 'string');
          const vname = nameNode ? nodeText(doc, nameNode).trim() : '';
          const idx = items.length;
          const vp = `${prefix}.${lk}[${idx}]`;
          const info: VariationInfo = { node: vn, name: vname, label: decodeUtf8(vn.attrs.name ?? vname), params: [], weightPath: null };
          const pn = child(vn, 'params');
          if (pn) {
            for (const leaf of pn.children) {
              const pname = leaf.attrs.name ?? '';
              const isW = pname === vname;
              const p = add(leaf, `${vp}.params.${pname}`, isW ? 'weight' : 'varparam', isW ? 'Weight' : decodeUtf8(pname),
                [...group, titles[lk], `${idx + 1}. ${vname}`],
                { ...extra, list: lk, listIndex: idx, variation: vname, paramName: pname, isVarWeight: isW });
              if (p) {
                info.params.push({ name: pname, path: p.path });
                if (isW && !info.weightPath) info.weightPath = p.path;
              }
            }
          }
          items.push(info);
        });
      }
      lists[lk] = { node: ln, items };
    }
    return { node, prefix, pre, post, lists };
  };

  // Camera
  const camNode = child(ifs, 'camera');
  let lens: TransformInfo | null = null;
  if (camNode) {
    const g = ['Camera'];
    const pos = child(camNode, 'vec2', 'pos');
    if (pos) add(pos, 'camera.pos', 'pos', 'Position', g);
    const rot = child(camNode, 'real', 'rotate');
    if (rot) add(rot, 'camera.rotate', 'rotate', 'Rotation', g);
    const sw = child(camNode, 'real', 'sensor_width');
    if (sw) add(sw, 'camera.sensor_width', 'zoom', 'Zoom (sensor width)', g);
    const lt = child(camNode, 'flam3_transform');
    if (lt) lens = readTransform(lt, 'camera.lens', ['Camera lens'], { lens: true });
  } else {
    notes.push('This IFS has no camera.');
  }

  // Iterators
  const iterators: IteratorInfo[] = [];
  const itList = child(ifs, 'node', 'iterators') ?? ifs.children.find((c) => c.tag === 'node' && c.children.some((x) => x.tag === 'iterator')) ?? null;
  if (itList) {
    for (const it of itList.children) {
      if (it.tag !== 'iterator') continue;
      const index = iterators.length;
      const prefix = `iterators[${index}]`;
      const label = `Iterator ${index + 1}`;
      const g = [label];
      const extra = { iterator: index };
      const tn = child(it, 'flam3_transform');
      const transform = tn ? readTransform(tn, prefix, g, extra) : null;
      const shader = child(it, 'flam3_shader');
      if (shader) {
        const gs = [...g, 'Colour'];
        const pi = child(shader, 'real', 'palette_index');
        if (pi) add(pi, `${prefix}.shader.palette_index`, 'palette', 'Palette index', gs, extra);
        const bs = child(shader, 'real', 'blend_speed');
        if (bs) add(bs, `${prefix}.shader.blend_speed`, 'blend', 'Blend speed', gs, extra);
        const op = child(shader, 'real', 'opacity');
        if (op) add(op, `${prefix}.shader.opacity`, 'opacity', 'Opacity', gs, extra);
      }
      const weights = child(it, 'weights_selector');
      let toCount = 0;
      if (weights) {
        const gw = [...g, 'Weights'];
        const base = weights.children.find((c) => c.tag === 'real');
        if (base) add(base, `${prefix}.weights.base`, 'baseweight', 'Base weight', gw, extra);
        const per = child(weights, 'node', 'per_iterator_weights') ?? child(weights, 'node');
        if (per) {
          for (const w of per.children) {
            if (w.tag !== 'real') continue;
            add(w, `${prefix}.weights.to[${toCount}]`, 'xaos', `To iterator ${toCount + 1}`, gw, extra);
            toCount++;
          }
        }
      }
      const ts = child(it, 'real', 'time_scale');
      if (ts) {
        const p = add(ts, `${prefix}.time_scale`, 'timescale', 'Time scale', g, extra);
        if (p && (p.curve || p.value[0] !== 1)) notes.push(`${label}: time_scale is not 1; it is passed through unchanged.`);
      }
      iterators.push({ node: it, index, label: decodeUtf8(it.attrs.name ?? ''), transform, shader, weights, toCount });
    }
  } else {
    notes.push('This IFS has no iterators.');
  }

  // Imaging
  const imgNode = child(ifs, 'imaging');
  const imaging: ImagingInfo = { node: imgNode, width: 0, height: 0, values: {}, nodes: {}, toneCurves: {} };
  if (imgNode) {
    for (const c of imgNode.children) {
      const nm = c.attrs.name;
      if (c.tag === 'curves') {
        for (const tc of c.children) {
          const kn = table(doc, tc, 'knots');
          const va = table(doc, tc, 'values');
          if (tc.tag === 'curve' && kn && va && kn.length === va.length) imaging.toneCurves[tc.attrs.name ?? ''] = { knots: kn, values: va };
        }
        continue;
      }
      if (!nm) continue;
      imaging.nodes[nm] = c;
      if (c.tag === 'real') add(c, `imaging.${nm}`, 'imaging', nm, ['Imaging']);
      if (!c.children.length) imaging.values[nm] = nodeText(doc, c).trim();
    }
    imaging.width = parseNumber(imaging.values.image_width ?? '0') || 0;
    imaging.height = parseNumber(imaging.values.image_height ?? '0') || 0;
  }

  // Animation settings
  const anim: AnimSettings = { length: null, fps: null, exposureTime: null, exposureShape: null, wrap: null, nodes: {} };
  for (const n of ANIM_NAMES) {
    const an = child(ifs, ANIM_TAGS[n], n);
    if (!an) continue;
    anim.nodes[n] = an;
    const txt = nodeText(doc, an).trim();
    if (n === 'anim_length') anim.length = parseNumber(txt);
    else if (n === 'anim_fps') anim.fps = parseNumber(txt);
    else if (n === 'anim_exposure_time') anim.exposureTime = parseNumber(txt);
    else if (n === 'anim_exposure_shape') anim.exposureShape = txt;
    else anim.wrap = txt === 'true';
  }

  // Palette
  let palette = new Float32Array(0);
  let paletteCount = 0;
  let paletteNode: XNode | null = null;
  const col = child(ifs, 'colouring');
  if (col) {
    paletteNode = child(col, 'table', 'flam3_palette');
    if (paletteNode) {
      const v = child(paletteNode, 'values');
      const nums = parseNumbers(nodeText(doc, v ?? paletteNode));
      palette = Float32Array.from(nums);
      paletteCount = nums.length / 3;
    }
  }

  // Curve data of the whole file, and what lies outside the tree.
  const mine = new Set<XNode>();
  for (const p of params) if (p.curve) mine.add(p.curve.node);
  let curveCostAll = 0;
  let curveCostForeign = 0;
  let foreignCount = 0;
  const walk = (n: XNode) => {
    if ((n.tag === 'curve' || n.tag === 'vec2_curve') && n.attrs.name === 'val_curve') {
      const kn = table(doc, n, 'knots');
      const cost = curveCost(kn ? kn.length : 0, n.tag === 'vec2_curve' ? 2 : 1);
      curveCostAll += cost;
      if (!mine.has(n)) { curveCostForeign += cost; foreignCount++; }
      return;
    }
    for (const c of n.children) walk(c);
  };
  walk(doc.root);
  if (file.ifsNodes.length > 1) notes.push(`This world holds ${file.ifsNodes.length} IFS; "${decodeUtf8(ifs.attrs.name ?? '')}" is being animated and the others are passed through unchanged.`);
  if (foreignCount) notes.push(`${foreignCount} curve${foreignCount === 1 ? '' : 's'} outside the animated IFS or on unknown nodes ${foreignCount === 1 ? 'is' : 'are'} passed through unchanged.`);
  const known = new Set(['imaging', 'camera', 'node', 'colouring', 'real', 'string', 'bool']);
  for (const c of ifs.children) {
    if (!known.has(c.tag) || (c.tag === 'node' && c !== itList)) notes.push(`Unknown node <${c.tag}${c.attrs.name ? ` name="${decodeUtf8(c.attrs.name)}"` : ''}> is passed through unchanged.`);
  }

  return {
    doc, ifs, ifsIndex, ifsCount: file.ifsNodes.length, name: decodeUtf8(ifs.attrs.name ?? ''), formatVersion: file.formatVersion,
    params, byPath, camera: { node: camNode, lens }, iterators, anim, imaging, palette, paletteCount, paletteNode, notes,
    curveCostAll, curveCostForeign,
  };
}

export function openFlame(src: string, ifsIndex = 0): Flame {
  return readFlame(parseChaos(src), ifsIndex);
}

// ---------------------------------------------------------------- channels

/** A channel is one animatable number: a real, or one component of a vec2 ("camera.pos.x"). */
export function channelsOf(p: Param): string[] {
  return p.kind === 'vec2' ? [`${p.path}.x`, `${p.path}.y`] : [p.path];
}

export function splitChannel(flame: Flame, channel: string): { param: Param; comp: number } | null {
  const p = flame.byPath.get(channel);
  if (p && p.kind === 'real') return { param: p, comp: 0 };
  const dot = channel.lastIndexOf('.');
  if (dot > 0) {
    const tail = channel.slice(dot + 1);
    const q = flame.byPath.get(channel.slice(0, dot));
    if (q && q.kind === 'vec2' && (tail === 'x' || tail === 'y')) return { param: q, comp: tail === 'x' ? 0 : 1 };
  }
  return null;
}
