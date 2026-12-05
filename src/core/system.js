/**
 * A dynamical system built from a plain definition:
 *
 *   {
 *     id, name, kind: 'ode' | 'map',
 *     vars:   ['x', 'y', 'z'],            // 2 to 4 state variables
 *     eqs:    ['σ(y - x)', ...],           // one per variable: derivative (ode) or next value (map)
 *     init:   ['0.1', '0', '0'],           // expressions, may reference parameters
 *     view:   ['x', 'y', 'z'],             // optional 2 or 3 expressions: what is drawn and heard
 *     wrap:   [0, 0, 6.283],               // optional period per variable (angles)
 *     params: { σ: { value, min, max } },  // any identifier not listed is added automatically
 *     dt, rate                              // integration step and sim-time per second (ode)
 *   }
 *
 * buildSystem() compiles it for the CPU and emits the GLSL used by the GPU passes.
 * This module has no DOM dependencies so the audio worklet can import it.
 */

import { parse, identifiers, compile, toGLSL, toText } from './expr.js';

export const MAX_PARAMS = 16;
const SWIZZLE = ['s.x', 's.y', 's.z', 's.w'];

export function buildSystem(def) {
  const vars = def.vars.slice();
  const n = vars.length;
  if (n < 2 || n > 4) throw new Error('A system needs 2 to 4 variables');
  if (def.eqs.length !== n) throw new Error('One equation per variable is required');
  const kind = def.kind === 'map' ? 'map' : 'ode';

  const parseAll = (list, what) => list.map((src, i) => {
    try { return parse(String(src)); } catch (e) {
      throw Object.assign(new Error(e.message), { where: what, index: i });
    }
  });

  const eqAst = parseAll(def.eqs, 'eq');
  const initSrc = def.init && def.init.length === n ? def.init : vars.map(() => '0.1');
  const initAst = parseAll(initSrc, 'init');
  const viewSrc = def.view && def.view.length >= 2 ? def.view : vars.slice(0, 3);
  const viewAst = parseAll(viewSrc, 'view');
  // A two-coordinate map is lifted into 3D by its own next value, (x, y, x'), so that
  // every picture can be turned the same way.
  if (viewAst.length === 2 && kind === 'map') viewAst.push(eqAst[0]);
  const viewDim = viewAst.length >= 3 ? 3 : 2;

  // Parameters: declared ones first (stable order), then any free identifier.
  const declared = def.params || {};
  const paramNames = Object.keys(declared);
  const free = new Set();
  [...eqAst, ...viewAst].forEach(a => identifiers(a, free));
  const initIds = new Set();
  initAst.forEach(a => identifiers(a, initIds));
  for (const name of initIds) {
    if (vars.includes(name)) throw new Error(`Initial values cannot use the variable "${name}"`);
    free.add(name);
  }
  for (const name of free) {
    if (!vars.includes(name) && !paramNames.includes(name)) paramNames.push(name);
  }
  if (paramNames.length > MAX_PARAMS) throw new Error(`At most ${MAX_PARAMS} parameters are supported`);

  const params = {};
  for (const name of paramNames) {
    const d = declared[name] || {};
    const value = Number.isFinite(d.value) ? d.value : 1;
    const span = Math.max(1, Math.abs(value));
    params[name] = {
      value,
      min: Number.isFinite(d.min) ? d.min : Math.min(-3, value - 2 * span),
      max: Number.isFinite(d.max) ? d.max : Math.max(3, value + 2 * span),
      label: d.label || ''
    };
  }
  const initParams = new Set([...initIds]);

  const resolveJS = (name) => {
    const vi = vars.indexOf(name);
    if (vi >= 0) return { kind: 's', i: vi };
    return { kind: 'p', i: paramNames.indexOf(name) };
  };
  const resolveGL = (name) => {
    const vi = vars.indexOf(name);
    if (vi >= 0) return SWIZZLE[vi];
    return `P[${paramNames.indexOf(name)}]`;
  };

  const fJS = eqAst.map(a => compile(a, resolveJS));
  const initJS = initAst.map(a => compile(a, resolveJS));
  const viewJS = viewAst.map(a => compile(a, resolveJS));
  const wrap = vars.map((_, i) => (def.wrap && def.wrap[i]) || 0);
  const dt = kind === 'ode' ? (def.dt || 0.01) : 1;

  // CPU stepping (scratch arrays are per-system; not re-entrant, which is fine here).
  const k1 = new Float64Array(n), k2 = new Float64Array(n), k3 = new Float64Array(n), k4 = new Float64Array(n);
  const tmp = new Float64Array(n);

  function f(s, p, out) {
    for (let i = 0; i < n; i++) out[i] = fJS[i](s, p);
  }

  function applyWrap(s) {
    for (let i = 0; i < n; i++) {
      const w = wrap[i];
      if (w) s[i] -= w * Math.floor(s[i] / w + 0.5);
    }
  }

  /** Advances `s` in place by one step (RK4 with step h for flows, one iteration for maps). */
  function step(s, p, h = dt, doWrap = true) {
    if (kind === 'map') {
      f(s, p, k1);
      for (let i = 0; i < n; i++) s[i] = k1[i];
    } else {
      f(s, p, k1);
      for (let i = 0; i < n; i++) tmp[i] = s[i] + 0.5 * h * k1[i];
      f(tmp, p, k2);
      for (let i = 0; i < n; i++) tmp[i] = s[i] + 0.5 * h * k2[i];
      f(tmp, p, k3);
      for (let i = 0; i < n; i++) tmp[i] = s[i] + h * k3[i];
      f(tmp, p, k4);
      for (let i = 0; i < n; i++) s[i] += (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
    }
    if (doWrap) applyWrap(s);
  }

  function init(p, out = new Float64Array(n)) {
    for (let i = 0; i < n; i++) out[i] = initJS[i](out, p);
    return out;
  }

  function view(s, p, out) {
    out[0] = viewJS[0](s, p);
    out[1] = viewJS[1](s, p);
    out[2] = viewDim === 3 ? viewJS[2](s, p) : 0;
    return out;
  }

  // GLSL
  const pad = (list, fill) => { const a = list.slice(); while (a.length < 4) a.push(fill); return a; };
  const glF = pad(eqAst.map(a => toGLSL(a, resolveGL)), '0.0');
  const glInit = pad(initAst.map(a => toGLSL(a, resolveGL)), '0.0');
  const glView = [0, 1, 2].map(i => (viewAst[i] ? toGLSL(viewAst[i], resolveGL) : '0.0'));
  const wrapLines = wrap.map((w, i) => {
    if (!w) return '';
    const c = SWIZZLE[i], wv = w.toPrecision(9);
    return `  ${c} -= ${wv} * floor(${c} / ${wv} + 0.5);\n`;
  }).join('');
  const mask = `vec4(${pad(vars.map(() => '1.0'), '0.0').join(', ')})`;

  const glsl = `
float P[${MAX_PARAMS}];
const vec4 MASK = ${mask};
vec4 F(vec4 s) {
  return vec4(${glF.join(',\n              ')});
}
vec4 INIT() {
  return vec4(${glInit.join(', ')});
}
vec3 VIEW(vec4 s) {
  return vec3(${glView.join(', ')});
}
vec4 WRAP(vec4 s) {
${wrapLines}  return s;
}
vec4 STEP_RAW(vec4 s, float h) {
${kind === 'map' ? '  return F(s);' : `  vec4 k1 = F(s);
  vec4 k2 = F(s + 0.5 * h * k1);
  vec4 k3 = F(s + 0.5 * h * k2);
  vec4 k4 = F(s + h * k3);
  return s + (h / 6.0) * (k1 + 2.0 * k2 + 2.0 * k3 + k4);`}
}
float SPEED(vec4 s) {
  return ${kind === 'map' ? 'length((F(s) - s) * MASK)' : 'length(F(s) * MASK)'};
}
`;

  const sys = {
    def, id: def.id || 'custom', name: def.name || 'Untitled system', kind,
    vars, n, paramNames, params, initParams, viewDim, wrap, dt,
    rate: def.rate || 1,
    f, step, init, view, applyWrap, glsl,
    text: {
      eqs: eqAst.map(a => toText(a)),
      init: initAst.map(a => toText(a)),
      view: def.view ? viewAst.map(a => toText(a)) : null
    },
    /** Parameter values as a plain array in paramNames order. */
    values(overrides = {}) {
      return paramNames.map(name => (name in overrides ? overrides[name] : params[name].value));
    }
  };
  return sys;
}

const isBad = (s, limit) => {
  for (let i = 0; i < s.length; i++) if (!(Math.abs(s[i]) < limit)) return true;
  return false;
};

/**
 * Runs one trajectory on the CPU to measure what the renderer and the audio need:
 * the bounding sphere of the drawn coordinates, the state-space extent, a typical
 * speed (for colour), and the dominant oscillation frequency (for pitch).
 */
export function analyze(sys, p, { transient = 3000, samples = 24000, ms = 0 } = {}) {
  // With `ms`, stop sampling early once that much time has passed (at least 200 samples are kept).
  const deadline = ms > 0 ? performance.now() + ms : 0;
  const s = sys.init(p);
  const v = [0, 0, 0];
  const LIMIT = 1e7;
  for (let i = 0; i < transient; i++) {
    sys.step(s, p);
    if (isBad(s, LIMIT)) return fallback(sys, true);
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const sLo = new Float64Array(sys.n).fill(Infinity), sHi = new Float64Array(sys.n).fill(-Infinity);
  const trace = new Float32Array(samples);
  const d = new Float64Array(sys.n), prev = new Float64Array(sys.n);
  let speedSum = 0;
  for (let i = 0; i < samples; i++) {
    prev.set(s);
    if (sys.kind === 'ode') {
      sys.f(s, p, d);
      let q = 0;
      for (let k = 0; k < sys.n; k++) q += d[k] * d[k];
      speedSum += Math.sqrt(q);
    }
    sys.step(s, p);
    if (isBad(s, LIMIT)) return fallback(sys, true);
    if (sys.kind === 'map') {
      let q = 0;
      for (let k = 0; k < sys.n; k++) q += (s[k] - prev[k]) ** 2;
      speedSum += Math.sqrt(q);
    }
    sys.view(s, p, v);
    for (let k = 0; k < 3; k++) { if (v[k] < lo[k]) lo[k] = v[k]; if (v[k] > hi[k]) hi[k] = v[k]; }
    for (let k = 0; k < sys.n; k++) { if (s[k] < sLo[k]) sLo[k] = s[k]; if (s[k] > sHi[k]) sHi[k] = s[k]; }
    trace[i] = v[0];
    if (deadline && (i & 127) === 127 && i >= 200 && performance.now() > deadline) { samples = i + 1; break; }
  }
  const center = [0, 1, 2].map(k => (lo[k] + hi[k]) / 2);
  let radius = 0.5 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const floor = 0.05 * Math.max(1, Math.hypot(...center));
  const collapsed = radius < floor * 0.02;
  if (radius < floor) radius = floor * 4;

  let stateRadius = 0;
  for (let k = 0; k < sys.n; k++) stateRadius = Math.max(stateRadius, Math.abs(sLo[k]), Math.abs(sHi[k]));
  stateRadius = Math.max(stateRadius, 1e-3);

  // Dominant frequency from upward mean-crossings of the first drawn coordinate.
  let crossings = 0;
  const mean = center[0];
  for (let i = 1; i < samples; i++) if (trace[i - 1] < mean && trace[i] >= mean) crossings++;
  const freq = crossings / (samples * sys.dt); // cycles per unit time (flows) or per iteration (maps)

  return {
    center, radius, stateRadius, collapsed, escaped: false,
    // Extent of each drawn coordinate; the sound maps pitch across it.
    span: [0, 1, 2].map(k => [lo[k], hi[k]]),
    speed: Math.max(speedSum / samples, 1e-9),
    freq
  };
}

function fallback(sys, escaped) {
  return { center: [0, 0, 0], radius: 2, stateRadius: 1, collapsed: false, escaped, speed: 1, freq: 0, span: [[-1, 1], [-1, 1], [-1, 1]] };
}

/**
 * Where to frame the picture for parameters `p`: analyze() there, but if the orbit
 * escapes or collapses to a point, frame it from the system's default parameters.
 * `escapes` says whether the orbit escaped at `p` itself.
 */
export function frameInfo(sys, p, opts) {
  let info = analyze(sys, p, opts);
  const escapes = info.escaped;
  if (info.escaped || info.collapsed) {
    const fallback = analyze(sys, sys.values(), opts);
    if (!fallback.escaped) info = fallback;
  }
  return { ...info, escapes };
}

/** The parts of a definition the maths needs, as plain data (safe to post to a worker). */
export function computeDef(def) {
  const params = {};
  for (const [n, m] of Object.entries(def.params || {})) params[n] = { value: m.value, min: m.min, max: m.max };
  const { kind, vars, eqs, init, view, wrap, dt, rate } = def;
  return JSON.parse(JSON.stringify({ kind, vars, eqs, init, view, wrap, dt, rate, params }));
}
