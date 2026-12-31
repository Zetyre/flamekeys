/**
 * Hostile and damaged input (seeded, so a failure repeats): whatever a file holds, a reader either returns something
 * usable or throws an Error with a message. It never hangs, never runs text from the file and never hands on a
 * project the editor cannot hold.
 */
import { describe, expect, it } from 'vitest';
import { parseMidi } from '../src/core/audio';
import { openFlame, parseChaos } from '../src/core/chaos';
import { runChecks } from '../src/core/checks';
import { makeCtx } from '../src/core/eval';
import { parseProject, serializeProject } from '../src/core/project';
import { mulberry32 } from '../src/core/rng';
import { synthChaos } from '../src/core/synth';
import { Library, TransformDef, compileTransform, readTransformXml } from '../src/core/winter/library';
import { decodeEntities, parseXml } from '../src/core/xml';
import { basicFlame, basicProject, track, withTracks } from './helpers/flames';

const def = (over: Partial<TransformDef> = {}): TransformDef => ({ name: 'v', origin: 'user', file: 'v.xml', inputs: [{ name: 'v', def: 1 }], internals: ['v'], nUnit: 0, nGauss: 0, init: 'v_init_result(v)', eval: 'vec2(p_in.x * v, p_in.y)', ...over });

/** Runs `f`; a thrown Error is a correct answer, anything else thrown is not. Returns the time it took. */
function survives(f: () => unknown, what: string): number {
  const t0 = performance.now();
  try { f(); } catch (e) {
    expect(e, what).toBeInstanceOf(Error);
    expect((e as Error).message.length, what).toBeGreaterThan(0);
  }
  return performance.now() - t0;
}

function mutate(src: string, r: () => number): string {
  let s = src;
  const bits = ['<', '>', '"', '&', '&#x110000;', '&#99999999999;', '&constructor;', '</', '/>', '<!--', '<![CDATA[', ']]>', '\0', 'NaN', '1e999', '-', ' ', '<!DOCTYPE x [', '__proto__'];
  for (let k = 0, n = 1 + Math.floor(r() * 4); k < n; k++) {
    const at = Math.floor(r() * s.length);
    const kind = r();
    if (kind < 0.35) s = s.slice(0, at) + s.slice(at + Math.floor(r() * 60));
    else if (kind < 0.7) s = s.slice(0, at) + bits[Math.floor(r() * bits.length)] + s.slice(at);
    else if (kind < 0.85) { const from = Math.floor(r() * s.length); s = s.slice(0, at) + s.slice(from, from + 200) + s.slice(at); } else s = s.slice(0, at);
  }
  return s;
}

describe('transform code from a file is translated, never run', () => {
  const g = globalThis as unknown as { __pwned?: number };
  const payloads = [
    '1; globalThis.__pwned = 1', '(globalThis.__pwned = 1)', 'constructor(1)', 'toString(1)', '__proto__(1)', 'hasOwnProperty(1)', 'eval(1)', 'Function(1)()', 'v.constructor',
    '`${globalThis.__pwned = 1}`', "'x'", '"x"', '1 /* */ ', '1 // x', 'v[0]', '{v}', 'v\u2028globalThis', '\\u0061lert(1)', 'let globalThis = 1 in globalThis', 'let __proto__ = v in __proto__', 'let arguments = v in arguments',
  ];
  it('injection attempts in the code, the names and the parameters', () => {
    for (const p of payloads) {
      for (const d of [def({ eval: `vec2(${p}, 0.0)` }), def({ init: `v_init_result(${p})` }), def({ name: p, init: `${p}_init_result(v)` }), def({ inputs: [{ name: p, def: 1 }], init: `v_init_result(${p})` }), def({ internals: [p], eval: `vec2(${p}, 0.0)` })]) {
        survives(() => { const c = compileTransform(d); c.init([1], [0]); c.eval([1], 0, 1, 1, [], [0, 0]); expect(c.glsl).not.toMatch(/__pwned|globalThis/); }, p);
      }
    }
    expect(g.__pwned).toBeUndefined();
  });
  it('random programs only ever produce names the translator made', () => {
    const r = mulberry32(7);
    const words = ['v', 'p_in', 'let', 'in', 'if', 'then', 'else', '(', ')', ',', '.', '+', '-', '*', '/', '=', '==', '<', '1', '2.5', 'sin', 'vec2', 'x', 'window', 'constructor', 'complex', '!', '&&', '#', '\n'];
    let compiled = 0;
    for (let k = 0; k < 20000; k++) {
      const body = Array.from({ length: 1 + Math.floor(r() * 12) }, () => words[Math.floor(r() * words.length)]).join(' ');
      survives(() => { const c = compileTransform(def({ eval: `vec2(${body}, v)` })); compiled++; const ids = String(c.eval).replace(/"use strict"/, '').match(/[A-Za-z_$][\w$]*/g) ?? []; for (const id of ids) expect(id).toMatch(/^(anonymous|function|const|let|if|else|Math|[a-z][a-z0-9]*|[PR]|NaN|Infinity)$/); for (const id of ids) expect(id).not.toMatch(/^(window|constructor|globalThis|self|eval)$/); }, body);
    }
    expect(compiled).toBeGreaterThan(50);
  }, 60_000);
  it('deep nesting and absurd counts are refused, quickly', () => {
    const lib = new Library([def({ name: 'deep', init: 'deep_init_result(v)', eval: `vec2(${'('.repeat(50000)}v${')'.repeat(50000)}, 0.0)` }), def({ name: 'many', init: 'many_init_result(v)', nUnit: 4e9, eval: 'vec2(v, 0.0)' }), def({ name: 'lots', init: 'lots_init_result(v)', nGauss: 50_000_000, eval: 'vec2(v, 0.0)' })]);
    const t0 = performance.now();
    for (const n of ['deep', 'many', 'lots']) { expect(lib.get(n), n).toBeNull(); expect(lib.error(n), n).toBeTruthy(); }
    expect(performance.now() - t0).toBeLessThan(3000);
  });
  it('a library file with hostile markup', () => {
    const r = mulberry32(3);
    const xml = `<transforms><transform_def name="v"><node name="input_params"><real name="v" minval="0">1</real></node><node name="internal_params"><real name="v"/></node><string name="winter_init_function"><![CDATA[v_init_result(v)]]></string><string name="winter_eval_function"><![CDATA[vec2(p_in.x * v, p_in.y)]]></string></transform_def></transforms>`;
    expect(readTransformXml(xml, 'user', 'a.xml').defs).toHaveLength(1);
    for (let k = 0; k < 3000; k++) { const s = mutate(xml, r); survives(() => new Library(readTransformXml(s, 'user', 'a.xml').defs).stats(), s); }
  });
});

describe('damaged .chaos files', () => {
  it('entities: out of range numbers and inherited names stay text', () => {
    expect(decodeEntities('&#x110000;')).toBe('&#x110000;');
    expect(decodeEntities('&constructor;&toString;')).toBe('&constructor;&toString;');
    expect(decodeEntities('&amp;&#65;')).toBe('&A');
  });
  it('no entity expansion, and 200,000 nested tags do not overflow', () => {
    survives(() => parseXml('<!DOCTYPE a [<!ENTITY x "xxxxxxxxxx"><!ENTITY y "&x;&x;&x;">]><a>&y;</a>'), 'entities');
    survives(() => parseChaos('<a>'.repeat(200_000) + '</a>'.repeat(200_000)), 'nesting');
  });
  it('4,000 mutations of a flame: opened or refused, each within a second', () => {
    const r = mulberry32(11);
    const src = synthChaos(basicFlame());
    let worst = 0;
    for (let k = 0; k < 4000; k++) { const s = mutate(src, r); worst = Math.max(worst, survives(() => openFlame(s), `mutation ${k}`)); }
    expect(worst).toBeLessThan(1000);
  }, 60_000);
});

describe('damaged MIDI files', () => {
  const ok = Uint8Array.from([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 19, 0, 0xff, 0x51, 3, 7, 0xa1, 0x20, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0]);
  it('reads the clean file, and never gives a time that is not a number', () => {
    expect(parseMidi(ok).tracks[0].notes).toHaveLength(1);
    const r = mulberry32(5);
    for (let k = 0; k < 20000; k++) {
      const b = ok.slice(0, r() < 0.2 ? Math.floor(r() * ok.length) : ok.length);
      for (let j = 0; j < 3; j++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
      survives(() => { for (const t of parseMidi(b).tracks) for (const n of t.notes) expect(Number.isFinite(n.t) && Number.isFinite(n.dur), Array.from(b).join()).toBe(true); }, Array.from(b).join());
    }
  });
});

describe('damaged .flamekeys projects', () => {
  const good = withTracks(basicProject(), track('camera.rotate', [[0, 0], [2, 90]]));
  const text = (over: Record<string, unknown>) => JSON.stringify({ ...JSON.parse(serializeProject(good)), ...over });
  it('a good project is read back exactly', () => expect(parseProject(serializeProject(good))).toEqual(good));
  const s = good.settings;
  const bad: [string, Record<string, unknown>][] = [
    ['tracks is text', { tracks: 'x' }], ['tracks holds null', { tracks: [null] }], ['a track without keys', { tracks: [{ id: 'a', channel: 'camera.rotate' }] }], ['a key that is not a number', { tracks: [{ ...track('camera.rotate', []), keys: [{ id: 'k', t: 'x', v: 1, interp: 'smooth' }] }] }],
    ['a track without a channel', { tracks: [{ id: 'a', keys: [], modifiers: [], pre: 'hold', post: 'hold' }] }], ['modifiers is an object', { tracks: [{ ...track('camera.rotate', [[0, 1]]), modifiers: {} }] }],
    ['no length', { settings: { ...s, length: 0 } }], ['an endless length', { settings: { ...s, length: 1e12 } }], ['a negative frame rate', { settings: { ...s, fps: -1 } }], ['a frame rate in the millions', { settings: { ...s, fps: 1e7 } }], ['a frame rate that is text', { settings: { ...s, fps: '30' } }],
    ['markers is null', { markers: null }], ['markers holds text', { markers: ['x'] }], ['states is a number', { states: 4 }], ['a state without a source', { states: [{ id: 'a', name: 'b' }] }], ['state keys is text', { stateKeys: 'no' }], ['overrides holds text', { overrides: { 'camera.rotate': 'x' } }], ['the name is an object', { name: { a: 1 } }],
    ['a tempo of 0', { tempo: { ...good.tempo, bpm: 0 } }], ['an IFS that is not there', { ifsIndex: 99 }], ['a loop that is text', { loop: { on: true, start: 'a', end: null } }], ['audio is text', { audio: 'x' }],
  ];
  for (const [name, over] of bad) it(`refused: ${name}`, () => expect(() => parseProject(text(over))).toThrow(/project|IFS/i));
  it('JSON that is not a project', () => { for (const t of ['null', '[]', '1', '"x"', '{}', '{"format":"flamekeys"}', '']) expect(() => parseProject(t), t).toThrow(); });
  it('a prototype key changes nothing', () => { survives(() => parseProject(text({}).replace('{', '{"__proto__":{"polluted":1},')), 'proto'); expect(({} as { polluted?: number }).polluted).toBeUndefined(); });
  it('whatever is accepted can be checked', () => expect(() => runChecks(makeCtx(parseProject(serializeProject(good))))).not.toThrow());
});
