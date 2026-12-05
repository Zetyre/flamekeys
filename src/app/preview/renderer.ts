/**
 * The preview: a chaos game on the GPU (spec 8.1). Point states live in a float texture; every pass each point
 * picks its next iterator from the transition table and is transformed by generated GLSL; the points are then
 * drawn through the camera's lens and the camera into a float accumulation buffer, which a last pass tone-maps
 * with flam3's log-density method. The look is approximate. The numbers that drive it are exactly the export's.
 */
import type { Frame, Plan, VarPlan, XfPlan } from '../../core/plan';
import type { CompiledTransform } from '../../core/winter/library';
import { GLSL_PRELUDE } from '../../core/winter/lower';

export interface Tone {
  brightness: number;
  gamma: number;
  vibrancy: number;
  background: [number, number, number];
}

const PW = 1024;
const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;
const FULLSCREEN_VS = `${HEAD}
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const COMMON = `
uniform sampler2D uParams;
uniform float fkZero;
float fkP(int i) { return texelFetch(uParams, ivec2(i % ${PW}, i / ${PW}), 0).r; }
uint fkHash(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
float fkRand(inout uint s) {
  s = s * 747796405U + 2891336453U;
  uint r = ((s >> ((s >> 28U) + 4U)) ^ s) * 277803737U;
  r ^= r >> 22U;
  return float(r >> 8) * (1.0 / 16777216.0);
}
float fkGauss(inout uint s) {
  float u1 = max(fkRand(s), 1.0e-7);
  float u2 = fkRand(s);
  return sqrt(-2.0 * log(u1)) * cos(6.283185307 * u2);
}
vec2 fkAff(vec2 p, int o) {
  return vec2(fkP(o) * p.x + fkP(o + 1) * p.y + fkP(o + 2), fkP(o + 3) * p.x + fkP(o + 4) * p.y + fkP(o + 5));
}
${GLSL_PRELUDE}`;

/** A complete fragment shader around one transform's GLSL: compiling it proves the translation is valid GLSL. */
export function probeSource(fn: CompiledTransform): string {
  return `${HEAD}${COMMON}
${fn.glsl}
out vec4 o;
void main() { uint s = 1U; o = vec4(${fn.glslName}(gl_FragCoord.xy * 0.01, 0, s), 0.0, 1.0); }`;
}

function xfSource(name: string, xf: XfPlan): string {
  const call = (v: VarPlan, arg: string) => `${v.fn.glslName}(${arg}, ${v.offset}, s)`;
  const lines = [`vec2 ${name}(vec2 p, inout uint s) {`, `  vec2 q = fkAff(p, ${xf.preOff});`];
  for (const v of xf.preChain) lines.push(`  q = ${call(v, 'q')};`);
  if (xf.sum.length) {
    lines.push('  vec2 a = vec2(0.0);');
    for (const v of xf.sum) lines.push(`  a += ${call(v, 'q')};`);
  } else lines.push('  vec2 a = q;');
  for (const v of xf.postChain) lines.push(`  a = ${call(v, 'a')};`);
  lines.push(`  return fkAff(a, ${xf.postOff});`, '}');
  return lines.join('\n');
}

function library(xfs: XfPlan[]): string {
  const seen = new Map<string, string>();
  for (const xf of xfs) for (const list of [xf.preChain, xf.sum, xf.postChain]) for (const v of list) seen.set(v.fn.glslName, v.fn.glsl);
  return Array.from(seen.values()).join('\n');
}

function updateSource(plan: Plan): string {
  const xfs = plan.iterators.map((it) => it.xf);
  const cases = plan.iterators.map((it, i) => `    case ${i}: p = fkXf${i}(p, s); co = ${it.colourOff}; break;`).join('\n');
  return `${HEAD}${COMMON}
${library(xfs)}
${xfs.map((xf, i) => xfSource(`fkXf${i}`, xf)).join('\n')}
uniform sampler2D uState;
uniform sampler2D uTrans;
uniform uint uSeed;
uniform int uN;
out vec4 oState;
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 st = texelFetch(uState, px, 0);
  uint s = fkHash(uint(px.x) * 1973U + uint(px.y) * 9277U + uSeed * 26699U) | 1U;
  float age = floor(st.w / 256.0);
  int prev = int(st.w - age * 256.0);
  float u = fkRand(s);
  int j = uN - 1;
  for (int k = 0; k < uN; k++) { if (u <= texelFetch(uTrans, ivec2(k, prev), 0).r) { j = k; break; } }
  vec2 p = st.xy;
  float c = st.z;
  int co = 0;
  switch (j) {
${cases}
    default: break;
  }
  c = mix(c, fkP(co), fkP(co + 1));
  age = min(age + 1.0, 100.0);
  if (!(abs(p.x) < 1.0e6 && abs(p.y) < 1.0e6)) {
    p = vec2(fkRand(s), fkRand(s)) * 2.0 - 1.0;
    c = fkRand(s);
    age = 0.0;
  }
  oState = vec4(p, c, float(j) + 256.0 * age);
}`;
}

function drawSource(plan: Plan): string {
  const colour = plan.iterators.map((it, i) => `    case ${i}: co = ${it.colourOff}; break;`).join('\n');
  return `${HEAD}${COMMON}
${plan.lens ? `${library([plan.lens])}\n${xfSource('fkLens', plan.lens)}` : ''}
uniform sampler2D uState;
uniform sampler2D uPalette;
uniform int uSide;
uniform uint uSeed;
uniform vec4 uCam;
uniform vec2 uScale;
out vec4 vCol;
void main() {
  ivec2 px = ivec2(gl_VertexID % uSide, gl_VertexID / uSide);
  vec4 st = texelFetch(uState, px, 0);
  float age = floor(st.w / 256.0);
  int j = int(st.w - age * 256.0);
  int co = 0;
  switch (j) {
${colour}
    default: break;
  }
  float op = clamp(fkP(co + 2), 0.0, 1.0);
  vec2 p = st.xy;
  ${plan.lens ? 'uint s = fkHash(uint(gl_VertexID) * 7919U + uSeed * 104729U) | 1U;\n  p = fkLens(p, s);' : ''}
  vec2 q = vec2(p.x - uCam.x, p.y + uCam.y);
  vec2 r = vec2(q.x * uCam.z - q.y * uCam.w, q.x * uCam.w + q.y * uCam.z);
  vec2 ndc = vec2(r.x * uScale.x, -r.y * uScale.y);
  bool ok = age >= 20.0 && op > 0.0 && abs(ndc.x) < 4.0 && abs(ndc.y) < 4.0;
  gl_Position = ok ? vec4(ndc, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  gl_PointSize = 1.0;
  vCol = vec4(texture(uPalette, vec2(clamp(st.z, 0.0, 1.0) * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb * op, op);
}`;
}

const DRAW_FS = `${HEAD}
in vec4 vCol;
out vec4 o;
void main() { o = vCol; }`;

const INIT_FS = `${HEAD}
uniform uint uSeed;
uniform int uN;
out vec4 oState;
uint h(uint x) { x ^= x >> 16; x *= 0x7feb352dU; x ^= x >> 15; x *= 0x846ca68bU; x ^= x >> 16; return x; }
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  uint a = h(uint(px.x) * 1973U + uint(px.y) * 9277U + uSeed);
  uint b = h(a + 1U);
  uint c = h(b + 1U);
  uint d = h(c + 1U);
  oState = vec4(float(a >> 8) / 8388608.0 - 1.0, float(b >> 8) / 8388608.0 - 1.0, float(c >> 8) / 16777216.0, float(int(d % uint(max(uN, 1)))));
}`;

/** flam3's log-density tone map: alpha = k1 log(1 + k2 n), then gamma and vibrancy. */
const TONE_FS = `${HEAD}
uniform sampler2D uAcc;
uniform float uK;
uniform float uBrightness;
uniform float uGamma;
uniform float uVibrancy;
uniform vec3 uBg;
out vec4 o;
void main() {
  vec4 a = texelFetch(uAcc, ivec2(gl_FragCoord.xy), 0);
  vec3 col = uBg;
  if (a.a > 0.0) {
    vec3 mean = a.rgb / a.a;
    float lin = uBrightness * 1.047 * log(1.0 + a.a * uK);
    float g = 1.0 / max(uGamma, 0.01);
    float alpha = pow(lin, g);
    vec3 c = uVibrancy * alpha * mean + (1.0 - uVibrancy) * pow(mean * lin, vec3(g));
    col = c + (1.0 - min(alpha, 1.0)) * uBg;
  }
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

export class FlameRenderer {
  readonly gl: WebGL2RenderingContext | null;
  error: string | null = null;
  /** Shader problems of the current plan (the picture then stays as it was). */
  shaderError: string | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private progInit: WebGLProgram | null = null;
  private progTone: WebGLProgram | null = null;
  private progUpdate: WebGLProgram | null = null;
  private progDraw: WebGLProgram | null = null;
  private state: [WebGLTexture, WebGLTexture] | null = null;
  private stateFbo: [WebGLFramebuffer, WebGLFramebuffer] | null = null;
  private cur = 0;
  private side = 0;
  private acc: WebGLTexture | null = null;
  private accFbo: WebGLFramebuffer | null = null;
  private accW = 0;
  private accH = 0;
  private accFloat32 = false;
  private params: WebGLTexture | null = null;
  private trans: WebGLTexture | null = null;
  private palette: WebGLTexture | null = null;
  private plan: Plan | null = null;
  private seed = 1;
  private needInit = true;
  /** Passes since the points were last seeded: they are drawn from their 20th pass on. */
  private settled = 0;
  private uniforms = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>();
  /** Samples drawn into the accumulation buffer since it was last cleared. */
  samples = 0;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    this.gl = gl;
    if (!gl) { this.error = 'This browser has no WebGL2, so there is no preview. Everything else works.'; return; }
    if (!gl.getExtension('EXT_color_buffer_float')) { this.error = 'This graphics driver cannot render to float textures, so there is no preview. Everything else works.'; return; }
    this.accFloat32 = !!gl.getExtension('EXT_float_blend');
    this.vao = gl.createVertexArray();
    this.progInit = this.program(FULLSCREEN_VS, INIT_FS);
    this.progTone = this.program(FULLSCREEN_VS, TONE_FS);
    this.params = this.texture();
    this.trans = this.texture();
    this.palette = this.texture(gl.LINEAR);
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.error = 'The graphics context was lost. Reload the page to get the preview back.'; });
  }

  private texture(filter?: number): WebGLTexture {
    const gl = this.gl!;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter ?? gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter ?? gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private program(vs: string, fs: string): WebGLProgram | null {
    const gl = this.gl!;
    const make = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const p = gl.createProgram()!;
    const a = make(gl.VERTEX_SHADER, vs);
    const b = make(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(p, a);
    gl.attachShader(p, b);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      this.shaderError = (gl.getShaderInfoLog(a) || gl.getShaderInfoLog(b) || gl.getProgramInfoLog(p) || 'shader failed').slice(0, 600);
      gl.deleteProgram(p);
      gl.deleteShader(a);
      gl.deleteShader(b);
      return null;
    }
    gl.deleteShader(a);
    gl.deleteShader(b);
    return p;
  }

  private u(p: WebGLProgram, name: string): WebGLUniformLocation | null {
    let m = this.uniforms.get(p);
    if (!m) { m = new Map(); this.uniforms.set(p, m); }
    if (!m.has(name)) m.set(name, this.gl!.getUniformLocation(p, name));
    return m.get(name)!;
  }

  /** Compile the shaders for a flame structure. Returns false (and keeps the old picture) when they fail. */
  setPlan(plan: Plan, palette: Float32Array): boolean {
    const gl = this.gl;
    if (!gl || this.error) return false;
    if (!this.plan || this.plan.signature !== plan.signature || this.plan.size !== plan.size) {
      this.shaderError = null;
      const up = this.program(FULLSCREEN_VS, updateSource(plan));
      const dr = up ? this.program(drawSource(plan), DRAW_FS) : null;
      if (!up || !dr) { if (up) gl.deleteProgram(up); return false; }
      if (this.progUpdate) gl.deleteProgram(this.progUpdate);
      if (this.progDraw) gl.deleteProgram(this.progDraw);
      this.progUpdate = up;
      this.progDraw = dr;
      this.needInit = true;
    }
    this.plan = plan;
    const bytes = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      for (let c = 0; c < 3; c++) bytes[i * 4 + c] = Math.max(0, Math.min(255, Math.round((palette[i * 3 + c] ?? 0) * 255)));
      bytes[i * 4 + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.palette);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    return true;
  }

  /** Number of points is side x side. */
  setPoints(side: number): void {
    const gl = this.gl;
    if (!gl || this.error || side === this.side) return;
    this.side = side;
    if (this.state) { this.state.forEach((t) => gl.deleteTexture(t)); this.stateFbo!.forEach((f) => gl.deleteFramebuffer(f)); }
    const mk = () => {
      const t = this.texture();
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, side, side, 0, gl.RGBA, gl.FLOAT, null);
      const f = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return [t, f] as const;
    };
    const a = mk();
    const b = mk();
    this.state = [a[0], b[0]];
    this.stateFbo = [a[1], b[1]];
    this.needInit = true;
  }

  private setSize(w: number, h: number): boolean {
    const gl = this.gl!;
    if (w === this.accW && h === this.accH) return false;
    this.accW = w;
    this.accH = h;
    if (this.acc) { gl.deleteTexture(this.acc); gl.deleteFramebuffer(this.accFbo); }
    this.acc = this.texture();
    gl.texImage2D(gl.TEXTURE_2D, 0, this.accFloat32 ? gl.RGBA32F : gl.RGBA16F, w, h, 0, gl.RGBA, this.accFloat32 ? gl.FLOAT : gl.HALF_FLOAT, null);
    this.accFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.acc, 0);
    return true;
  }

  /**
   * Run `warm` iterations of every point without drawing (the points settle on the new shape), then `passes`
   * iterations that are drawn, and show the result.
   */
  draw(frame: Frame, tone: Tone, passes: number, reset: boolean, warm = 0): void {
    const gl = this.gl;
    const plan = this.plan;
    if (!gl || this.error || !plan || !this.progUpdate || !this.progDraw || !this.state) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (w < 2 || h < 2) return;
    if (this.setSize(w, h)) reset = true;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.DEPTH_TEST);
    const n = plan.iterators.length;

    // Numbers of this frame.
    const rows = Math.max(1, Math.ceil(plan.size / PW));
    const data = new Float32Array(rows * PW);
    data.set(frame.P);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.params);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, PW, rows, 0, gl.RED, gl.FLOAT, data);
    gl.bindTexture(gl.TEXTURE_2D, this.trans);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, Math.max(1, n), Math.max(1, n), 0, gl.RED, gl.FLOAT, n ? new Float32Array(frame.cum) : new Float32Array([1]));

    if (this.needInit) {
      this.needInit = false;
      this.settled = 0;
      gl.useProgram(this.progInit);
      gl.uniform1ui(this.u(this.progInit!, 'uSeed'), (this.seed += 7919));
      gl.uniform1i(this.u(this.progInit!, 'uN'), n);
      gl.viewport(0, 0, this.side, this.side);
      gl.disable(gl.BLEND);
      for (const f of this.stateFbo!) { gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      reset = true;
    }
    if (reset) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.samples = 0;
    }

    const rot = (frame.camera.rotate * Math.PI) / 180;
    // Trap 10 and 11: sensor_width spans (image width + 8) pixels; y points down.
    const sx = (2 * (plan.width + 8)) / (Math.max(1e-9, frame.camera.sensor) * plan.width);
    const sy = sx * (plan.width / plan.height);
    for (let i = 0; i < warm + passes && n > 0; i++) {
      gl.useProgram(this.progUpdate);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.stateFbo![1 - this.cur]);
      gl.viewport(0, 0, this.side, this.side);
      gl.disable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.params);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.state[this.cur]);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.trans);
      gl.uniform1i(this.u(this.progUpdate, 'uParams'), 0);
      gl.uniform1i(this.u(this.progUpdate, 'uState'), 1);
      gl.uniform1i(this.u(this.progUpdate, 'uTrans'), 2);
      gl.uniform1f(this.u(this.progUpdate, 'fkZero'), 0);
      gl.uniform1ui(this.u(this.progUpdate, 'uSeed'), this.seed++);
      gl.uniform1i(this.u(this.progUpdate, 'uN'), n);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.cur = 1 - this.cur;
      this.settled++;
      if (i < warm) continue;

      gl.useProgram(this.progDraw);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo);
      gl.viewport(0, 0, w, h);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.state[this.cur]);
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.palette);
      gl.uniform1i(this.u(this.progDraw, 'uParams'), 0);
      gl.uniform1i(this.u(this.progDraw, 'uState'), 1);
      gl.uniform1i(this.u(this.progDraw, 'uPalette'), 2);
      gl.uniform1f(this.u(this.progDraw, 'fkZero'), 0);
      gl.uniform1i(this.u(this.progDraw, 'uSide'), this.side);
      gl.uniform1ui(this.u(this.progDraw, 'uSeed'), this.seed);
      gl.uniform4f(this.u(this.progDraw, 'uCam'), frame.camera.x, frame.camera.y, Math.cos(rot), Math.sin(rot));
      gl.uniform2f(this.u(this.progDraw, 'uScale'), sx, sy);
      gl.drawArrays(gl.POINTS, 0, this.side * this.side);
      if (this.settled >= 20) this.samples += this.side * this.side;
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(this.progTone);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.acc);
    gl.uniform1i(this.u(this.progTone!, 'uAcc'), 0);
    // Density relative to all samples spread evenly over the picture.
    gl.uniform1f(this.u(this.progTone!, 'uK'), (DENSITY_SCALE * w * h) / Math.max(1, this.samples));
    gl.uniform1f(this.u(this.progTone!, 'uBrightness'), tone.brightness);
    gl.uniform1f(this.u(this.progTone!, 'uGamma'), tone.gamma);
    gl.uniform1f(this.u(this.progTone!, 'uVibrancy'), tone.vibrancy);
    gl.uniform3f(this.u(this.progTone!, 'uBg'), tone.background[0], tone.background[1], tone.background[2]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Where the samples landed, on a coarse grid (for the tests that compare with the CPU walker). */
  histogram(gw: number, gh: number): Float32Array | null {
    const gl = this.gl;
    if (!gl || !this.accFbo) return null;
    const w = this.accW;
    const h = this.accH;
    const px = new Float32Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accFbo);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.FLOAT, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const out = new Float32Array(gw * gh);
    for (let y = 0; y < h; y++) {
      // Row 0 of the buffer is the bottom of the picture.
      const gy = Math.min(gh - 1, Math.floor(((h - 1 - y) / h) * gh));
      for (let x = 0; x < w; x++) out[gy * gw + Math.min(gw - 1, Math.floor((x / w) * gw))] += px[(y * w + x) * 4 + 3];
    }
    return out;
  }

  dispose(): void {
    const gl = this.gl;
    if (!gl) return;
    // The context belongs to the canvas and may be used again (React mounts twice in development): free what
    // this renderer made, do not lose the context.
    for (const p of [this.progInit, this.progTone, this.progUpdate, this.progDraw]) if (p) gl.deleteProgram(p);
    for (const t of [this.params, this.trans, this.palette, this.acc, ...(this.state ?? [])]) if (t) gl.deleteTexture(t);
    for (const fb of [this.accFbo, ...(this.stateFbo ?? [])]) if (fb) gl.deleteFramebuffer(fb);
    if (this.vao) gl.deleteVertexArray(this.vao);
  }
}

/** Tuned by eye against Chaotica's defaults (brightness 4, gamma 3 to 4). The look is approximate by design. */
const DENSITY_SCALE = 0.012;
