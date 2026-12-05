/**
 * Winter subset -> code. One pass infers types bottom-up, resolves the stdlib overloads and lowers every vector,
 * complex and matrix value to scalar components; a dialect prints the result as JavaScript or as GLSL ES 3.00.
 * The semantics follow Glare's language reference and the stdlib's own definitions (reciprocal division,
 * min/max as comparisons, the complex sqrt and pow as written there).
 */
import { Expr, WinterError } from './parse';

export type Ty = 'real' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'complex' | 'mat2' | 'init';
type Kind = 'f' | 'i' | 'b';

export interface Val {
  ty: Ty;
  /** Scalar component expressions. */
  c: string[];
  /** The value, when it is a numeric literal. */
  lit?: number;
}

export interface Dialect {
  glsl: boolean;
  num(v: number): string;
  int(v: number): string;
  decl(kind: Kind, name: string, init?: string): string;
  call(fn: string, args: string[]): string;
  toReal(e: string): string;
  toInt(e: string): string;
  idiv(a: string, b: string): string;
}

const JS_FN: Record<string, string> = { atan2: 'Math.atan2', pow: 'Math.pow' };
export const JS: Dialect = {
  glsl: false,
  num: (v) => (Number.isFinite(v) ? (v < 0 ? `(${String(v)})` : String(v)) : Number.isNaN(v) ? 'NaN' : v > 0 ? 'Infinity' : '(-Infinity)'),
  int: (v) => (v < 0 ? `(${v})` : String(v)),
  decl: (_k, name, init) => (init === undefined ? `let ${name};` : `const ${name} = ${init};`),
  call: (fn, a) => (fn === 'fmod' ? `(${a[0]} % ${a[1]})` : `${JS_FN[fn] ?? `Math.${fn}`}(${a.join(', ')})`),
  toReal: (e) => e,
  toInt: (e) => `Math.trunc(${e})`,
  idiv: (a, b) => `Math.trunc(${a} / ${b})`,
};

const GLSL_FN: Record<string, string> = { atan2: 'fk_atan2', pow: 'fk_pow', fmod: 'fk_fmod', log: 'log', sign: 'sign', trunc: 'trunc' };
const GLSL_KIND: Record<Kind, string> = { f: 'float', i: 'int', b: 'bool' };
function glslNum(v: number): string {
  if (Number.isNaN(v)) return '(fkZero / fkZero)';
  if (!Number.isFinite(v)) return v > 0 ? '(1.0 / fkZero)' : '(-1.0 / fkZero)';
  let s = String(Math.abs(v));
  if (Math.abs(v) > 3.0e38) s = '3.0e38';
  if (!/[.e]/.test(s)) s += '.0';
  return v < 0 ? `(-${s})` : s;
}
export const GLSL: Dialect = {
  glsl: true,
  num: glslNum,
  int: (v) => (v < 0 ? `(${v})` : String(v)),
  decl: (k, name, init) => (init === undefined ? `${GLSL_KIND[k]} ${name};` : `${GLSL_KIND[k]} ${name} = ${init};`),
  call: (fn, a) => `${GLSL_FN[fn] ?? fn}(${a.join(', ')})`,
  toReal: (e) => `float(${e})`,
  toInt: (e) => `int(${e})`,
  idiv: (a, b) => `(${a} / ${b})`,
};

/** GLSL helpers the generated functions call. `fkZero` is a uniform holding 0 (constant folding must not see it). */
export const GLSL_PRELUDE = `
float fk_fmod(float a, float b) { return a - b * trunc(a / b); }
float fk_atan2(float y, float x) { return (x == 0.0 && y == 0.0) ? 0.0 : atan(y, x); }
float fk_pow(float x, float y) {
  if (x > 0.0) return pow(x, y);
  if (x == 0.0) return y == 0.0 ? 1.0 : (y > 0.0 ? 0.0 : 1.0 / fkZero);
  float iy = floor(y);
  if (iy != y) return fkZero / fkZero;
  float r = pow(-x, y);
  return (iy - 2.0 * floor(iy * 0.5)) == 0.0 ? r : -r;
}
`;

const SIZE: Record<Exclude<Ty, 'init'>, number> = { real: 1, int: 1, bool: 1, vec2: 2, vec3: 3, vec4: 4, complex: 2, mat2: 4 };
const kindOf = (ty: Ty): Kind => (ty === 'int' ? 'i' : ty === 'bool' ? 'b' : 'f');
const ATOM = /^(?:[A-Za-z_][A-Za-z0-9_]*|\d+(?:\.\d+)?(?:e[-+]?\d+)?)$/;

type Handler = (L: Lowerer, a: Val[]) => Val | null;
const FUNCS = new Map<string, Handler[]>();

export class Lowerer {
  lines: string[] = [];
  private n = 0;
  private depth = 1;
  constructor(readonly d: Dialect, private ctor: { name: string; arity: number } | null = null) {}

  emit(s: string): void { this.lines.push('  '.repeat(this.depth) + s); }
  fresh(): string { return `t${this.n++}`; }
  tmp(kind: Kind, expr: string): string { const nm = this.fresh(); this.emit(this.d.decl(kind, nm, expr)); return nm; }
  atom(expr: string, kind: Kind = 'f'): string { return ATOM.test(expr) ? expr : this.tmp(kind, expr); }
  /** The same value with every component cheap to repeat. */
  atoms(v: Val): Val { const k = kindOf(v.ty); return { ...v, c: v.c.map((e) => this.atom(e, k)) }; }
  real(e: string): Val { return { ty: 'real', c: [e] }; }
  num(v: number): Val { return { ty: 'real', c: [this.d.num(v)], lit: v }; }
  fn(name: string, ...args: string[]): string { return this.d.call(name, args); }

  toReal(v: Val): Val {
    if (v.ty === 'real') return v;
    if (v.ty !== 'int') throw new WinterError(`a number was expected, found ${v.ty}`);
    return v.lit !== undefined ? this.num(v.lit) : this.real(this.d.toReal(v.c[0]));
  }

  lower(e: Expr, env: Map<string, Val>): Val {
    switch (e.k) {
      case 'num': return e.int ? { ty: 'int', c: [this.d.int(e.value)], lit: e.value } : this.num(e.value);
      case 'var': {
        const v = env.get(e.name);
        if (!v) throw new WinterError(`unknown name "${e.name}"`);
        return v;
      }
      case 'un': {
        const a = this.lower(e.a, env);
        if (e.op === '!') { if (a.ty !== 'bool') throw new WinterError('"!" needs a truth value'); return { ty: 'bool', c: [`(!${a.c[0]})`] }; }
        if (a.ty === 'bool' || a.ty === 'init') throw new WinterError(`cannot negate ${a.ty}`);
        if (a.lit !== undefined) return a.ty === 'int' ? { ty: 'int', c: [this.d.int(-a.lit)], lit: -a.lit } : this.num(-a.lit);
        return { ty: a.ty, c: a.c.map((x) => `(-${x})`) };
      }
      case 'bin': return this.binary(e.op, this.lower(e.a, env), this.lower(e.b, env));
      case 'let': {
        const scope = new Map(env);
        for (const b of e.binds) {
          const v = this.lower(b.value, scope);
          // Literals stay literals (so "eps = 0" still coerces like the literal it is); everything else gets a name.
          scope.set(b.name, v.lit !== undefined ? v : this.atoms(v));
        }
        return this.lower(e.body, scope);
      }
      case 'if': return this.cond(e, env);
      case 'call': {
        const args = e.args.map((a) => this.lower(a, env));
        if (this.ctor && e.name === this.ctor.name) {
          if (args.length !== this.ctor.arity) throw new WinterError(`${e.name} takes ${this.ctor.arity} values, ${args.length} given`);
          return { ty: 'init', c: args.map((a) => this.toReal(a).c[0]) };
        }
        return this.call(e.name, args);
      }
    }
  }

  call(name: string, args: Val[]): Val {
    const hs = FUNCS.get(name);
    if (hs) {
      for (const h of hs) { const r = h(this, args); if (r) return r; }
      if (args.some((a) => a.ty === 'int')) {
        const conv = args.map((a) => (a.ty === 'int' ? this.toReal(a) : a));
        for (const h of hs) { const r = h(this, conv); if (r) return r; }
      }
    }
    throw new WinterError(hs ? `no version of ${name}(${args.map((a) => a.ty).join(', ')})` : `unknown function "${name}"`);
  }

  private cond(e: Extract<Expr, { k: 'if' }>, env: Map<string, Val>): Val {
    const c = this.lower(e.c, env);
    if (c.ty !== 'bool') throw new WinterError('the condition of "if" is not a truth value');
    const cv = this.atom(c.c[0], 'b');
    const outer = this.lines;
    this.depth++;
    this.lines = [];
    let a = this.lower(e.a, env);
    const la = this.lines;
    this.lines = [];
    let b = this.lower(e.b, env);
    const lb = this.lines;
    this.lines = outer;
    this.depth--;
    if (a.ty !== b.ty) {
      if ((a.ty === 'int' && b.ty === 'real') || (a.ty === 'real' && b.ty === 'int')) { a = this.toReal(a); b = this.toReal(b); } else throw new WinterError(`the branches of "if" differ: ${a.ty} and ${b.ty}`);
    }
    if (a.c.length !== b.c.length) throw new WinterError('the branches of "if" differ in size');
    if (!la.length && !lb.length) return { ty: a.ty, c: a.c.map((x, i) => `(${cv} ? ${x} : ${b.c[i]})`) };
    const k = kindOf(a.ty);
    const names = a.c.map(() => this.fresh());
    for (const nm of names) this.emit(this.d.decl(k, nm));
    this.emit(`if (${cv}) {`);
    this.lines.push(...la);
    this.depth++;
    names.forEach((nm, i) => this.emit(`${nm} = ${a.c[i]};`));
    this.depth--;
    this.emit('} else {');
    this.lines.push(...lb);
    this.depth++;
    names.forEach((nm, i) => this.emit(`${nm} = ${b.c[i]};`));
    this.depth--;
    this.emit('}');
    return { ty: a.ty, c: names };
  }

  private binary(op: string, a: Val, b: Val): Val {
    if (op === '&&' || op === '||') {
      if (a.ty !== 'bool' || b.ty !== 'bool') throw new WinterError(`"${op}" needs truth values`);
      return { ty: 'bool', c: [`(${a.c[0]} ${op} ${b.c[0]})`] };
    }
    const scalar = (v: Val) => v.ty === 'real' || v.ty === 'int';
    const cmp = op === '==' || op === '!=' || op === '<' || op === '>' || op === '<=' || op === '>=';
    if (cmp) {
      if (a.ty === 'bool' && b.ty === 'bool' && (op === '==' || op === '!=')) return { ty: 'bool', c: [`(${a.c[0]} ${op} ${b.c[0]})`] };
      if (scalar(a) && scalar(b)) {
        if (a.ty !== b.ty) { a = this.toReal(a); b = this.toReal(b); }
        return { ty: 'bool', c: [`(${a.c[0]} ${op} ${b.c[0]})`] };
      }
      if (op === '==' && a.ty === b.ty && a.ty !== 'init' && a.ty !== 'mat2') {
        const x = this.atoms(a);
        const y = this.atoms(b);
        return { ty: 'bool', c: [`(${x.c.map((e, i) => `${e} == ${y.c[i]}`).join(' && ')})`] };
      }
      throw new WinterError(`cannot compare ${a.ty} ${op} ${b.ty}`);
    }
    if (scalar(a) && scalar(b)) {
      if (a.ty === 'int' && b.ty === 'int') {
        return { ty: 'int', c: [op === '/' ? this.d.idiv(a.c[0], b.c[0]) : `(${a.c[0]} ${op} ${b.c[0]})`] };
      }
      const x = this.toReal(a);
      const y = this.toReal(b);
      // A literal division by zero is how the library writes infinity; fold it so no compiler has to.
      if (op === '/' && y.lit === 0 && x.lit !== undefined) return this.num(x.lit / y.lit);
      return this.real(`(${x.c[0]} ${op} ${y.c[0]})`);
    }
    const name = op === '+' ? 'op_add' : op === '-' ? 'op_sub' : op === '*' ? 'op_mul' : 'op_div';
    return this.call(name, [a, b]);
  }
}

// ---------------------------------------------------------------- the stdlib

function def(name: string, tys: Ty[], h: (L: Lowerer, ...a: Val[]) => Val): void {
  const list = FUNCS.get(name) ?? [];
  list.push((L, a) => (a.length === tys.length && a.every((v, i) => v.ty === tys[i]) ? h(L, ...a) : null));
  FUNCS.set(name, list);
}
const vec = (ty: Ty, c: string[]): Val => ({ ty, c });

for (const f of ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'exp', 'log', 'sqrt', 'abs', 'floor', 'ceil', 'sign']) {
  def(f, ['real'], (L, a) => L.real(L.fn(f, a.c[0])));
}
for (const f of ['atan2', 'pow', 'fmod']) def(f, ['real', 'real'], (L, a, b) => L.real(L.fn(f, a.c[0], b.c[0])));
def('toReal', ['int'], (L, a) => L.toReal(a));
def('toReal', ['real'], (_L, a) => a);
def('truncateToInt', ['real'], (L, a) => ({ ty: 'int', c: [L.d.toInt(a.c[0])] }));
def('floorToInt', ['real'], (L, a) => ({ ty: 'int', c: [L.d.toInt(L.fn('floor', a.c[0]))] }));
def('ceilToInt', ['real'], (L, a) => ({ ty: 'int', c: [L.d.toInt(L.fn('ceil', a.c[0]))] }));

const CONSTANTS: Record<string, number> = {
  pi: Math.PI, invpi: 1 / Math.PI, halfpi: Math.PI / 2, quartpi: Math.PI / 4, halfinvpi: 0.5 / Math.PI, twoinvpi: 2 / Math.PI, twopi: 2 * Math.PI, fourpi: 4 * Math.PI,
  halfsqrt3: Math.sqrt(3) / 2, sqrt3: Math.sqrt(3), halfsqrt2: Math.SQRT1_2, sqrt2: Math.SQRT2,
};
for (const [nm, v] of Object.entries(CONSTANTS)) def(nm, [], (L) => L.num(v));

// min and max are comparisons (so a NaN in the second place wins, as in the stdlib).
for (const ty of ['real', 'int'] as const) {
  def('min', [ty, ty], (L, a, b) => { const x = L.atoms(a); const y = L.atoms(b); return { ty, c: [`(${x.c[0]} < ${y.c[0]} ? ${x.c[0]} : ${y.c[0]})`] }; });
  def('max', [ty, ty], (L, a, b) => { const x = L.atoms(a); const y = L.atoms(b); return { ty, c: [`(${x.c[0]} > ${y.c[0]} ? ${x.c[0]} : ${y.c[0]})`] }; });
}
const smin = (L: Lowerer, a: string, b: string) => { const x = L.atom(a); const y = L.atom(b); return `(${x} < ${y} ? ${x} : ${y})`; };
const smax = (L: Lowerer, a: string, b: string) => { const x = L.atom(a); const y = L.atom(b); return `(${x} > ${y} ? ${x} : ${y})`; };
def('clamp', ['real', 'real', 'real'], (L, x, lo, hi) => L.real(smin(L, hi.c[0], smax(L, x.c[0], lo.c[0]))));
def('lerp', ['real', 'real', 'real'], (L, a, b, t) => { const u = L.atom(t.c[0]); return L.real(`(${a.c[0]} * (1.0 - ${u}) + ${b.c[0]} * ${u})`); });
for (const ty of ['vec2', 'vec3'] as const) {
  def('lerp', [ty, ty, 'real'], (L, a, b, t) => { const u = L.atom(t.c[0]); const v = L.tmp('f', `(1.0 - ${u})`); return vec(ty, a.c.map((x, i) => `(${x} * ${v} + ${b.c[i]} * ${u})`)); });
}
def('step', ['real', 'real'], (L, edge, x) => L.real(`(${x.c[0]} >= ${edge.c[0]} ? 1.0 : 0.0)`));
def('get_t', ['real', 'real', 'real'], (L, a, b, x) => { const a0 = L.atom(a.c[0]); return L.real(`((${x.c[0]} - ${a0}) / (${b.c[0]} - ${a0}))`); });
def('smoothstep', ['real', 'real', 'real'], (L, a, b, x) => {
  const a0 = L.atom(a.c[0]); const b0 = L.atom(b.c[0]); const x0 = L.atom(x.c[0]);
  const t = L.tmp('f', `((${x0} - ${a0}) / (${b0} - ${a0}))`);
  return L.real(`(${x0} < ${a0} ? 0.0 : (${x0} >= ${b0} ? 1.0 : ${t} * ${t} * (3.0 - 2.0 * ${t})))`);
});
def('smootherstep', ['real', 'real', 'real'], (L, a, b, x) => {
  const a0 = L.atom(a.c[0]); const b0 = L.atom(b.c[0]); const x0 = L.atom(x.c[0]);
  const t = L.tmp('f', `((${x0} - ${a0}) / (${b0} - ${a0}))`);
  return L.real(`(${x0} < ${a0} ? 0.0 : (${x0} >= ${b0} ? 1.0 : ${t} * ${t} * ${t} * (${t} * (${t} * 6.0 - 15.0) + 10.0)))`);
});
def('pulse', ['real', 'real', 'real'], (L, a, b, x) => { const x0 = L.atom(x.c[0]); return L.real(`((${x0} < ${a.c[0]} || ${x0} > ${b.c[0]}) ? 0.0 : 1.0)`); });
const fract = (L: Lowerer, e: string) => { const x = L.atom(e); return `(${x} - ${L.fn('floor', x)})`; };
def('fract', ['real'], (L, a) => L.real(fract(L, a.c[0])));
def('fract', ['vec2'], (L, a) => vec('vec2', a.c.map((e) => fract(L, e))));
def('recip', ['real'], (L, a) => L.real(`(1.0 / ${a.c[0]})`));
def('neg', ['real'], (L, a) => L.real(`(${a.c[0]} * (-1.0))`));
def('hash_shadertoy', ['real', 'real', 'real'], (L, x, y, s) => L.real(fract(L, `(${L.fn('sin', `(${x.c[0]} * 12.9898 + ${y.c[0]} * 78.233 + ${s.c[0]})`)} * 43758.5453)`)));
def('sgn', ['real'], (L, a) => { const x = L.atom(a.c[0]); return { ty: 'int', c: [`(${x} < 0.0 ? -1 : (${x} > 0.0 ? 1 : 0))`] }; });

// Constructors and accessors.
def('vec2', ['real', 'real'], (_L, a, b) => vec('vec2', [a.c[0], b.c[0]]));
def('vec2', ['real'], (L, a) => { const x = L.atom(a.c[0]); return vec('vec2', [x, x]); });
def('vec3', ['real', 'real', 'real'], (_L, a, b, c) => vec('vec3', [a.c[0], b.c[0], c.c[0]]));
def('vec3', ['real'], (L, a) => { const x = L.atom(a.c[0]); return vec('vec3', [x, x, x]); });
def('vec4', ['real', 'real', 'real', 'real'], (_L, a, b, c, d) => vec('vec4', [a.c[0], b.c[0], c.c[0], d.c[0]]));
def('vec4', ['real'], (L, a) => { const x = L.atom(a.c[0]); return vec('vec4', [x, x, x, x]); });
def('complex', ['real', 'real'], (_L, a, b) => vec('complex', [a.c[0], b.c[0]]));
def('mat2x2', ['real', 'real', 'real', 'real'], (_L, a, b, c, d) => vec('mat2', [a.c[0], b.c[0], c.c[0], d.c[0]]));
const STRUCTS = ['vec2', 'vec3', 'vec4', 'complex', 'mat2'] as const;
for (const ty of STRUCTS) for (let i = 0; i < SIZE[ty]; i++) def(`e${i}`, [ty], (L, a) => L.real(a.c[i]));
['x', 'y'].forEach((nm, i) => def(nm, ['vec2'], (L, a) => L.real(a.c[i])));
['x', 'y', 'z', 'w'].forEach((nm, i) => def(nm, ['vec4'], (L, a) => L.real(a.c[i])));
['re', 'im'].forEach((nm, i) => def(nm, ['complex'], (L, a) => L.real(a.c[i])));
def('toVec2', ['complex'], (_L, a) => vec('vec2', a.c));

// Vectors.
const VECS = ['vec2', 'vec3', 'vec4'] as const;
const sumsq = (c: string[]) => `(${c.map((e) => `${e} * ${e}`).join(' + ')})`;
for (const ty of VECS) {
  def('op_add', [ty, ty], (_L, a, b) => vec(ty, a.c.map((e, i) => `(${e} + ${b.c[i]})`)));
  def('op_sub', [ty, ty], (_L, a, b) => vec(ty, a.c.map((e, i) => `(${e} - ${b.c[i]})`)));
  def('op_mul', [ty, 'real'], (L, a, s) => { const k = L.atom(s.c[0]); return vec(ty, a.c.map((e) => `(${e} * ${k})`)); });
  def('op_mul', ['real', ty], (L, s, a) => { const k = L.atom(s.c[0]); return vec(ty, a.c.map((e) => `(${e} * ${k})`)); });
  // Division multiplies by one reciprocal, as the stdlib does.
  def('op_div', [ty, 'real'], (L, a, s) => { const k = L.tmp('f', `(1.0 / ${s.c[0]})`); return vec(ty, a.c.map((e) => `(${e} * ${k})`)); });
  def('dot', [ty, ty], (_L, a, b) => ({ ty: 'real', c: [`(${a.c.map((e, i) => `${e} * ${b.c[i]}`).join(' + ')})`] }));
  def('length', [ty], (L, a) => L.real(L.fn('sqrt', sumsq(L.atoms(a).c))));
  def('length2', [ty], (L, a) => L.real(sumsq(L.atoms(a).c)));
  def('normalise', [ty], (L, a) => { const x = L.atoms(a); const k = L.tmp('f', `(1.0 / ${L.fn('sqrt', sumsq(x.c))})`); return vec(ty, x.c.map((e) => `(${e} * ${k})`)); });
  def('neg', [ty], (_L, a) => vec(ty, a.c.map((e) => `(${e} * (-1.0))`)));
}
def('dist', ['vec2', 'vec2'], (L, a, b) => L.real(L.fn('sqrt', sumsq(a.c.map((e, i) => L.tmp('f', `(${e} - ${b.c[i]})`))))));
def('dist', ['vec3', 'vec3'], (L, a, b) => L.real(L.fn('sqrt', sumsq(a.c.map((e, i) => L.tmp('f', `(${e} - ${b.c[i]})`))))));
def('floor', ['vec2'], (L, a) => vec('vec2', a.c.map((e) => L.fn('floor', e))));
def('floor', ['vec3'], (L, a) => vec('vec3', a.c.map((e) => L.fn('floor', e))));
def('cross', ['vec3', 'vec3'], (L, p, q) => {
  const a = L.atoms(p).c; const b = L.atoms(q).c;
  return vec('vec3', [`(${a[1]} * ${b[2]} - ${a[2]} * ${b[1]})`, `(${a[2]} * ${b[0]} - ${a[0]} * ${b[2]})`, `(${a[0]} * ${b[1]} - ${a[1]} * ${b[0]})`]);
});

// 2 x 2 matrices: row-major, e0 e1 / e2 e3.
def('op_add', ['mat2', 'mat2'], (_L, a, b) => vec('mat2', a.c.map((e, i) => `(${e} + ${b.c[i]})`)));
def('op_sub', ['mat2', 'mat2'], (_L, a, b) => vec('mat2', a.c.map((e, i) => `(${e} - ${b.c[i]})`)));
const matVec: (L: Lowerer, m: Val, v: Val) => Val = (L, m, v) => { const p = L.atoms(v).c; return vec('vec2', [`(${m.c[0]} * ${p[0]} + ${m.c[1]} * ${p[1]})`, `(${m.c[2]} * ${p[0]} + ${m.c[3]} * ${p[1]})`]); };
def('op_mul', ['mat2', 'vec2'], matVec);
def('mul', ['mat2', 'vec2'], matVec);
def('transpose', ['mat2'], (_L, m) => vec('mat2', [m.c[0], m.c[2], m.c[1], m.c[3]]));

// Complex numbers.
def('op_add', ['complex', 'complex'], (_L, a, b) => vec('complex', [`(${a.c[0]} + ${b.c[0]})`, `(${a.c[1]} + ${b.c[1]})`]));
def('op_sub', ['complex', 'complex'], (_L, a, b) => vec('complex', [`(${a.c[0]} - ${b.c[0]})`, `(${a.c[1]} - ${b.c[1]})`]));
def('op_add', ['complex', 'real'], (_L, a, x) => vec('complex', [`(${a.c[0]} + ${x.c[0]})`, a.c[1]]));
def('op_sub', ['complex', 'real'], (_L, a, x) => vec('complex', [`(${a.c[0]} - ${x.c[0]})`, a.c[1]]));
def('op_mul', ['complex', 'real'], (L, a, s) => { const k = L.atom(s.c[0]); return vec('complex', a.c.map((e) => `(${e} * ${k})`)); });
def('op_mul', ['real', 'complex'], (L, s, a) => { const k = L.atom(s.c[0]); return vec('complex', a.c.map((e) => `(${e} * ${k})`)); });
def('op_mul', ['complex', 'complex'], (L, p, q) => {
  const a = L.atoms(p).c; const b = L.atoms(q).c;
  return vec('complex', [`(${a[0]} * ${b[0]} - ${a[1]} * ${b[1]})`, `(${a[0]} * ${b[1]} + ${a[1]} * ${b[0]})`]);
});
def('op_div', ['complex', 'real'], (L, a, s) => { const k = L.tmp('f', `(1.0 / ${s.c[0]})`); return vec('complex', a.c.map((e) => `(${e} * ${k})`)); });
def('op_div', ['real', 'complex'], (L, x, q) => {
  const a = L.atoms(q).c;
  const s = L.tmp('f', `(${x.c[0]} / (${a[0]} * ${a[0]} + ${a[1]} * ${a[1]}))`);
  return vec('complex', [`(${a[0]} * ${s})`, `(-${a[1]} * ${s})`]);
});
def('op_div', ['complex', 'complex'], (L, p, q) => {
  const a = L.atoms(p).c; const b = L.atoms(q).c;
  const s = L.tmp('f', `(1.0 / (${b[0]} * ${b[0]} + ${b[1]} * ${b[1]}))`);
  return vec('complex', [`((${a[0]} * ${b[0]} + ${a[1]} * ${b[1]}) * ${s})`, `((${a[1]} * ${b[0]} - ${a[0]} * ${b[1]}) * ${s})`]);
});
def('length', ['complex'], (L, a) => L.real(L.fn('sqrt', sumsq(L.atoms(a).c))));
def('log', ['complex'], (L, z) => { const a = L.atoms(z).c; return vec('complex', [`(0.5 * ${L.fn('log', sumsq(a))})`, L.fn('atan2', a[1], a[0])]); });
def('sqrt', ['complex'], (L, z) => {
  const a = L.atoms(z).c;
  const s = L.tmp('f', L.fn('sqrt', sumsq(a)));
  // The stdlib's sign of the imaginary part is 0 at exactly 0: sqrt(-4 + 0i) has no imaginary part there.
  const sg = `(${a[1]} < 0.0 ? -1.0 : (${a[1]} > 0.0 ? 1.0 : 0.0))`;
  return vec('complex', [`(${L.fn('sqrt', `(${s} + ${a[0]})`)} * ${L.d.num(Math.SQRT1_2)})`, `(${sg} * ${L.fn('sqrt', `(${s} - ${a[0]})`)} * ${L.d.num(Math.SQRT1_2)})`]);
});
def('sqr', ['complex'], (L, z) => { const a = L.atoms(z).c; return vec('complex', [`(${a[0]} * ${a[0]} - ${a[1]} * ${a[1]})`, `(2.0 * ${a[0]} * ${a[1]})`]); });
def('pow', ['complex', 'real'], (L, z, p) => {
  const a = L.atoms(z).c;
  const n = L.atom(p.c[0]);
  const t = L.tmp('f', `(${n} * ${L.fn('atan2', a[1], a[0])})`);
  // As written in the stdlib: the modulus factor is exp(n log |z|^2).
  const m = L.tmp('f', L.fn('exp', `(${n} * ${L.fn('log', sumsq(a))})`));
  return vec('complex', [`(${L.fn('cos', t)} * ${m})`, `(${L.fn('sin', t)} * ${m})`]);
});
def('exp', ['complex'], (L, z) => { const a = L.atoms(z).c; const m = L.tmp('f', L.fn('exp', a[0])); return vec('complex', [`(${L.fn('cos', a[1])} * ${m})`, `(${L.fn('sin', a[1])} * ${m})`]); });
def('mult_i', ['complex'], (_L, z) => vec('complex', [`(-${z.c[1]})`, z.c[0]]));

export function knownFunction(name: string): boolean { return FUNCS.has(name); }
