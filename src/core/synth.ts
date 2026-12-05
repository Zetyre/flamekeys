/**
 * Writing a whole .chaos world from a plain description. Used for the example flames, the calibration files and
 * the tests: every flame Flamekeys ships is written here, none comes from Chaotica or from anyone's library.
 */
import { formatNumber } from './num';

export interface SynthCurve {
  knots: number[];
  /** One number per knot (real) or two (vec2), flat. */
  values: number[];
  back?: number[] | null;
  forw?: number[] | null;
}
export type SynthVal = number | SynthCurve;
export type SynthVec = [number, number] | SynthCurve;

export interface SynthAffine {
  xa?: SynthVal; xl?: SynthVal; ya?: SynthVal; yl?: SynthVal; offset?: SynthVec;
}
export interface SynthVar {
  name: string;
  /** Parameters in order; the one named like the variation is its weight (added as 1 when absent). */
  params?: Record<string, SynthVal>;
}
export interface SynthXf {
  pre?: SynthAffine;
  post?: SynthAffine;
  preChain?: SynthVar[];
  sum?: SynthVar[];
  postChain?: SynthVar[];
}
export interface SynthIterator extends SynthXf {
  paletteIndex?: SynthVal;
  blendSpeed?: SynthVal;
  opacity?: SynthVal;
  baseWeight?: SynthVal;
  /** Per-iterator weights (the transition row); 1 for all when absent. */
  to?: SynthVal[];
}
export interface SynthFlame {
  name: string;
  width?: number;
  height?: number;
  camera?: { pos?: SynthVec; rotate?: SynthVal; sensorWidth?: SynthVal; lens?: SynthXf };
  iterators: SynthIterator[];
  /** 256 x 3 numbers, or colour stops [position 0..1, r, g, b] to interpolate. */
  palette?: number[] | [number, number, number, number][];
  imaging?: Record<string, string | number | SynthCurve>;
  anim?: { length?: number; fps?: number; exposureTime?: number; exposureShape?: string; wrap?: boolean };
  /** "\r\n" (as Chaotica on Windows) by default. */
  newline?: string;
  paletteEntries?: number;
}

export const SYNTH_MARK = 'written for Flamekeys';

export function gradient(stops: [number, number, number, number][], n = 256): number[] {
  const st = stops.slice().sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 0 : i / (n - 1);
    let k = 0;
    while (k < st.length - 2 && x > st[k + 1][0]) k++;
    const a = st[k];
    const b = st[Math.min(st.length - 1, k + 1)];
    const f = b[0] > a[0] ? Math.min(1, Math.max(0, (x - a[0]) / (b[0] - a[0]))) : 0;
    for (let c = 1; c <= 3; c++) out.push(Math.round((a[c] + (b[c] - a[c]) * f) * 1e6) / 1e6);
  }
  return out;
}

export function synthChaos(f: SynthFlame): string {
  const nl = f.newline ?? '\r\n';
  const L: string[] = [];
  const line = (depth: number, text: string) => L.push('\t'.repeat(depth) + text);
  const nums = (a: number[]) => a.map(formatNumber).join(' ');
  const isCurve = (v: unknown): v is SynthCurve => typeof v === 'object' && v !== null && !Array.isArray(v) && 'knots' in (v as object);

  const table = (d: number, name: string, values: string) => {
    line(d, `<table name="${name}">`);
    line(d + 1, `<values>${values}</values>`);
    line(d, '</table>');
  };
  const curve = (d: number, tag: string, name: string, c: SynthCurve) => {
    line(d, `<${tag} name="${name}">`);
    table(d + 1, 'knots', nums(c.knots));
    table(d + 1, 'values', nums(c.values));
    if (c.back !== null) table(d + 1, 'back_tension', nums(c.back ?? c.knots.map(() => 0)));
    if (c.forw !== null) table(d + 1, 'forw_tension', nums(c.forw ?? c.knots.map(() => 0)));
    line(d, `</${tag}>`);
  };
  const real = (d: number, name: string, v: SynthVal) => {
    if (isCurve(v)) {
      line(d, `<real name="${name}">`);
      curve(d + 1, 'curve', 'val_curve', v);
      line(d, '</real>');
    } else line(d, `<real name="${name}">${formatNumber(v)}</real>`);
  };
  const vec2 = (d: number, name: string, v: SynthVec) => {
    if (isCurve(v)) {
      line(d, `<vec2 name="${name}">`);
      curve(d + 1, 'vec2_curve', 'val_curve', v);
      line(d, '</vec2>');
    } else line(d, `<vec2 name="${name}">${nums(v)}</vec2>`);
  };
  const affine = (d: number, name: string, a: SynthAffine) => {
    line(d, `<affine2 name="${name}">`);
    real(d + 1, 'x_axis_angle', a.xa ?? 0);
    real(d + 1, 'x_axis_length', a.xl ?? 1);
    real(d + 1, 'y_axis_angle', a.ya ?? 90);
    real(d + 1, 'y_axis_length', a.yl ?? 1);
    vec2(d + 1, 'offset', a.offset ?? [0, 0]);
    line(d, '</affine2>');
  };
  const varList = (d: number, name: string, list: SynthVar[] | undefined, always: boolean) => {
    if (!list && !always) return;
    line(d, `<node name="${name}">`);
    for (const v of list ?? []) {
      line(d + 1, `<flam3_variation name="${v.name}">`);
      line(d + 2, `<string name="variation_name">${v.name}</string>`);
      line(d + 2, '<params>');
      const params = { ...(v.params ?? {}) };
      if (!(v.name in params)) real(d + 3, v.name, 1);
      for (const [k, val] of Object.entries(params)) real(d + 3, k, val);
      line(d + 2, '</params>');
      line(d + 1, '</flam3_variation>');
    }
    line(d, '</node>');
  };
  const transform = (d: number, name: string, x: SynthXf) => {
    line(d, `<flam3_transform name="${name}">`);
    affine(d + 1, 'Pre affine', x.pre ?? {});
    if (x.post) affine(d + 1, 'Post affine', x.post);
    varList(d + 1, 'pre_transforms', x.preChain, false);
    varList(d + 1, 'transforms', x.sum ?? [{ name: 'linear' }], true);
    varList(d + 1, 'post_transforms', x.postChain, false);
    line(d, '</flam3_transform>');
  };

  const w = f.width ?? 512;
  const h = f.height ?? 512;
  line(0, `<?xml version="1.0" encoding="utf-8"?>`);
  line(0, `<world name="${SYNTH_MARK}">`);
  line(1, '<int name="format_version">2</int>');
  line(1, `<IFS name="${f.name}">`);
  line(2, '<imaging name="Imaging">');
  const img: Record<string, string | number | SynthCurve> = {
    image_width: w, image_height: h, image_aa_level: 2, image_layers: 1,
    antialiasing_mode: 'mitchell-netravali', mitchell_netravali_blur: 0.5, mitchell_netravali_ring: 0.25, mitchell_netravali_width: 4,
    brightness: 4, background_colour: '0 0 0 1', apply_bg_before_curves: 'true', flam3_gamma: 3, flam3_vibrancy: 1,
    flam3_use_highlight_power: 'false', flam3_highlight_power: 0.05, flam3_gamma_linear_threshold: 0,
    ...(f.imaging ?? {}),
  };
  const INT = new Set(['image_width', 'image_height', 'image_aa_level', 'image_layers', 'image_quality']);
  const STR = new Set(['antialiasing_mode']);
  const BOOL = new Set(['apply_bg_before_curves', 'flam3_use_highlight_power']);
  for (const [k, v] of Object.entries(img)) {
    if (isCurve(v)) real(3, k, v);
    else if (INT.has(k)) line(3, `<int name="${k}">${v}</int>`);
    else if (STR.has(k)) line(3, `<string name="${k}">${v}</string>`);
    else if (BOOL.has(k)) line(3, `<bool name="${k}">${v}</bool>`);
    else if (k === 'background_colour') line(3, `<vec4 name="${k}">${v}</vec4>`);
    else line(3, `<real name="${k}">${typeof v === 'number' ? formatNumber(v) : v}</real>`);
  }
  line(3, '<curves>');
  for (const nm of ['overall', '0', '5', '10']) {
    line(4, `<curve name="${nm}">`);
    table(5, 'knots', '0 0.25 0.5 0.75 1');
    table(5, 'values', '0 0.25 0.5 0.75 1');
    table(5, 'back_tension', '1 0 0 0 1');
    table(5, 'forw_tension', '1 0 0 0 1');
    line(4, '</curve>');
  }
  line(3, '</curves>');
  table(3, 'layer_weights', '1 1 1 1');
  line(2, '</imaging>');
  if (f.anim) {
    const a = f.anim;
    if (a.length !== undefined) line(2, `<real name="anim_length">${formatNumber(a.length)}</real>`);
    if (a.fps !== undefined) line(2, `<real name="anim_fps">${formatNumber(a.fps)}</real>`);
    if (a.exposureTime !== undefined) line(2, `<real name="anim_exposure_time">${formatNumber(a.exposureTime)}</real>`);
    if (a.exposureShape !== undefined) line(2, `<string name="anim_exposure_shape">${a.exposureShape}</string>`);
    if (a.wrap !== undefined) line(2, `<bool name="wrap_anim">${a.wrap}</bool>`);
  }
  const cam = f.camera ?? {};
  line(2, '<camera name="Camera">');
  vec2(3, 'pos', cam.pos ?? [0, 0]);
  real(3, 'rotate', cam.rotate ?? 0);
  real(3, 'sensor_width', cam.sensorWidth ?? 4);
  if (cam.lens) transform(3, 'Camera transform', cam.lens);
  line(2, '</camera>');
  line(2, '<node name="iterators">');
  f.iterators.forEach((it, i) => {
    line(3, `<iterator name="Iterator ${i + 1}">`);
    transform(4, 'flam3 xform', it);
    line(4, '<flam3_shader name="Shader">');
    real(5, 'palette_index', it.paletteIndex ?? (f.iterators.length > 1 ? i / (f.iterators.length - 1) : 0));
    real(5, 'blend_speed', it.blendSpeed ?? 0.5);
    real(5, 'opacity', it.opacity ?? 1);
    table(5, 'layer_weights', '1 1 1 1');
    line(4, '</flam3_shader>');
    line(4, '<weights_selector name="Weights">');
    real(5, 'base_weight', it.baseWeight ?? 1);
    line(5, '<node name="per_iterator_weights">');
    f.iterators.forEach((_, j) => real(6, `Iterator ${j + 1} weight`, it.to?.[j] ?? 1));
    line(5, '</node>');
    line(4, '</weights_selector>');
    line(4, '<real name="time_scale">1</real>');
    line(3, '</iterator>');
  });
  line(2, '</node>');
  line(2, '<colouring name="Colouring">');
  let pal: number[];
  const p = f.palette ?? [[0, 0.05, 0.02, 0.2], [0.35, 0.9, 0.3, 0.1], [0.7, 1, 0.85, 0.4], [1, 0.3, 0.6, 1]];
  if (Array.isArray(p[0])) pal = gradient(p as [number, number, number, number][], f.paletteEntries ?? 256);
  else pal = p as number[];
  table(3, 'flam3_palette', nums(pal));
  line(2, '</colouring>');
  line(1, '</IFS>');
  line(0, '</world>');
  return L.join(nl) + nl;
}
