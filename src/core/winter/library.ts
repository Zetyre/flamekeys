/**
 * The transform library: definitions read from the user's own Chaotica files (or the built-in set), compiled on
 * demand to a JavaScript function and a GLSL function. Nothing from Chaotica is stored in the repository; a
 * `TransformDef` holds text that lives only in the user's browser.
 */
import { Dialect, GLSL, JS, Lowerer, Val } from './lower';
import { Expr, WinterError, freeVars, parseWinter } from './parse';

export interface ParamMeta {
  name: string;
  def: number;
  min?: number;
  max?: number;
  demo?: number;
  notes?: string;
}

export interface TransformDef {
  name: string;
  origin: 'builtin' | 'stock' | 'user';
  /** File the definition came from (shown in the "user transforms in use" list). */
  file: string;
  inputs: ParamMeta[];
  internals: string[];
  nUnit: number;
  nGauss: number;
  init: string;
  eval: string;
}

export interface CompiledTransform {
  def: TransformDef;
  /** Input parameter values (in the order of def.inputs) -> internal parameters. */
  init(inputs: ArrayLike<number>, out: Float64Array | number[]): void;
  /** One evaluation. P holds the internal parameters from offset o; R holds unit randoms, then gaussian ones. */
  eval(P: ArrayLike<number>, o: number, x: number, y: number, R: ArrayLike<number>, out: Float64Array | number[]): void;
  /** `vec2 NAME(vec2 p, int o, inout uint s)`; reads parameters with fkP(o + i), randoms with fkRand(s) / fkGauss(s). */
  glsl: string;
  glslName: string;
  dividesByWeight: boolean;
}

// ---------------------------------------------------------------- reading

/**
 * Read every transform_def of a library file. Deliberately tolerant (some user files in the wild have attributes
 * run together or merge-conflict markers in them): it looks for the pieces instead of parsing the document.
 */
export function readTransformXml(text: string, origin: TransformDef['origin'], file: string): { defs: TransformDef[]; problems: string[] } {
  const defs: TransformDef[] = [];
  const problems: string[] = [];
  // Comments may hold anything; CDATA sections never hold a comment opener in practice, but protect them anyway.
  const stripped = text.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->/g, (m) => (m.startsWith('<!--') ? '' : m));
  const block = /<transform_def\s+name\s*=\s*"([^"]+)"\s*>([\s\S]*?)<\/transform_def>/g;
  let m: RegExpExecArray | null;
  while ((m = block.exec(stripped))) {
    const name = m[1];
    const body = m[2];
    const node = (nm: string) => new RegExp(`<node\\s+name\\s*=\\s*"${nm}"\\s*>([\\s\\S]*?)</node>`).exec(body)?.[1];
    const str = (nm: string) => new RegExp(`<string\\s+name\\s*=\\s*"${nm}"\\s*>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([^<]*))\\s*</string>`).exec(body);
    const int = (nm: string) => Number(new RegExp(`<int\\s+name\\s*=\\s*"${nm}"\\s*>\\s*(\\d+)\\s*</int>`).exec(body)?.[1] ?? 0);
    const inNode = node('input_params');
    const internNode = node('internal_params');
    const init = str('winter_init_function');
    const ev = str('winter_eval_function');
    if (inNode === undefined || internNode === undefined || !init || !ev) { problems.push(`${name}: the definition is incomplete`); continue; }
    const inputs: ParamMeta[] = [];
    const real = /<(?:real|int)\s+([^>]*?)\s*(?:\/>|>([^<]*)<\/(?:real|int)>)/g;
    let r: RegExpExecArray | null;
    while ((r = real.exec(inNode))) {
      const attrs: Record<string, string> = {};
      const at = /([A-Za-z_]+)\s*=\s*"([^"]*)"/g;
      let a: RegExpExecArray | null;
      while ((a = at.exec(r[1]))) attrs[a[1]] = a[2];
      if (!attrs.name) continue;
      const numOf = (s: string | undefined) => (s !== undefined && s.trim() !== '' && Number.isFinite(Number(s)) ? Number(s) : undefined);
      const p: ParamMeta = { name: attrs.name, def: numOf(r[2]) ?? 0 };
      const min = numOf(attrs.minval ?? attrs.minvalue);
      const max = numOf(attrs.maxval);
      const demo = numOf(attrs.demoval);
      if (min !== undefined) p.min = min;
      if (max !== undefined) p.max = max;
      if (demo !== undefined) p.demo = demo;
      if (attrs.notes) p.notes = attrs.notes;
      inputs.push(p);
    }
    const internals: string[] = [];
    const inr = /<(?:real|int)\s+name\s*=\s*"([^"]+)"/g;
    while ((r = inr.exec(internNode))) internals.push(r[1]);
    if (!inputs.length || !internals.length) { problems.push(`${name}: no parameters found`); continue; }
    defs.push({ name, origin, file, inputs, internals, nUnit: int('num_unit_randoms'), nGauss: int('num_gauss_randoms'), init: (init[1] ?? init[2] ?? '').trim(), eval: (ev[1] ?? ev[2] ?? '').trim() });
  }
  return { defs, problems };
}

// ---------------------------------------------------------------- compiling

/** Random numbers one transform may ask for (the installed libraries use 12 at most). */
const MAX_RANDOMS = 64;

/** A GLSL name for any transform name: no double underscores (reserved), no characters outside [A-Za-z0-9_]. */
const glslIdent = (name: string) => `fkv_${name.replace(/[^A-Za-z0-9_]/g, (c) => `_x${c.charCodeAt(0).toString(16)}`).replace(/_+/g, (u) => (u.length > 1 ? '_u' : '_'))}`;

/** Does the code divide by something that depends on the first parameter (the weight)? Then weight 0 is unsafe. */
function dividesBy(e: Expr, weight: string): boolean {
  const tainted = new Set([weight]);
  const reads = (x: Expr) => { for (const v of freeVars(x)) if (tainted.has(v)) return true; return false; };
  const walk = (x: Expr): boolean => {
    switch (x.k) {
      case 'num': case 'var': return false;
      case 'un': return walk(x.a);
      case 'call': return (x.name === 'recip' && x.args.some(reads)) || x.args.some(walk);
      case 'bin': return (x.op === '/' && reads(x.b)) || walk(x.a) || walk(x.b);
      case 'if': return walk(x.c) || walk(x.a) || walk(x.b);
      case 'let': {
        let hit = false;
        for (const b of x.binds) { if (walk(b.value)) hit = true; if (reads(b.value)) tainted.add(b.name); else tainted.delete(b.name); }
        return walk(x.body) || hit;
      }
    }
  };
  return walk(e);
}

function lowerInit(d: Dialect, def: TransformDef, ast: Expr): { lines: string[]; out: Val } {
  const L = new Lowerer(d, { name: `${def.name}_init_result`, arity: def.internals.length });
  const env = new Map<string, Val>();
  def.inputs.forEach((p, i) => env.set(p.name, { ty: 'real', c: [`i${i}`] }));
  const out = L.lower(ast, env);
  if (out.ty !== 'init') throw new WinterError(`the init function does not end in ${def.name}_init_result(...)`);
  return { lines: L.lines, out };
}

function lowerEval(d: Dialect, def: TransformDef, ast: Expr): { lines: string[]; out: Val } {
  const L = new Lowerer(d);
  const env = new Map<string, Val>();
  def.internals.forEach((nm, i) => env.set(nm, { ty: 'real', c: [`p${i}`] }));
  env.set('p_in', { ty: 'vec2', c: ['x', 'y'] });
  for (let i = 0; i < def.nUnit; i++) env.set(`unit_rnd_${i}`, { ty: 'real', c: [`u${i}`] });
  for (let i = 0; i < def.nGauss; i++) env.set(`gauss_rnd_${i}`, { ty: 'real', c: [`g${i}`] });
  const out = L.lower(ast, env);
  if (out.ty !== 'vec2') throw new WinterError(`the eval function gives ${out.ty}, not a point`);
  return { lines: L.lines, out };
}

export function compileTransform(def: TransformDef): CompiledTransform {
  if (def.nUnit > MAX_RANDOMS || def.nGauss > MAX_RANDOMS) throw new WinterError(`asks for ${Math.max(def.nUnit, def.nGauss)} random numbers per point (${MAX_RANDOMS} at most)`);
  const initAst = parseWinter(def.init);
  const evalAst = parseWinter(def.eval);
  const used = freeVars(evalAst);

  const ji = lowerInit(JS, def, initAst);
  const initSrc = [
    '"use strict";',
    ...def.inputs.map((_p, i) => `  const i${i} = I[${i}];`),
    ...ji.lines,
    ...ji.out.c.map((e, i) => `  out[${i}] = ${e};`),
  ].join('\n');
  const je = lowerEval(JS, def, evalAst);
  const evalSrc = [
    '"use strict";',
    ...def.internals.map((nm, i) => (used.has(nm) ? `  const p${i} = P[o + ${i}];` : '')),
    ...Array.from({ length: def.nUnit }, (_v, i) => (used.has(`unit_rnd_${i}`) ? `  const u${i} = R[${i}];` : '')),
    ...Array.from({ length: def.nGauss }, (_v, i) => (used.has(`gauss_rnd_${i}`) ? `  const g${i} = R[${def.nUnit + i}];` : '')),
    ...je.lines,
    `  out[0] = ${je.out.c[0]};`,
    `  out[1] = ${je.out.c[1]};`,
  ].filter(Boolean).join('\n');
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const init = new Function('I', 'out', initSrc) as CompiledTransform['init'];
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const evalFn = new Function('P', 'o', 'x', 'y', 'R', 'out', evalSrc) as CompiledTransform['eval'];

  const ge = lowerEval(GLSL, def, evalAst);
  const glslName = glslIdent(def.name);
  const glsl = [
    `vec2 ${glslName}(vec2 fk_p, int fk_o, inout uint fk_s) {`,
    '  float x = fk_p.x;',
    '  float y = fk_p.y;',
    ...def.internals.map((nm, i) => (used.has(nm) ? `  float p${i} = fkP(fk_o + ${i});` : '')),
    // Only the randoms the code reads are drawn.
    ...Array.from({ length: def.nUnit }, (_v, i) => (used.has(`unit_rnd_${i}`) ? `  float u${i} = fkRand(fk_s);` : '')),
    ...Array.from({ length: def.nGauss }, (_v, i) => (used.has(`gauss_rnd_${i}`) ? `  float g${i} = fkGauss(fk_s);` : '')),
    ...ge.lines,
    `  return vec2(${ge.out.c[0]}, ${ge.out.c[1]});`,
    '}',
  ].filter(Boolean).join('\n');

  const weightIn = def.inputs[0]?.name ?? '';
  const weightInternal = def.internals[0] ?? '';
  return {
    def, init, eval: evalFn, glsl, glslName,
    dividesByWeight: dividesBy(evalAst, weightInternal) || dividesBy(initAst, weightIn),
  };
}

// ---------------------------------------------------------------- the library

export interface LibraryStats {
  total: number;
  ok: number;
  failed: { name: string; origin: string; reason: string }[];
}

export class Library {
  private defs = new Map<string, TransformDef>();
  private compiled = new Map<string, CompiledTransform | { error: string }>();
  /** True once the user's Chaotica library has been added. */
  connected = false;

  constructor(defs: TransformDef[] = []) { this.add(defs); }

  add(defs: TransformDef[]): void {
    for (const d of defs) { this.defs.set(d.name, d); this.compiled.delete(d.name); }
  }

  has(name: string): boolean { return this.defs.has(name); }
  def(name: string): TransformDef | undefined { return this.defs.get(name); }
  names(): string[] { return Array.from(this.defs.keys()); }
  all(): TransformDef[] { return Array.from(this.defs.values()); }

  /** The compiled transform, or null when it is missing or could not be translated (see `error`). */
  get(name: string): CompiledTransform | null {
    let c = this.compiled.get(name);
    if (!c) {
      const d = this.defs.get(name);
      if (!d) return null;
      try { c = compileTransform(d); } catch (e) { c = { error: e instanceof WinterError ? e.message : `could not be compiled (${(e as Error).message})` }; }
      this.compiled.set(name, c);
    }
    return 'error' in c ? null : c;
  }

  error(name: string): string | null {
    if (!this.defs.has(name)) return 'not in the library';
    this.get(name);
    const c = this.compiled.get(name)!;
    return 'error' in c ? c.error : null;
  }

  stats(origins?: TransformDef['origin'][]): LibraryStats {
    const out: LibraryStats = { total: 0, ok: 0, failed: [] };
    for (const d of this.defs.values()) {
      if (origins && !origins.includes(d.origin)) continue;
      out.total++;
      const err = this.error(d.name);
      if (err) out.failed.push({ name: d.name, origin: d.origin, reason: err }); else out.ok++;
    }
    return out;
  }
}
