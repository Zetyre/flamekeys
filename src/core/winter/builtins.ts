/**
 * The built-in transform set: classic variations written for Flamekeys from the published flam3 formulas
 * (Draves and Reckase, "The Fractal Flame Algorithm", appendix), in the same Winter subset the translator reads.
 * They preview a flame before Chaotica is connected; the user's own library replaces them once it is.
 * As in flam3, theta = atan2(x, y) and phi = atan2(y, x).
 */
import type { ParamMeta, TransformDef } from './library';

function B(name: string, extra: Record<string, number>, internals: string[], rnd: [number, number], init: string, evalSrc: string): TransformDef {
  const inputs: ParamMeta[] = [{ name, def: 1 }, ...Object.entries(extra).map(([k, v]) => ({ name: k, def: v }))];
  return { name, origin: 'builtin', file: 'built in', inputs, internals, nUnit: rnd[0], nGauss: rnd[1], init: `${name}_init_result(${init})`, eval: evalSrc };
}
/** A transform with only a weight. */
const W = (name: string, evalSrc: string, unit = 0) => B(name, {}, ['weight'], [unit, 0], name, evalSrc);

const POLAR = 'r = length(p_in) theta = atan2(p_in.x, p_in.y)';

export const BUILTIN_TRANSFORMS: TransformDef[] = [
  W('linear', 'p_in * weight'),
  W('sinusoidal', 'vec2(sin(p_in.x), sin(p_in.y)) * weight'),
  W('spherical', 'p_in * (weight / (dot(p_in, p_in) + 0.000000000001))'),
  W('swirl', 'let r2 = dot(p_in, p_in) s = sin(r2) c = cos(r2) in vec2(s * p_in.x - c * p_in.y, c * p_in.x + s * p_in.y) * weight'),
  W('horseshoe', 'let r = weight / (length(p_in) + 0.000000000001) in vec2((p_in.x - p_in.y) * (p_in.x + p_in.y), 2.0 * p_in.x * p_in.y) * r'),
  W('polar', `let ${POLAR} in vec2(theta * invpi(), r - 1.0) * weight`),
  W('handkerchief', `let ${POLAR} in vec2(sin(theta + r), cos(theta - r)) * (weight * r)`),
  W('heart', `let ${POLAR} a = theta * r in vec2(sin(a), -cos(a)) * (weight * r)`),
  W('disc', `let ${POLAR} a = theta * invpi() in vec2(sin(pi() * r), cos(pi() * r)) * (weight * a)`),
  W('spiral', `let ${POLAR} r1 = r + 0.000000000001 in vec2(cos(theta) + sin(r1), sin(theta) - cos(r1)) * (weight / r1)`),
  W('hyperbolic', `let ${POLAR} r1 = r + 0.000000000001 in vec2(sin(theta) / r1, cos(theta) * r1) * weight`),
  W('diamond', `let ${POLAR} in vec2(sin(theta) * cos(r), cos(theta) * sin(r)) * weight`),
  W('ex', `let ${POLAR} n0 = sin(theta + r) n1 = cos(theta - r) m0 = n0 * n0 * n0 * r m1 = n1 * n1 * n1 * r in vec2(m0 + m1, m0 - m1) * weight`),
  W('julia', `let ${POLAR} a = theta * 0.5 + (if unit_rnd_0 < 0.5 then 0.0 else pi()) in vec2(cos(a), sin(a)) * (weight * sqrt(r))`, 1),
  W('bent', 'vec2(if p_in.x < 0.0 then p_in.x * 2.0 else p_in.x, if p_in.y < 0.0 then p_in.y * 0.5 else p_in.y) * weight'),
  W('fisheye', 'let r = 2.0 * weight / (length(p_in) + 1.0) in vec2(p_in.y, p_in.x) * r'),
  W('eyefish', 'p_in * (2.0 * weight / (length(p_in) + 1.0))'),
  W('bubble', 'p_in * (weight / (0.25 * dot(p_in, p_in) + 1.0))'),
  W('cylinder', 'vec2(sin(p_in.x), p_in.y) * weight'),
  W('blur', 'let a = unit_rnd_0 * twopi() in vec2(cos(a), sin(a)) * (weight * unit_rnd_1)', 2),
  W('gaussian_blur', 'let a = unit_rnd_0 * twopi() r = weight * (unit_rnd_1 + unit_rnd_2 + unit_rnd_3 + unit_rnd_4 - 2.0) in vec2(cos(a), sin(a)) * r', 5),
  W('square', 'vec2(unit_rnd_0 - 0.5, unit_rnd_1 - 0.5) * weight', 2),
  W('exponential', 'let d = weight * exp(p_in.x - 1.0) a = pi() * p_in.y in vec2(cos(a), sin(a)) * d'),
  W('power', `let ${POLAR} s = sin(theta) c = cos(theta) in vec2(c, s) * (weight * pow(r, s))`),
  W('cosine', 'let a = p_in.x * pi() in vec2(cos(a) * cosh(p_in.y), -sin(a) * sinh(p_in.y)) * weight'),
  W('tangent', 'vec2(sin(p_in.x) / cos(p_in.y), tan(p_in.y)) * weight'),
  W('cross', 'let s = p_in.x * p_in.x - p_in.y * p_in.y in p_in * (weight * sqrt(1.0 / (s * s + 0.000000000001)))'),
  W('foci', 'let ex = exp(p_in.x) * 0.5 enx = 0.25 / ex t = weight / (ex + enx - cos(p_in.y)) in vec2(ex - enx, sin(p_in.y)) * t'),
  W('loonie', 'let r2 = dot(p_in, p_in) w2 = weight * weight in if r2 < w2 && r2 != 0.0 then p_in * (weight * sqrt(w2 / r2 - 1.0)) else p_in * weight'),
  // Pure flips: the weight does not scale them.
  W('mirror_x', 'if unit_rnd_0 < 0.5 then vec2(-p_in.x, p_in.y) else p_in', 1),
  W('mirror_y', 'if unit_rnd_0 < 0.5 then vec2(p_in.x, -p_in.y) else p_in', 1),
  B('julian', { julian_power: 1, julian_dist: 1 }, ['weight', 'power', 'cn'], [1, 0], 'julian, julian_power, julian_dist / julian_power * 0.5',
    'let root = truncateToInt(abs(power) * unit_rnd_0) a = (atan2(p_in.y, p_in.x) + twopi() * toReal(root)) / power r = weight * pow(dot(p_in, p_in), cn) in vec2(cos(a), sin(a)) * r'),
  B('juliascope', { juliascope_power: 1, juliascope_dist: 1 }, ['weight', 'power', 'cn'], [1, 0], 'juliascope, juliascope_power, juliascope_dist / juliascope_power * 0.5',
    `let root = truncateToInt(abs(power) * unit_rnd_0)
         phi = atan2(p_in.y, p_in.x)
         odd = (root - (root / 2) * 2) == 1
         a = (twopi() * toReal(root) + (if odd then -phi else phi)) / power
         r = weight * pow(dot(p_in, p_in), cn)
     in vec2(cos(a), sin(a)) * r`),
  B('curl', { curl_c1: 0, curl_c2: 0 }, ['weight', 'c1', 'c2'], [0, 0], 'curl, curl_c1, curl_c2',
    'let re = 1.0 + c1 * p_in.x + c2 * (p_in.x * p_in.x - p_in.y * p_in.y) im = c1 * p_in.y + 2.0 * c2 * p_in.x * p_in.y r = weight / (re * re + im * im + 0.000000000001) in vec2(p_in.x * re + p_in.y * im, p_in.y * re - p_in.x * im) * r'),
  B('pdj', { pdj_a: 1, pdj_b: 1, pdj_c: 1, pdj_d: 1 }, ['weight', 'a', 'b', 'c', 'd'], [0, 0], 'pdj, pdj_a, pdj_b, pdj_c, pdj_d',
    'vec2(sin(a * p_in.y) - cos(b * p_in.x), sin(c * p_in.x) - cos(d * p_in.y)) * weight'),
  B('rectangles', { rectangles_x: 1, rectangles_y: 1 }, ['weight', 'rx', 'ry'], [0, 0], 'rectangles, rectangles_x, rectangles_y',
    'vec2(if rx == 0.0 then p_in.x else (2.0 * floor(p_in.x / rx) + 1.0) * rx - p_in.x, if ry == 0.0 then p_in.y else (2.0 * floor(p_in.y / ry) + 1.0) * ry - p_in.y) * weight'),
  B('waves2', { waves2_freqx: 2, waves2_scalex: 1, waves2_freqy: 2, waves2_scaley: 1 }, ['weight', 'fx', 'sx', 'fy', 'sy'], [0, 0], 'waves2, waves2_freqx, waves2_scalex, waves2_freqy, waves2_scaley',
    'vec2(p_in.x + sx * sin(p_in.y * fx), p_in.y + sy * sin(p_in.x * fy)) * weight'),
];
