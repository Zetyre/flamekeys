/**
 * Checks that need a real browser, callable from the console (window.__flamekeys.debug) and used by the
 * end-to-end tests: the GPU picture against the CPU walker, and the GLSL of a transform library.
 */
import { channelValue, makeCtx } from '../core/eval';
import { walk } from '../core/walker';
import { BUILTIN_TRANSFORMS } from '../core/winter/builtins';
import { Library, readTransformXml } from '../core/winter/library';
import { previewDebug } from './components/Viewport';
import { probeSource } from './preview/renderer';
import { frameAt, planFor } from './preview/scene';
import { store } from './store';

/** Pearson correlation of where the GPU's samples and the CPU walker's samples land, on a gw x gh grid. */
export function compareWithWalker(gw = 32, gh = 18): { correlation: number; gpuSamples: number; cpuSamples: number } | null {
  const engine = previewDebug.engine;
  const gpu = engine?.histogram(gw, gh);
  if (!engine || !gpu) return null;
  const st = store.get();
  const plan = planFor(makeCtx(st.project), st.libraryVersion);
  const cpu = walk(plan, frameAt(st, plan, st.ui.playhead), { walkers: 6000, iters: 300, hist: { w: gw, h: gh } }).hist!;
  const n = gw * gh;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) { sa += gpu[i]; sb += cpu[i]; }
  const ma = sa / n;
  const mb = sb / n;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < n; i++) { const a = gpu[i] - ma; const b = cpu[i] - mb; ab += a * b; aa += a * a; bb += b * b; }
  return { correlation: aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0, gpuSamples: sa, cpuSamples: sb };
}

/** Translate the built-in set and every transform of the given library files, and compile each one's GLSL in this browser. */
export function checkLibraryGlsl(files: { text: string; origin: 'stock' | 'user'; file: string }[]): { total: number; translated: number; compiled: number; failed: { name: string; reason: string }[] } {
  const lib = new Library(BUILTIN_TRANSFORMS);
  for (const f of files) lib.add(readTransformXml(f.text, f.origin, f.file).defs);
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) throw new Error('no WebGL2');
  const vs = gl.createShader(gl.VERTEX_SHADER)!;
  gl.shaderSource(vs, '#version 300 es\nvoid main() { gl_Position = vec4(0.0); }');
  gl.compileShader(vs);
  const out = { total: 0, translated: 0, compiled: 0, failed: [] as { name: string; reason: string }[] };
  for (const d of lib.all()) {
    out.total++;
    const fn = lib.get(d.name);
    if (!fn) { out.failed.push({ name: d.name, reason: `not translated: ${lib.error(d.name)}` }); continue; }
    out.translated++;
    const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
    gl.shaderSource(fs, probeSource(fn));
    gl.compileShader(fs);
    if (gl.getShaderParameter(fs, gl.COMPILE_STATUS)) out.compiled++;
    else out.failed.push({ name: d.name, reason: `GLSL: ${(gl.getShaderInfoLog(fs) ?? '').slice(0, 300)}` });
    gl.deleteShader(fs);
  }
  return out;
}

/** The value the preview shows for a channel at a time (tracks, modifiers and morph included). */
export function valueAt(channel: string, t: number): number {
  return channelValue(makeCtx(store.get().project), channel, t);
}
