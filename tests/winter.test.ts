/**
 * The Winter-subset translator (spec 8.2, acceptance 6): the built-in set against closed-form values, the
 * constructs the libraries use, and, where local.config.json is present, the user's own Chaotica library.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../src/core/rng';
import { BUILTIN_TRANSFORMS } from '../src/core/winter/builtins';
import { Library, TransformDef, compileTransform, readTransformXml } from '../src/core/winter/library';
import { parseWinter } from '../src/core/winter/parse';
import { localConfig } from './helpers/local';

const lib = new Library(BUILTIN_TRANSFORMS);

/** Run a built-in with its input parameters (the weight first) on one point. */
function run(name: string, inputs: number[], x: number, y: number, R: number[] = []): [number, number] {
  const fn = lib.get(name)!;
  const P: number[] = [];
  fn.init(inputs, P);
  const out = [0, 0];
  fn.eval(P, 0, x, y, R, out);
  return [out[0], out[1]];
}

const EPS = 1e-12;
const PI = Math.PI;
type Form = (w: number, x: number, y: number) => [number, number];
const polar = (x: number, y: number) => ({ r: Math.hypot(x, y), th: Math.atan2(x, y), phi: Math.atan2(y, x) });

/** Closed forms from the flam3 paper, written independently of the Winter sources. */
const FORMS: Record<string, Form> = {
  linear: (w, x, y) => [w * x, w * y],
  sinusoidal: (w, x, y) => [w * Math.sin(x), w * Math.sin(y)],
  spherical: (w, x, y) => { const k = w / (x * x + y * y + EPS); return [k * x, k * y]; },
  swirl: (w, x, y) => { const r2 = x * x + y * y; return [w * (x * Math.sin(r2) - y * Math.cos(r2)), w * (x * Math.cos(r2) + y * Math.sin(r2))]; },
  horseshoe: (w, x, y) => { const k = w / (Math.hypot(x, y) + EPS); return [k * (x - y) * (x + y), k * 2 * x * y]; },
  polar: (w, x, y) => { const p = polar(x, y); return [(w * p.th) / PI, w * (p.r - 1)]; },
  handkerchief: (w, x, y) => { const p = polar(x, y); return [w * p.r * Math.sin(p.th + p.r), w * p.r * Math.cos(p.th - p.r)]; },
  heart: (w, x, y) => { const p = polar(x, y); return [w * p.r * Math.sin(p.th * p.r), -w * p.r * Math.cos(p.th * p.r)]; },
  disc: (w, x, y) => { const p = polar(x, y); const k = (w * p.th) / PI; return [k * Math.sin(PI * p.r), k * Math.cos(PI * p.r)]; },
  spiral: (w, x, y) => { const p = polar(x, y); const r = p.r + EPS; return [(w / r) * (Math.cos(p.th) + Math.sin(r)), (w / r) * (Math.sin(p.th) - Math.cos(r))]; },
  hyperbolic: (w, x, y) => { const p = polar(x, y); const r = p.r + EPS; return [(w * Math.sin(p.th)) / r, w * Math.cos(p.th) * r]; },
  diamond: (w, x, y) => { const p = polar(x, y); return [w * Math.sin(p.th) * Math.cos(p.r), w * Math.cos(p.th) * Math.sin(p.r)]; },
  ex: (w, x, y) => { const p = polar(x, y); const m0 = Math.sin(p.th + p.r) ** 3 * p.r; const m1 = Math.cos(p.th - p.r) ** 3 * p.r; return [w * (m0 + m1), w * (m0 - m1)]; },
  bent: (w, x, y) => [w * (x < 0 ? 2 * x : x), w * (y < 0 ? y / 2 : y)],
  fisheye: (w, x, y) => { const k = (2 * w) / (Math.hypot(x, y) + 1); return [k * y, k * x]; },
  eyefish: (w, x, y) => { const k = (2 * w) / (Math.hypot(x, y) + 1); return [k * x, k * y]; },
  bubble: (w, x, y) => { const k = w / (0.25 * (x * x + y * y) + 1); return [k * x, k * y]; },
  cylinder: (w, x, y) => [w * Math.sin(x), w * y],
  exponential: (w, x, y) => { const d = w * Math.exp(x - 1); return [d * Math.cos(PI * y), d * Math.sin(PI * y)]; },
  power: (w, x, y) => { const p = polar(x, y); const k = w * p.r ** Math.sin(p.th); return [k * Math.cos(p.th), k * Math.sin(p.th)]; },
  cosine: (w, x, y) => [w * Math.cos(PI * x) * Math.cosh(y), -w * Math.sin(PI * x) * Math.sinh(y)],
  tangent: (w, x, y) => [(w * Math.sin(x)) / Math.cos(y), w * Math.tan(y)],
  cross: (w, x, y) => { const s = x * x - y * y; const k = w * Math.sqrt(1 / (s * s + EPS)); return [k * x, k * y]; },
  foci: (w, x, y) => { const ex = Math.exp(x) / 2; const en = 0.25 / ex; const t = w / (ex + en - Math.cos(y)); return [t * (ex - en), t * Math.sin(y)]; },
};

const POINTS: [number, number][] = [[0.3, -0.7], [-1.2, 0.4], [0.05, 0.02], [2.1, 1.7], [-0.6, -0.9]];
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b)));

describe('built-in transforms', () => {
  it('every one translates', () => {
    const s = lib.stats();
    expect(s.failed).toEqual([]);
    expect(s.ok).toBe(BUILTIN_TRANSFORMS.length);
  });

  for (const [name, form] of Object.entries(FORMS)) {
    it(`${name} equals its closed form`, () => {
      for (const w of [1, 0.35]) for (const [x, y] of POINTS) {
        const got = run(name, [w], x, y);
        const want = form(w, x, y);
        close(got[0], want[0]);
        close(got[1], want[1]);
      }
    });
  }

  it('julia picks one of the two square roots', () => {
    for (const [x, y] of POINTS) for (const u of [0.2, 0.8]) {
      const p = polar(x, y);
      const a = p.th / 2 + (u < 0.5 ? 0 : PI);
      const got = run('julia', [0.8], x, y, [u]);
      close(got[0], 0.8 * Math.sqrt(p.r) * Math.cos(a));
      close(got[1], 0.8 * Math.sqrt(p.r) * Math.sin(a));
    }
  });

  it('julian: power, dist and the random branch', () => {
    for (const [x, y] of POINTS) for (const u of [0.1, 0.5, 0.95]) {
      const power = 3;
      const dist = -1;
      const root = Math.trunc(power * u);
      const a = (Math.atan2(y, x) + 2 * PI * root) / power;
      const r = 0.9 * (x * x + y * y) ** ((dist / power) * 0.5);
      const got = run('julian', [0.9, power, dist], x, y, [u]);
      close(got[0], r * Math.cos(a));
      close(got[1], r * Math.sin(a));
    }
  });

  it('curl, pdj and waves2 read their parameters', () => {
    const [x, y] = [0.4, -0.3];
    const c1 = 0.3;
    const c2 = -0.2;
    const re = 1 + c1 * x + c2 * (x * x - y * y);
    const im = c1 * y + 2 * c2 * x * y;
    const k = 0.7 / (re * re + im * im + EPS);
    let got = run('curl', [0.7, c1, c2], x, y);
    close(got[0], k * (x * re + y * im));
    close(got[1], k * (y * re - x * im));
    got = run('pdj', [1, 1.5, 0.5, -1, 2], x, y);
    close(got[0], Math.sin(1.5 * y) - Math.cos(0.5 * x));
    close(got[1], Math.sin(-x) - Math.cos(2 * y));
    got = run('waves2', [1, 3, 0.5, 2, 0.25], x, y);
    close(got[0], x + 0.5 * Math.sin(y * 3));
    close(got[1], y + 0.25 * Math.sin(x * 2));
  });

  it('mirror_x flips half of the points and ignores its weight', () => {
    expect(run('mirror_x', [0.5], 0.3, 0.2, [0.1])).toEqual([-0.3, 0.2]);
    expect(run('mirror_x', [0.5], 0.3, 0.2, [0.9])).toEqual([0.3, 0.2]);
  });

  it('knows which transforms divide by their weight', () => {
    expect(lib.get('linear')!.dividesByWeight).toBe(false);
    expect(lib.get('spherical')!.dividesByWeight).toBe(false);
  });
});

// ---------------------------------------------------------------- the language

function custom(evalSrc: string, opts: { init?: string; inputs?: string[]; internals?: string[]; nUnit?: number } = {}) {
  const inputs = opts.inputs ?? ['t'];
  const internals = opts.internals ?? ['weight'];
  const def: TransformDef = {
    name: 't', origin: 'user', file: 't.xml', inputs: inputs.map((name) => ({ name, def: 1 })), internals,
    nUnit: opts.nUnit ?? 0, nGauss: 0, init: opts.init ?? `t_init_result(${inputs[0]})`, eval: evalSrc,
  };
  const fn = compileTransform(def);
  return (ins: number[], x: number, y: number, R: number[] = []) => {
    const P: number[] = [];
    fn.init(ins, P);
    const out = [0, 0];
    fn.eval(P, 0, x, y, R, out);
    return out;
  };
}

describe('Winter constructs', () => {
  it('reads both forms of if, let chains and method syntax', () => {
    expect(parseWinter('if a < b then a else b')).toEqual(parseWinter('if a < b a else b'));
    expect(parseWinter('if(a < b, a, b)')).toEqual(parseWinter('if a < b then a else b'));
    expect(parseWinter('p_in.x')).toEqual(parseWinter('x(p_in)'));
    const f = custom('let a = p_in.x * 2.0 b = a + p_in.y in vec2(b, if b > 1.0 then 1.0 else 0.0) * weight');
    expect(f([2], 0.5, 0.25)).toEqual([2.5, 2]);
  });

  it('integer arithmetic truncates and literals become reals where a real is wanted', () => {
    const f = custom('let n = truncateToInt(p_in.x) in vec2(toReal(n / 2), toReal(n - (n / 2) * 2)) + vec2(1, 2) * weight');
    expect(f([1], 7.9, 0)).toEqual([4, 3]);
    expect(f([1], -7.9, 0)).toEqual([-2, 1]);
  });

  it('complex numbers: product, square root and components', () => {
    const f = custom('let z = complex(p_in.x, p_in.y) w = z * z in vec2(re(w), im(w)) * weight');
    expect(f([1], 2, 3)).toEqual([-5, 12]);
    const g = custom('let z = sqrt(complex(p_in.x, p_in.y)) in vec2(re(z), im(z)) * weight');
    const out = g([1], 3, 4);
    close(out[0], 2);
    close(out[1], 1);
    // As the stdlib writes it: the sign of a zero imaginary part is 0, so the negative real axis gives 0.
    expect(g([1], -4, 0)).toEqual([0, 0]);
  });

  it('vectors: dot, length, normalise, component-wise arithmetic', () => {
    const f = custom('let v = vec2(3.0, 4.0) in normalise(v) * dot(v, p_in) + vec2(length(v), 0.0) * weight');
    const out = f([1], 1, 1);
    close(out[0], 0.6 * 7 + 5);
    close(out[1], 0.8 * 7);
  });

  it('the init function feeds the internal parameters in order', () => {
    const f = custom('vec2(a + p_in.x, b + p_in.y)', { inputs: ['t', 't_k'], internals: ['a', 'b'], init: 'let s = t * t_k in t_init_result(s, s + 1.0)' });
    expect(f([2, 3], 10, 20)).toEqual([16, 27]);
  });

  it('unit randoms come from the caller', () => {
    const f = custom('vec2(unit_rnd_0, unit_rnd_1) * weight', { nUnit: 2 });
    expect(f([2], 0, 0, [0.25, 0.5])).toEqual([0.5, 1]);
  });

  it('refuses what it cannot translate, with the reason', () => {
    expect(() => custom('some_host_function(p_in) * weight')).toThrow(/some_host_function/);
    expect(() => custom('p_in.x * weight')).toThrow(/not a point/);
  });

  it('writes GLSL for the same source', () => {
    const fn = lib.get('julian')!;
    expect(fn.glsl).toContain(`vec2 ${fn.glslName}(vec2 fk_p, int fk_o, inout uint fk_s)`);
    expect(fn.glsl).toContain('fkRand(fk_s)');
    expect(fn.glsl).toContain('fkP(fk_o + 1)');
  });

  it('reads transform files that are not tidy', () => {
    const xml = `<?xml version="1.0"?><root><!-- <transform_def name="ghost"> -->
      <transform_def name="twice"><node name="input_params"><real name="twice" notes="weight" minval="0" maxval="2">1</real><int name="twice_n" demoval="3">2</int></node>
      <node name="internal_params"><real name="w"/><real name="n"/></node><int name="num_unit_randoms">0</int>
      <string name="winter_init_function"><![CDATA[twice_init_result(twice, twice_n)]]></string>
      <string name="winter_eval_function"><![CDATA[p_in * (w * n) # doubled]]></string></transform_def></root>`;
    const r = readTransformXml(xml, 'user', 'twice.xml');
    expect(r.problems).toEqual([]);
    expect(r.defs.map((d) => d.name)).toEqual(['twice']);
    expect(r.defs[0].inputs).toEqual([{ name: 'twice', def: 1, min: 0, max: 2, notes: 'weight' }, { name: 'twice_n', def: 2, demo: 3 }]);
    const fn = new Library(r.defs).get('twice')!;
    const P: number[] = [];
    fn.init([0.5, 4], P);
    const out = [0, 0];
    fn.eval(P, 0, 1, -1, [], out);
    expect(out).toEqual([2, -2]);
  });
});

// ---------------------------------------------------------------- the user's own library (acceptance 6)

const cfg = localConfig();

describe.skipIf(!cfg)('the local Chaotica library', () => {
  const load = () => {
    const stock = readTransformXml(readFileSync(cfg!.standardTransforms, 'utf8'), 'stock', 'standard_transforms.xml').defs;
    const user: TransformDef[] = [];
    for (const f of readdirSync(cfg!.userTransforms)) if (/\.xml$/i.test(f)) user.push(...readTransformXml(readFileSync(join(cfg!.userTransforms, f), 'utf8'), 'user', f).defs);
    return { stock, user };
  };

  it('at least 90% of the stock and of the user transforms translate', () => {
    const { stock, user } = load();
    expect(stock.length).toBeGreaterThan(100);
    const a = new Library(stock).stats();
    const b = new Library(user).stats();
    console.log(`stock: ${a.ok} of ${a.total} translate; user: ${b.ok} of ${b.total}`);
    if (a.failed.length || b.failed.length) console.log([...a.failed, ...b.failed].map((f) => `  ${f.name}: ${f.reason}`).join('\n'));
    expect(a.ok / a.total).toBeGreaterThanOrEqual(0.9);
    if (b.total) expect(b.ok / b.total).toBeGreaterThanOrEqual(0.9);
  });

  it('every translated transform runs on 1,000 random points without throwing', () => {
    const { stock, user } = load();
    const all = new Library([...stock, ...user]);
    const rnd = mulberry32(42);
    const out = [0, 0];
    let ran = 0;
    for (const d of all.all()) {
      const fn = all.get(d.name);
      if (!fn) continue;
      const P: number[] = [];
      fn.init(d.inputs.map((p) => p.demo ?? p.def), P);
      const R = new Float64Array(Math.max(1, d.nUnit + d.nGauss));
      for (let k = 0; k < 1000; k++) {
        for (let i = 0; i < R.length; i++) R[i] = rnd();
        fn.eval(P, 0, rnd() * 4 - 2, rnd() * 4 - 2, R, out);
      }
      ran++;
    }
    expect(ran).toBeGreaterThan(100);
  });
});
