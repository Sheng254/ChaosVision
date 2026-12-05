/**
 * Particle density renderer.
 *
 * Every frame:
 *   1. simulate  - a float texture holds one state per particle; a fragment shader
 *                  advances all of them (RK4 for flows, one iteration for maps);
 *   2. accumulate - each particle is drawn as one additive point into a float buffer
 *                   that fades over time, so the buffer holds a running density;
 *   3. tone-map  - density is compressed with a log curve and coloured through a palette.
 */

import {
  createContext, createProgram, createTexture, createFramebuffer, bindTexture,
  ProgramCache, FULLSCREEN_VS, HASH_GLSL
} from './gl.js';
import { MAX_PARAMS } from '../core/system.js';

const LEVELS = [256, 384, 512, 724];
const POINT_WEIGHT = 0.05;
const MAX_PIXELS = 2.6e6;

const simFS = (sys) => `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uState;
uniform float uP[${MAX_PARAMS}];
uniform vec2 uRes;
uniform int uSteps;
uniform float uDt, uSeed, uSpread, uBig;
uniform int uReseed;
out vec4 o;
${sys.glsl}
${HASH_GLSL}
vec4 spawn(vec2 c) {
  vec4 r = rand4(c, uSeed) - 0.5;
  return WRAP(INIT() * MASK + r * 2.0 * uSpread * MASK);
}
bool bad(vec4 s) {
  return any(isnan(s)) || any(isinf(s)) || dot(s, s) > uBig * uBig;
}
void main() {
  P = uP;
  vec4 s = texture(uState, gl_FragCoord.xy / uRes);
  if (uReseed == 1 || bad(s)) s = spawn(gl_FragCoord.xy);
  for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    s = WRAP(STEP_RAW(s, uDt));
  }
  if (bad(s)) s = spawn(gl_FragCoord.xy + 17.0);
  o = s;
}`;

const pointsVS = (sys) => `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uState;
uniform sampler2D uPrev;
uniform float uP[${MAX_PARAMS}];
uniform int uSize;
uniform int uStreaks;
uniform mat4 uMVP;
uniform vec3 uCenter;
uniform float uInvRadius, uInvSpeed, uPointSize;
out float vAttr;
${sys.glsl}
void main() {
  P = uP;
  // Streak mode draws one line per particle, from where it was last frame to where it is now.
  int id = uStreaks == 1 ? gl_VertexID >> 1 : gl_VertexID;
  ivec2 c = ivec2(id % uSize, id / uSize);
  vec4 s = texelFetch(uState, c, 0);
  vec3 v = (VIEW(s) - uCenter) * uInvRadius;
  if (uStreaks == 1 && (gl_VertexID & 1) == 0) {
    vec3 w = (VIEW(texelFetch(uPrev, c, 0)) - uCenter) * uInvRadius;
    // A long jump means the particle was respawned or wrapped: draw nothing for it.
    if (distance(v, w) < 0.3) v = w;
  }
  gl_Position = uMVP * vec4(v, 1.0);
  gl_PointSize = uPointSize;
  vAttr = clamp(SPEED(s) * uInvSpeed * 0.5, 0.0, 1.0);
}`;

const POINTS_FS = `#version 300 es
precision highp float;
uniform float uWeight;
in float vAttr;
out vec4 o;
void main() { o = vec4(uWeight, uWeight * vAttr, 0.0, 1.0); }`;

const FADE_FS = `#version 300 es
precision highp float;
uniform float uFade;
out vec4 o;
void main() { o = vec4(uFade); }`;

const TONE_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uAccum;
uniform sampler2D uPalette;
uniform float uInvRef, uExposure, uGain;
uniform vec3 uBg;
out vec4 o;
void main() {
  vec4 a = texelFetch(uAccum, ivec2(gl_FragCoord.xy), 0);
  float d = a.r * uInvRef * uGain;
  float t = a.r > 0.0 ? a.g / a.r : 0.0;
  float b = log(1.0 + d * uExposure) / log(1.0 + uExposure * 6.0);
  // Stop short of the white end of the ramp so even a thin, saturated orbit keeps its regime colour.
  float idx = clamp(b * (0.8 + 0.4 * t), 0.0, 0.58 + 0.32 * uGain);
  vec3 col = texture(uPalette, vec2(idx, 0.5)).rgb;
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  col = uBg + col * (1.0 - uBg) + (n - 0.5) / 255.0;
  o = vec4(col, 1.0);
}`;

const RIBBON_VS = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPos;
uniform mat4 uMVP;
uniform vec3 uCenter;
uniform float uInvRadius, uCount, uHead, uPulse, uDpr;
out float vAge;
void main() {
  gl_Position = uMVP * vec4((aPos - uCenter) * uInvRadius, 1.0);
  vAge = float(gl_VertexID) / max(uCount - 1.0, 1.0);
  gl_PointSize = (uHead > 0.5 ? 11.0 + 16.0 * uPulse : 3.0 + 7.0 * vAge) * uDpr;
}`;

// The orbit being heard: a fading tail, and a round head that flares on every note.
const RIBBON_FS = `#version 300 es
precision highp float;
uniform vec3 uColor;
uniform float uHead, uPulse, uRound, uLine;
in float vAge;
out vec4 o;
void main() {
  float glow = 1.0;
  if (uRound > 0.5) {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    glow = (1.0 - d) * (1.0 - d);
  }
  float k = uHead > 0.5 ? (0.7 + 0.9 * uPulse) : uLine * (0.06 + 0.94 * pow(vAge, 2.5));
  o = vec4(uColor * k * glow, 1.0);
}`;

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = createContext(canvas);
    this.floatBlend = !!gl.getExtension('EXT_float_blend');
    this.vao = gl.createVertexArray();
    this.programs = new ProgramCache(gl);
    this.parallelCompile = !!gl.getExtension('KHR_parallel_shader_compile');
    // GPU time per frame, so the map can use exactly what is left over.
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.gpuMs = 0;
    this.next = null;

    this.fade = createProgram(gl, FULLSCREEN_VS, FADE_FS);
    this.tone = createProgram(gl, FULLSCREEN_VS, TONE_FS);
    this.ribbonProg = createProgram(gl, RIBBON_VS, RIBBON_FS);

    this.ribbonVAO = gl.createVertexArray();
    this.ribbonBuf = gl.createBuffer();
    gl.bindVertexArray(this.ribbonVAO);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    this.ribbonCount = 0;

    this.paletteTex = createTexture(gl, 256, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
    this.accent = [1, 0.97, 0.9];
    this.bg = [0.027, 0.027, 0.033];

    this.level = 2;
    this.size = 0;
    this.state = null;
    this.sys = null;
    this.params = new Float32Array(MAX_PARAMS);
    this.mass = 0;
    this.stepAcc = 0;
    this.frameNo = 0;
    this.pendingReseed = null;
    this.pendingClear = true;
    this.stir = 0;        // seconds of "recently changed": keeps the image responsive
    this.exposure = 10;
    this.perf = { sum: 0, n: 0, floorLevel: 0 };
    this.allocState(LEVELS[this.level]);
    this.resize();
  }

  get particleCount() { return this.size * this.size; }

  allocState(size) {
    const gl = this.gl;
    const make = () => {
      const tex = createTexture(gl, size, size, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST);
      return { tex, fbo: createFramebuffer(gl, [tex]) };
    };
    const pair = { read: make(), write: make() };
    // On a resize the next sim pass resamples the old states into the new textures.
    if (this.state) this.resizeTo = pair; else this.state = pair;
    this.size = size;
  }

  resize() {
    const gl = this.gl;
    // Full device resolution up to a pixel budget; beyond it the buffer is scaled down slightly.
    const cw = Math.max(1, this.canvas.clientWidth), ch = Math.max(1, this.canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2, Math.max(1, Math.sqrt(MAX_PIXELS / (cw * ch))));
    const w = Math.max(2, Math.round(cw * dpr));
    const h = Math.max(2, Math.round(ch * dpr));
    if (w === this.width && h === this.height) return;
    this.width = this.canvas.width = w;
    this.height = this.canvas.height = h;
    this.dpr = dpr;
    if (this.accum) { gl.deleteTexture(this.accum.tex); gl.deleteFramebuffer(this.accum.fbo); }
    const fmt = this.floatBlend ? gl.RGBA32F : gl.RGBA16F;
    const tex = createTexture(gl, w, h, fmt, gl.RGBA, this.floatBlend ? gl.FLOAT : gl.HALF_FLOAT, gl.NEAREST);
    this.accum = { tex, fbo: createFramebuffer(gl, [tex]) };
    this.pendingClear = true;
  }

  /** ramps: { order, edge, chaos } stop lists. */
  setRamps(ramps) {
    const lut = (stops) => {
      const data = new Uint8Array(256 * 4);
      for (let i = 0; i < 256; i++) {
        const t = i / 255;
        let k = 0;
        while (k < stops.length - 2 && t > stops[k + 1][0]) k++;
        const [t0, c0] = stops[k], [t1, c1] = stops[k + 1];
        const f = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
        const e = f * f * (3 - 2 * f);
        for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(c0[c] + (c1[c] - c0[c]) * e);
        data[i * 4 + 3] = 255;
      }
      return data;
    };
    this.luts = { order: lut(ramps.order), edge: lut(ramps.edge), chaos: lut(ramps.chaos) };
    this.mixed = new Uint8Array(256 * 4);
    this.setRegime(1);
  }

  /** x in [-1, 1]: -1 draws with the order ramp, 0 the neutral one, +1 the chaos ramp. */
  setRegime(x) {
    const gl = this.gl;
    // An orderly system piles every particle onto a few curves: turn the exposure down so it does not wash out.
    this.regimeGain = x < 0 ? 1 - 0.55 * Math.min(1, -x / 0.7) : 1;
    const from = this.luts.edge, to = x < 0 ? this.luts.order : this.luts.chaos;
    const t = Math.min(1, Math.abs(x));
    for (let i = 0; i < this.mixed.length; i++) this.mixed[i] = from[i] + (to[i] - from[i]) * t;
    gl.bindTexture(gl.TEXTURE_2D, this.paletteTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.mixed);
  }

  /**
   * Switches to a system. Its shaders compile in the background (KHR_parallel_shader_compile)
   * and the old picture fades out until they are ready, so the page never freezes.
   * With `sync` it waits, and throws if the GPU rejects them; the old system stays active.
   */
  setSystem(sys, info, { sync = false } = {}) {
    const next = { sys, sim: this.programs.request(FULLSCREEN_VS, simFS(sys)), points: this.programs.request(pointsVS(sys), POINTS_FS) };
    this.setInfo(info);
    this.stepAcc = 0;
    if (this.next) this.release(this.next);
    next.sim.uses++; next.points.uses++;
    this.next = next;
    if (sync || this.nextReady()) this.swap();
  }

  /** Starts compiling a system's shaders so that switching to it later is instant. */
  prefetch(sys) {
    const a = this.programs.request(FULLSCREEN_VS, simFS(sys));
    const b = this.programs.request(pointsVS(sys), POINTS_FS);
    return () => this.programs.ready(a) && this.programs.ready(b);
  }

  get pending() { return !!this.next; }

  nextReady() {
    return this.programs.ready(this.next.sim) && this.programs.ready(this.next.points);
  }

  release(entry) {
    entry.sim.uses--; entry.points.uses--;
  }

  swap() {
    const next = this.next;
    let sim, points;
    try {
      sim = this.programs.get(next.sim);
      points = this.programs.get(next.points);
    } catch (err) {
      this.release(next);
      this.next = null;
      throw err;
    }
    if (this.current) this.release(this.current);
    this.current = next;
    this.next = null;
    this.sim = sim;
    this.points = points;
    this.sys = next.sys;
    this.pendingClear = true;
  }

  setInfo(info) {
    this.info = info;
    this.pendingClear = true;
  }

  setParams(values) {
    this.params.fill(0);
    this.params.set(values);
    this.stir = 0.25;
  }

  /** mode: 'point' starts every particle within a hair of the initial state; 'scatter' spreads them. */
  reseed(mode = 'point', clear = true) {
    this.pendingReseed = mode;
    if (clear) this.pendingClear = true;
  }

  touch() { this.stir = Math.max(this.stir, 0.12); }

  setRibbon(points, count, notes) {
    const gl = this.gl;
    if (notes !== undefined && notes !== this.ribbonNotes) { this.ribbonNotes = notes; this.pulseAt = performance.now(); }
    this.ribbonCount = count;
    if (!count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonBuf);
    gl.bufferData(gl.ARRAY_BUFFER, points.subarray(0, count * 3), gl.DYNAMIC_DRAW);
  }

  adaptQuality(dt) {
    // A throttled background tab reports long frames that say nothing about the GPU.
    if (dt >= 0.045) return;
    const p = this.perf;
    p.sum += dt; p.n++;
    if (p.n < 90) return;
    const avg = p.sum / p.n;
    p.sum = 0; p.n = 0;
    if (p.locked) return;
    if (p.triedFrom !== undefined) {
      // A step down that did not make frames faster means something else sets the pace
      // (a 30 Hz display, a throttled tab): go back up and stop adapting.
      const helped = avg < p.triedFrom * 0.88;
      p.triedFrom = undefined;
      if (!helped) {
        this.level++;
        this.allocState(LEVELS[this.level]);
        p.locked = true;
        return;
      }
    }
    if (avg > 0.0205 && this.level > 0) {
      p.triedFrom = avg;
      this.level--;
      p.ceiling = this.level;
      this.allocState(LEVELS[this.level]);
    } else if (avg < 0.0172 && this.level < LEVELS.length - 1 && (p.ceiling === undefined || this.level < p.ceiling)) {
      this.level++;
      this.allocState(LEVELS[this.level]);
    }
  }

  frame(dt, camera, { paused = false, speed = 1 } = {}) {
    const gl = this.gl;
    if (this.next) {
      if (this.nextReady()) {
        try { this.swap(); } catch (err) { if (this.onError) this.onError(err); }
      } else if (this.sys) {
        // Waiting for the new shaders: let the old picture fade rather than stop.
        gl.bindVertexArray(this.vao);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.accum.fbo);
        gl.viewport(0, 0, this.width, this.height);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
        gl.useProgram(this.fade.program);
        gl.uniform1f(this.fade.u.uFade, Math.exp(-dt / 0.06));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        this.present(camera, camera.matrix(this.width / this.height, this.sys.viewDim === 3));
        return;
      }
    }
    if (!this.sys) return;
    const timing = this.startTiming();
    const sys = this.sys, info = this.info;
    this.frameNo++;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);

    // 1. simulate
    let steps = 0;
    if (!paused) {
      // Fixed time step: the number of steps follows the clock, not the frame rate.
      const perSecond = sys.kind === 'map' ? 60 : sys.rate / sys.dt;
      this.stepAcc += perSecond * speed * dt;
      steps = Math.min(sys.kind === 'map' ? 8 : 64, Math.floor(this.stepAcc));
      this.stepAcc -= Math.floor(this.stepAcc);
    }
    const reseed = this.pendingReseed;
    this.pendingReseed = null;
    const target = this.resizeTo ? this.resizeTo.read : this.state.write;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, this.size, this.size);
    gl.useProgram(this.sim.program);
    bindTexture(gl, 0, this.state.read.tex, this.sim.u.uState);
    gl.uniform1fv(this.sim.u.uP, this.params);
    gl.uniform2f(this.sim.u.uRes, this.size, this.size);
    gl.uniform1i(this.sim.u.uSteps, steps);
    gl.uniform1f(this.sim.u.uDt, sys.dt);
    gl.uniform1f(this.sim.u.uSeed, (this.frameNo % 1000) * 0.618);
    const scatter = reseed === 'scatter';
    gl.uniform1f(this.sim.u.uSpread, info.stateRadius * (scatter ? 1.0 : 2e-4));
    gl.uniform1f(this.sim.u.uBig, Math.max(1e3, info.stateRadius * 1e3));
    gl.uniform1i(this.sim.u.uReseed, reseed ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const resized = !!this.resizeTo;
    if (this.resizeTo) {
      for (const t of [this.state.read, this.state.write]) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fbo); }
      this.state = this.resizeTo;
      this.resizeTo = null;
      this.pendingClear = true;
    } else {
      this.state = { read: this.state.write, write: this.state.read };
    }

    // 2. accumulate
    const moving = camera.moving || this.stir > 0;
    this.stir = Math.max(0, this.stir - dt);
    const tau = moving ? 0.045 : (sys.kind === 'map' ? 2.2 : 0.22);
    const fade = Math.exp(-dt / tau);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accum.fbo);
    gl.viewport(0, 0, this.width, this.height);
    if (this.pendingClear) {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      this.mass = 0;
      this.pendingClear = false;
    } else {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
      gl.useProgram(this.fade.program);
      gl.uniform1f(this.fade.u.uFade, fade);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.mass *= fade;
    }
    const mvp = camera.matrix(this.width / this.height, sys.viewDim === 3);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(this.points.program);
    // Flows are drawn as streaks (time spent along the path); maps, and frames with no motion, as points.
    const n = this.size * this.size;
    const streaks = sys.kind === 'ode' && steps > 0 && !reseed && !resized;
    bindTexture(gl, 0, this.state.read.tex, this.points.u.uState);
    bindTexture(gl, 1, this.state.write.tex, this.points.u.uPrev);
    gl.uniform1fv(this.points.u.uP, this.params);
    gl.uniform1i(this.points.u.uSize, this.size);
    gl.uniform1i(this.points.u.uStreaks, streaks ? 1 : 0);
    gl.uniformMatrix4fv(this.points.u.uMVP, false, mvp);
    gl.uniform3fv(this.points.u.uCenter, info.center);
    gl.uniform1f(this.points.u.uInvRadius, 1 / info.radius);
    gl.uniform1f(this.points.u.uInvSpeed, 1 / info.speed);
    gl.uniform1f(this.points.u.uPointSize, 1.0);
    gl.uniform1f(this.points.u.uWeight, POINT_WEIGHT);
    if (streaks) gl.drawArrays(gl.LINES, 0, n * 2);
    else gl.drawArrays(gl.POINTS, 0, n);
    // Mass deposited this frame: a streak covers about as many pixels as it is long.
    const rPx = camera.radiusPx(this.width, this.height, sys.viewDim === 3);
    const streakPx = streaks ? Math.max(1, info.speed * steps * sys.dt * rPx / info.radius) : 1;
    this.mass += n * POINT_WEIGHT * streakPx;

    // 3. tone-map to the screen
    this.present(camera, mvp);
    if (timing) gl.endQuery(this.timer.TIME_ELAPSED_EXT);
    this.adaptQuality(dt);
  }

  /** Collects the last measurement and starts timing this frame, one query in flight at a time. */
  startTiming() {
    const gl = this.gl;
    if (!this.timer) return false;
    const q = this.query;
    if (q) {
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) return false;
      const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      if (!gl.getParameter(this.timer.GPU_DISJOINT_EXT) && ms > 0) this.gpuMs = this.gpuMs ? this.gpuMs * 0.8 + ms * 0.2 : ms;
    } else {
      this.query = gl.createQuery();
    }
    gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.query);
    return true;
  }

  present(camera, mvp) {
    const gl = this.gl;
    const info = this.info;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.vao);
    gl.useProgram(this.tone.program);
    bindTexture(gl, 0, this.accum.tex, this.tone.u.uAccum);
    bindTexture(gl, 1, this.paletteTex, this.tone.u.uPalette);
    // Reference density: the accumulated mass spread over the area the attractor covers on screen.
    const rPx = Math.max(8, camera.radiusPx(this.width, this.height, this.sys.viewDim === 3) * 0.55);
    const ref = Math.max(this.mass, 1) / (Math.PI * rPx * rPx);
    gl.uniform1f(this.tone.u.uInvRef, 1 / ref);
    gl.uniform1f(this.tone.u.uExposure, this.exposure);
    gl.uniform1f(this.tone.u.uGain, this.regimeGain || 1);
    gl.uniform3fv(this.tone.u.uBg, this.bg);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    if (this.ribbonCount > 1) {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.ribbonProg.program);
      gl.uniformMatrix4fv(this.ribbonProg.u.uMVP, false, mvp);
      gl.uniform3fv(this.ribbonProg.u.uCenter, info.center);
      gl.uniform1f(this.ribbonProg.u.uInvRadius, 1 / info.radius);
      gl.uniform1f(this.ribbonProg.u.uCount, this.ribbonCount);
      gl.uniform3fv(this.ribbonProg.u.uColor, this.accent);
      gl.uniform1f(this.ribbonProg.u.uDpr, this.dpr || 1);
      gl.uniform1f(this.ribbonProg.u.uPulse, Math.exp(-(performance.now() - (this.pulseAt || -1e9)) / 180));
      gl.bindVertexArray(this.ribbonVAO);
      const u = this.ribbonProg.u, map = this.sys.kind === 'map', last = this.ribbonCount - 1;
      // Tail: a line through the orbit. For a map it is faint, so each jump reads as a hop.
      gl.uniform1f(u.uHead, 0); gl.uniform1f(u.uRound, 0); gl.uniform1f(u.uLine, map ? 0.45 : 0.9);
      gl.drawArrays(gl.LINE_STRIP, 0, this.ribbonCount);
      if (map) {
        gl.uniform1f(u.uRound, 1); gl.uniform1f(u.uLine, 1.6);
        gl.drawArrays(gl.POINTS, 0, last);
      }
      gl.uniform1f(u.uHead, 1); gl.uniform1f(u.uRound, 1);
      gl.drawArrays(gl.POINTS, last, 1);
      gl.bindVertexArray(this.vao);
      gl.disable(gl.BLEND);
    }
  }

  /** Redraws and returns the canvas as a PNG blob (must run inside one task: the buffer is not preserved). */
  snapshot(camera) {
    const mvp = camera.matrix(this.width / this.height, this.sys.viewDim === 3);
    const ribbon = this.ribbonCount;
    this.ribbonCount = 0;
    this.present(camera, mvp);
    this.ribbonCount = ribbon;
    return new Promise(resolve => this.canvas.toBlob(resolve, 'image/png'));
  }
}
