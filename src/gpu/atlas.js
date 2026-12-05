/**
 * The atlas: a map of the largest Lyapunov exponent over a plane of two parameters.
 *
 * Every pixel is its own experiment. It holds a reference orbit, a neighbour a
 * distance d0 away, and a running sum of log-stretch (the same Benettin method as
 * core/lyapunov.js, in 32-bit floats).
 *
 * The map is computed coarse to fine: a 64 × 64 version first, then 128, 256 and the
 * full resolution, each finished before the next starts and drawn smoothly scaled up.
 * The coarsest one is shown from its first frame, using the short-time exponent while
 * it is still in its transient, so the map is never blank. Finished maps are kept, so
 * returning to a system or a view shows its map at once.
 */

import {
  createContext, createProgram, createTexture, createFramebuffer, bindTexture,
  ProgramCache, FULLSCREEN_VS
} from './gl.js';
import { MAX_PARAMS } from '../core/system.js';

const COARSE = [64, 128, 256];
const PREVIEW_STEPS = 16;      // a pixel needs this many steps before its short-time exponent is shown
const MIN_BUDGET = 100000;     // pixel-steps per frame, whatever the frame rate
const MAX_BUDGET = 60e6;
const CACHE_SIZE = 8;

// a.x: log-stretch summed after the transient, a.y: steps taken, a.z: escaped, a.w: log-stretch over every step.
const computeFS = (sys) => `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uS, uD, uA;
uniform float uP[${MAX_PARAMS}];
uniform vec2 uRes;
uniform vec4 uRange;
uniform int uAx, uAy, uSteps, uReset;
uniform float uD0, uDt, uBig, uTransient;
layout(location = 0) out vec4 oS;
layout(location = 1) out vec4 oD;
layout(location = 2) out vec4 oA;
${sys.glsl}
void main() {
  P = uP;
  vec2 uv = gl_FragCoord.xy / uRes;
  P[uAx] = mix(uRange.x, uRange.y, uv.x);
  P[uAy] = mix(uRange.z, uRange.w, uv.y);
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec4 s, d, a;
  if (uReset == 1) {
    s = INIT() * MASK;
    d = vec4(uD0, 0.0, 0.0, 0.0);
    a = vec4(0.0);
  } else {
    s = texelFetch(uS, c, 0);
    d = texelFetch(uD, c, 0);
    a = texelFetch(uA, c, 0);
  }
  for (int i = 0; i < 96; i++) {
    if (i >= uSteps || a.z > 0.5) break;
    vec4 s1 = STEP_RAW(s, uDt);
    vec4 s2 = STEP_RAW(s + d, uDt);
    vec4 nd = (s2 - s1) * MASK;
    float dist = length(nd);
    if (any(isnan(s1)) || any(isinf(s1)) || dot(s1, s1) > uBig * uBig || isnan(dist) || isinf(dist)) {
      a.z = 1.0;
      break;
    }
    if (dist < uD0 * 1e-6) { nd = vec4(uD0 * 1e-6, 0.0, 0.0, 0.0); dist = uD0 * 1e-6; }
    float g = log(dist / uD0);
    if (a.y >= uTransient) a.x += g;
    a.w += g;
    d = nd * (uD0 / dist);
    s = WRAP(s1);
    a.y += 1.0;
  }
  oS = s; oD = d; oA = a;
}`;

const SHOW_FS = `#version 300 es
precision highp float;
precision highp sampler2D;
uniform sampler2D uA;
uniform vec2 uRes;
uniform float uLevelRes, uTransient, uUnit, uPos, uNeg, uDim;
out vec4 o;
const vec3 BG = vec3(0.035, 0.035, 0.042);
const vec3 NEUTRAL = vec3(0.105, 0.1, 0.105);
// A run of length T cannot tell |lambda| < 1/T from zero, so that band is drawn neutral and
// each colour starts at its edge. Noise then stays grey instead of being stretched to full colour.
vec3 ramp(float lambda, float span) {
  float band = 1.0 / span;
  if (abs(lambda) <= band) return NEUTRAL;
  lambda -= sign(lambda) * band;
  if (lambda >= 0.0) {
    float t = pow(clamp(lambda / uPos, 0.0, 1.0), 0.75);
    vec3 a = vec3(0.16, 0.08, 0.04), b = vec3(0.89, 0.49, 0.14), c = vec3(1.0, 0.93, 0.74);
    return t < 0.6 ? mix(a, b, t / 0.6) : mix(b, c, (t - 0.6) / 0.4);
  }
  float t = pow(clamp(-lambda / uNeg, 0.0, 1.0), 0.6);
  vec3 a = vec3(0.07, 0.085, 0.11), b = vec3(0.16, 0.30, 0.42), c = vec3(0.45, 0.68, 0.78);
  return t < 0.6 ? mix(a, b, t / 0.6) : mix(b, c, (t - 0.6) / 0.4);
}
// rgb, and in w whether the orbit escaped there.
vec4 shade(ivec2 c) {
  int last = int(uLevelRes) - 1;
  vec4 a = texelFetch(uA, clamp(c, ivec2(0), ivec2(last)), 0);
  if (a.z > 0.5) return vec4(BG, 1.0);
  float n = a.y - uTransient;
  if (n > 0.5) return vec4(ramp(a.x / (n * uUnit), n * uUnit), 0.0);
  // The quick preview has no band: it is only a first impression, replaced within moments.
  if (a.y > ${PREVIEW_STEPS - 0.5}) return vec4(ramp(a.w / (a.y * uUnit), 1e30), 0.0);
  return vec4(BG, 0.0);
}
void main() {
  // Bilinear between the four nearest cells, so coarse levels look soft rather than blocky.
  vec2 p = gl_FragCoord.xy / uRes * uLevelRes - 0.5;
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  vec4 c = mix(mix(shade(i), shade(i + ivec2(1, 0)), f.x),
               mix(shade(i + ivec2(0, 1)), shade(i + ivec2(1, 1)), f.x), f.y);
  // Escaping orbits are hatched, so they read as "no answer" rather than as missing data.
  float stripe = step(0.5, fract((gl_FragCoord.x + gl_FragCoord.y) / max(6.0, uRes.x / 70.0)));
  vec3 col = mix(c.rgb, mix(BG, vec3(0.085, 0.08, 0.085), stripe), c.w);
  o = vec4(mix(col, BG, uDim * 0.7), 1.0);
}`;

const hash = (str) => {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

export class Atlas {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = createContext(canvas, { preserveDrawingBuffer: true });
    this.vao = gl.createVertexArray();
    this.programs = new ProgramCache(gl, 40);
    // With a GPU timer the work per frame is sized from measured cost; otherwise from frame times.
    this.timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.query = null;
    this.rate = 0; // pixel-steps per millisecond of GPU time, for the current system
    this.show = createProgram(gl, FULLSCREEN_VS, SHOW_FS);
    this.params = new Float32Array(MAX_PARAMS);
    this.range = [0, 1, 0, 1];
    this.ax = 0; this.ay = 1;
    this.res = 0;
    this.levels = null;
    this.total = 1;
    this.transient = 0;
    this.dt = 1;
    this.budget = 1.5e6;
    this.base = 1 / 60;
    this.posScale = 1; this.negScale = 1;
    this.active = true;
    this.cache = new Map();
    this.needsReset = true;
    this.dirty = true;
  }

  setResolution(res) {
    res = Math.max(64, Math.min(512, Math.round(res)));
    if (res === this.res) return;
    const gl = this.gl;
    this.res = res;
    this.canvas.width = this.canvas.height = res;
    if (this.levels) {
      for (const lv of this.levels) {
        lv.sets.forEach(set => { set.tex.forEach(t => gl.deleteTexture(t)); gl.deleteFramebuffer(set.fbo); });
        if (lv.pbo) gl.deleteBuffer(lv.pbo);
      }
    }
    const make = (r) => {
      const tex = [0, 1, 2].map(() => createTexture(gl, r, r, gl.RGBA32F, gl.RGBA, gl.FLOAT, gl.NEAREST));
      return { tex, fbo: createFramebuffer(gl, tex) };
    };
    this.levels = [...COARSE.filter(r => r < res), res].map(r => ({ res: r, sets: [make(r), make(r)], done: 0, values: new Float32Array(r * r * 4) }));
    this.shown = null;
    this.read = null;
    this.needsReset = true;
  }

  /** Switches system. The compute shader compiles in the background unless `sync`, which throws on failure. */
  setSystem(sys, info, { sync = false } = {}) {
    const entry = this.programs.request(FULLSCREEN_VS, computeFS(sys));
    if (sync) this.programs.get(entry);
    if (this.entry) this.entry.uses--;
    entry.uses++;
    this.entry = entry;
    this.sys = sys;
    this.sysKey = hash(sys.glsl);
    this.info = info;
    const map = sys.kind === 'map';
    // Flows are integrated with a doubled step here: RK4 stays accurate and the averaging time doubles.
    this.dt = map ? 1 : sys.dt * 2;
    this.transient = map ? 400 : 1200;
    this.total = map ? 2800 : 6000;
    this.stale = true;
    this.needsReset = true;
    // A new system can cost many times more per step: start small until it has been measured.
    this.rate = 0;
    this.budget = Math.min(this.budget, 1.5e6);
  }

  prefetch(sys) {
    const e = this.programs.request(FULLSCREEN_VS, computeFS(sys));
    return () => this.programs.ready(e);
  }

  /** ax, ay are parameter indices; range is [xmin, xmax, ymin, ymax]. */
  setView(ax, ay, range) {
    if (ax === this.ax && ay === this.ay && range.every((v, i) => v === this.range[i])) return;
    this.ax = ax; this.ay = ay;
    this.range = range.slice();
    this.needsReset = true;
  }

  /** Restarts the map only if a parameter that is not on an axis changed. */
  setParams(values) {
    let changed = false;
    for (let i = 0; i < values.length; i++) {
      if (i !== this.ax && i !== this.ay && this.params[i] !== Math.fround(values[i])) changed = true;
      this.params[i] = values[i];
    }
    if (changed) this.needsReset = true;
  }

  /**
   * Steps a level runs. The 64 and 128 levels are previews, replaced within moments, so
   * they average over less time; the levels you keep run the full count.
   */
  totalOf(lv) {
    return lv.res < 256 ? this.transient + Math.round((this.total - this.transient) * 0.4) : this.total;
  }

  /**
   * When a level replaces the one below it on screen. A previews shows once finished; a
   * full level once a third of its averaging is done, when the picture is already close to
   * final, and it keeps sharpening in place from there.
   */
  showAt(lv) {
    return lv.res < 256 ? this.totalOf(lv) : this.transient + Math.round((this.total - this.transient) / 3);
  }

  get progress() {
    if (!this.levels) return 0;
    let done = 0, all = 0;
    for (const lv of this.levels) {
      const px = lv.res * lv.res;
      done += Math.min(lv.done, this.totalOf(lv)) * px;
      all += this.totalOf(lv) * px;
    }
    return done / all;
  }

  key() {
    const p = Array.from(this.params, (v, i) => (i === this.ax || i === this.ay ? 0 : v));
    return [this.sysKey, p.join(','), this.ax, this.ay, this.range.join(','), this.res].join('|');
  }

  /** Exponent from one cell of a level's accumulator, or null while unknown, NaN where the orbit escapes. */
  /** Time the exponent at v[i] was averaged over, matching lambdaOf (previews count as endless: no band). */
  spanOf(v, i) {
    const n = v[i + 1] - this.transient;
    return n > 0 ? n * this.dt : Infinity;
  }

  lambdaOf(v, i) {
    if (v[i + 2] > 0.5) return NaN;
    const n = v[i + 1] - this.transient;
    if (n > 0) return v[i] / (n * this.dt);
    if (v[i + 1] >= PREVIEW_STEPS) return v[i + 3] / (v[i + 1] * this.dt);
    return null;
  }

  /** Exponent at normalised map position (u, v), from the finest level read so far. */
  lambdaAt(u, v) {
    const lv = this.read;
    if (!lv) return null;
    const x = Math.min(lv.res - 1, Math.max(0, Math.floor(u * lv.res)));
    const y = Math.min(lv.res - 1, Math.max(0, Math.floor(v * lv.res)));
    return this.lambdaOf(lv.values, (y * lv.res + x) * 4);
  }

  /**
   * Copies a level's results to the CPU (for the colour scale, the hover readout and the
   * cache) without stalling: into a pixel buffer now, picked up a frame or two later once
   * the GPU has signalled. One copy is in flight at a time; a newer request waits its turn.
   */
  readBack(lv, keep = false) {
    lv.readAt = lv.done;
    const req = { lv, keep, gen: this.gen };
    if (this.reading) { this.nextRead = req; return; }
    this.startRead(req);
  }

  startRead(req) {
    const gl = this.gl, lv = req.lv;
    if (!lv.pbo) {
      lv.pbo = gl.createBuffer();
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, lv.pbo);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, lv.values.byteLength, gl.STREAM_READ);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, lv.sets[0].fbo);
    gl.readBuffer(gl.COLOR_ATTACHMENT2);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, lv.pbo);
    gl.readPixels(0, 0, lv.res, lv.res, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    req.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this.reading = req;
  }

  /** Picks up a finished copy. Returns true if the colours changed. */
  pollRead() {
    const req = this.reading, gl = this.gl;
    if (!req || gl.clientWaitSync(req.sync, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(req.sync);
    this.reading = null;
    let changed = false;
    if (req.gen === this.gen) {
      const lv = req.lv;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, lv.pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, lv.values);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      if (!this.read || this.read.res <= lv.res) this.read = lv;
      this.updateScales(lv.values);
      if (req.keep) this.remember(lv);
      changed = true;
    }
    const next = this.nextRead;
    this.nextRead = null;
    if (next && next.gen === this.gen) this.startRead(next);
    return changed;
  }

  /**
   * Colour scales: the 96th percentile of each sign, measured past the noise band the shader
   * draws neutral, so a few extreme pixels do not flatten the map. Neither scale may fall below
   * a fifth of the other, so a sign that is all small values is not stretched to full colour.
   */
  updateScales(v) {
    const pos = [], neg = [];
    let esc = 0, seen = 0;
    const stride = 4 * Math.max(1, Math.floor(v.length / 4 / 20000));
    for (let i = 0; i < v.length; i += stride) {
      const l = this.lambdaOf(v, i);
      if (l !== null) { seen++; if (isNaN(l)) esc++; }
      if (l === null || !isFinite(l)) continue;
      const band = 1 / this.spanOf(v, i), m = Math.abs(l) - band;
      if (m <= 0) continue;
      if (l > 0) pos.push(m); else neg.push(m);
    }
    const pct = (arr) => {
      if (arr.length < 8) return 0;
      arr.sort((a, b) => a - b);
      return arr[Math.floor(arr.length * 0.96)];
    };
    this.escapes = seen ? esc / seen : 0;
    let p = pct(pos), q = pct(neg);
    p = Math.max(p, 0.2 * q); q = Math.max(q, 0.2 * p);
    this.posScale = p > 0 ? p : 1;
    this.negScale = q > 0 ? q : this.posScale;
  }

  reset() {
    this.needsReset = false;
    for (const lv of this.levels) { lv.done = 0; lv.readAt = 0; }
    this.computing = 0;
    this.read = null;
    this.escapes = 0;
    this.fresh = true;
    this.gen = (this.gen || 0) + 1;
    this.nextRead = null;
    this.cacheKey = this.key();
    const hit = this.cache.get(this.cacheKey);
    if (hit) {
      // Seen before: show the finished map straight away.
      const top = this.levels[hit.level];
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, top.sets[0].tex[2]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, top.res, top.res, gl.RGBA, gl.FLOAT, hit.values);
      top.values.set(hit.values);
      for (const lv of this.levels) lv.done = this.totalOf(lv);
      this.computing = this.levels.length;
      this.shown = top;
      this.read = top;
      this.posScale = hit.pos; this.negScale = hit.neg;
      this.cache.delete(this.cacheKey);
      this.cache.set(this.cacheKey, hit);
      this.stale = false;
    }
    this.dirty = true;
  }

  /** Grows the per-frame work while frames stay at the display's pace, and cuts it when they slow. */
  adapt(frameDt) {
    // The first frame after a switch carries the switch itself, and a hidden tab's frames say nothing.
    if (this.fresh || document.hidden || !(frameDt > 0)) { this.fresh = false; return; }
    this.base = Math.min(Math.max(frameDt, 1 / 250), this.base * 1.0005);
    this.readTimer();
    if (this.rate > 0) {
      // Use the GPU time the picture leaves free, keeping a margin; a third of a frame if
      // the picture's cost is unknown. Back off while frames are already late.
      const frameMs = this.base * 1000;
      const free = this.otherMs > 0 ? frameMs * 0.88 - this.otherMs - 1.5 : frameMs * 0.35;
      const late = frameDt > this.base * 1.35 ? 0.5 : 1;
      this.budget = Math.max(MIN_BUDGET, Math.min(MAX_BUDGET, this.rate * Math.max(frameMs * 0.2, free) * late));
      return;
    }
    if (frameDt < this.base * 1.15) this.budget = Math.min(MAX_BUDGET, this.budget * 1.2);
    else if (frameDt > this.base * 2.5) this.budget = Math.max(MIN_BUDGET, this.budget * 0.5);
    else if (frameDt > this.base * 1.35) this.budget = Math.max(MIN_BUDGET, this.budget * 0.75);
  }

  readTimer() {
    const q = this.query, gl = this.gl;
    if (!q || !gl.getQueryParameter(q.q, gl.QUERY_RESULT_AVAILABLE)) return;
    const disjoint = gl.getParameter(this.timer.GPU_DISJOINT_EXT);
    const ms = gl.getQueryParameter(q.q, gl.QUERY_RESULT) / 1e6;
    this.query = null;
    gl.deleteQuery(q.q);
    if (disjoint || !(ms > 0.05) || q.sys !== this.sys) return;
    const rate = q.work / ms;
    this.rate = this.rate > 0 ? this.rate * 0.5 + rate * 0.5 : rate;
  }

  pass(lv, steps) {
    const gl = this.gl;
    const [src, dst] = lv.sets;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, lv.res, lv.res);
    const c = this.compute;
    gl.useProgram(c.program);
    bindTexture(gl, 0, src.tex[0], c.u.uS);
    bindTexture(gl, 1, src.tex[1], c.u.uD);
    bindTexture(gl, 2, src.tex[2], c.u.uA);
    gl.uniform1fv(c.u.uP, this.params);
    gl.uniform2f(c.u.uRes, lv.res, lv.res);
    gl.uniform4fv(c.u.uRange, this.range);
    gl.uniform1i(c.u.uAx, this.ax);
    gl.uniform1i(c.u.uAy, this.ay);
    gl.uniform1i(c.u.uSteps, steps);
    gl.uniform1i(c.u.uReset, lv.done === 0 ? 1 : 0);
    gl.uniform1f(c.u.uD0, this.info.stateRadius * 1e-3);
    gl.uniform1f(c.u.uDt, this.dt);
    gl.uniform1f(c.u.uBig, Math.max(1e3, this.info.stateRadius * 1e3));
    gl.uniform1f(c.u.uTransient, this.transient);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    lv.sets = [dst, src];
    lv.done += steps;
  }

  work(frameDt) {
    this.adapt(frameDt);
    // The coarsest level is what you see first and it is tiny: let it finish in about 20 frames whatever the budget.
    const floor = this.computing === 0 ? this.levels[0].res ** 2 * 300 : 0;
    let budget = Math.max(this.budget, floor), draws = 0, work = 0;
    const gl = this.gl;
    const timing = this.timer && !this.query ? { q: gl.createQuery(), sys: this.sys } : null;
    if (timing) gl.beginQuery(this.timer.TIME_ELAPSED_EXT, timing.q);
    while (this.computing < this.levels.length && draws < 32) {
      const lv = this.levels[this.computing];
      const px = lv.res * lv.res;
      if (draws > 0 && budget < px) break;
      const steps = Math.max(1, Math.min(96, this.totalOf(lv) - lv.done, Math.floor(budget / px)));
      this.pass(lv, steps);
      budget -= steps * px;
      work += steps * px;
      draws++;
      if (this.shown !== lv && lv.done >= this.showAt(lv) && lv.done < this.totalOf(lv)) {
        this.shown = lv;
        this.stale = false;
        this.readBack(lv);
      }
      if (lv.done >= this.totalOf(lv)) {
        this.shown = lv;
        this.stale = false;
        this.computing++;
        const last = this.computing === this.levels.length || this.tooSlow();
        if (last) this.computing = this.levels.length;
        this.readBack(lv, last);
      }
    }
    if (timing) {
      gl.endQuery(this.timer.TIME_ELAPSED_EXT);
      timing.work = work;
      this.query = timing;
    }
    // The coarsest level is shown while it is still running; read it now and then for the colour scale.
    const first = this.levels[0];
    if (this.computing === 0 && first.done >= PREVIEW_STEPS) {
      this.shown = first;
      this.stale = false;
      if (!first.readAt || first.done - first.readAt >= Math.max(48, first.readAt * 0.5)) this.readBack(first);
    }
  }

  /**
   * Whether the next level would take too long at the measured speed (a heavy system on a
   * modest GPU). Then the finished level below it, drawn smoothly scaled up, is the map.
   */
  tooSlow() {
    const next = this.levels[this.computing];
    if (!next || this.rate <= 0) return false;
    const frames = (this.showAt(next) * next.res * next.res) / Math.max(this.budget, MIN_BUDGET);
    return frames * this.base > 10;
  }

  remember(lv) {
    this.cache.set(this.cacheKey, { level: this.levels.indexOf(lv), values: lv.values.slice(), pos: this.posScale, neg: this.negScale });
    while (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value);
  }

  /** Advances the computation if there is work left and redraws. Returns true if anything changed. */
  tick(frameDt) {
    if (!this.active || !this.sys || !this.levels) return false;
    if (this.needsReset) this.reset();
    if (this.pollRead()) this.dirty = true;
    const working = this.computing < this.levels.length;
    if (working) {
      if (!this.programs.ready(this.entry)) {
        if (!this.dirty) return false;
      } else {
        try {
          this.compute = this.programs.get(this.entry);
          this.work(frameDt);
        } catch (err) {
          this.active = false;
          return false;
        }
      }
    } else if (!this.dirty) {
      return false;
    }
    this.draw();
    return true;
  }

  draw() {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.res, this.res);
    const lv = this.shown;
    if (!lv) {
      gl.clearColor(0.035, 0.035, 0.042, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    } else {
      gl.useProgram(this.show.program);
      bindTexture(gl, 0, lv.sets[0].tex[2], this.show.u.uA);
      gl.uniform2f(this.show.u.uRes, this.res, this.res);
      gl.uniform1f(this.show.u.uLevelRes, lv.res);
      gl.uniform1f(this.show.u.uTransient, this.transient);
      gl.uniform1f(this.show.u.uUnit, this.dt);
      gl.uniform1f(this.show.u.uPos, this.posScale);
      gl.uniform1f(this.show.u.uNeg, this.negScale);
      // The first moments show a rough, short-time estimate: draw it subdued, so it reads as
      // loading rather than as noisy data, until the first real level is done.
      const preview = lv === this.levels[0] && lv.done < this.totalOf(lv);
      gl.uniform1f(this.show.u.uDim, this.stale ? 1 : preview ? 0.55 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    this.dirty = false;
  }
}
