/**
 * ChaosVision: application wiring.
 *
 * One system definition (core/) feeds three consumers: the particle renderer, the
 * Lyapunov atlas (gpu/), and the audio worklet (audio/). This file owns the state
 * they share (which system, which parameter values, which map axes) and the UI.
 */

import { buildSystem, frameInfo, computeDef } from './core/system.js';
import { parse, toMathML, mathName, identifiers, primeNames, PRIME, PRIME_MO, FN } from './core/expr.js';
import { classify } from './core/lyapunov.js';
import { Compute } from './core/compute.js';
import { CATALOG, TEMPLATES, findSystem } from './core/catalog.js';
import { Renderer } from './gpu/renderer.js';
import { Atlas } from './gpu/atlas.js';
import { AudioEngine } from './audio/engine.js';
import { Camera } from './ui/camera.js';
import { h, fmt, createScrub, splitTopLevel } from './ui/dom.js';
import { REGIME_RAMPS, REGIME_POSITION } from './ui/themes.js';
import { CommandPalette } from './ui/commands.js';
import { encodeState, decodeState } from './ui/share.js';

const $ = (sel) => document.querySelector(sel);
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const lerp = (a, b, t) => a + (b - a) * t;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
// A first look at a new system, short enough to take a few milliseconds; the worker refines it.
const QUICK = { transient: 300, samples: 1500, ms: 4 };
const ESCAPE_NOTE = 'From this starting point the orbit escapes to infinity.';

/** A small least-recently-used cache on a Map. */
function remember(map, key, value, max = 96) {
  map.delete(key);
  map.set(key, value);
  while (map.size > max) map.delete(map.keys().next().value);
}

class App {
  constructor() {
    this.stage = $('#stage');
    try {
      this.renderer = new Renderer(this.stage);
      this.atlas = new Atlas($('#atlas-canvas'));
    } catch (err) {
      this.fatal(err);
      return;
    }
    this.camera = new Camera(this.stage);
    this.audio = new AudioEngine((trace, notes) => this.renderer.setRibbon(trace, trace ? trace.length / 3 : 0, notes));
    this.compute = new Compute();
    this.frameCache = new Map();
    this.lyapCache = new Map();
    this.prefetched = new Set();
    this.paramVersion = 0;
    this.renderer.onError = () => this.setNotice('The graphics card rejected this system.', true);

    this.values = {};
    this.axes = [];
    this.range = [0, 1, 0, 1];
    this.scrubs = {};
    this.regime = 1;
    this.regimeTarget = 1;
    this.renderer.setRamps(REGIME_RAMPS);
    this.speed = 1;
    this.paused = false;
    this.editing = false;

    this.watchLayout();
    this.buildChrome();
    this.bindAtlas();
    this.bindKeys();

    const shared = decodeState(location.hash);
    if (!shared || !this.loadShared(shared)) this.load(findSystem('lorenz'));

    window.addEventListener('hashchange', () => {
      if (location.hash === this.lastHash) return;
      const s = decodeState(location.hash);
      if (s) this.loadShared(s);
    });
    new ResizeObserver(() => this.renderer.resize()).observe(this.stage);
    new ResizeObserver(() => this.fitAtlas()).observe($('#atlas-view'));
    let eqWidth = 0;
    new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width);
      if (w !== eqWidth) { eqWidth = w; if (!this.editing) this.fitEquations(); }
    }).observe($('#eq-body'));
    this.fitAtlas(); // size the map now; the observer can lag behind the first frames

    this.lastTime = performance.now();
    this.fps = { frames: 0, since: this.lastTime };
    requestAnimationFrame((t) => this.frame(t));
  }

  /**
   * One switch for the layout, shared by the stylesheet and the camera: phones (and small
   * windows) get the compact layout, with the controls as a sheet; `landscape` puts that
   * sheet at the side.
   */
  watchLayout() {
    const compact = matchMedia('(max-width: 700px), (max-height: 520px) and (max-width: 1000px)');
    const landscape = matchMedia('(orientation: landscape)');
    const apply = () => {
      document.body.classList.toggle('compact', compact.matches);
      document.body.classList.toggle('landscape', landscape.matches);
      // Phones have a share sheet: offer it, so a link goes straight to a message or a post.
      $('#btn-link').textContent = this.canShare() ? 'Share' : compact.matches ? 'Link' : 'Copy link';
      // On wide screens the corner button only ever reopens the panel.
      if (!compact.matches) $('#panel-toggle').textContent = 'Controls';
      else $('#panel-toggle').textContent = document.body.classList.contains('panel-open') ? 'Close' : 'Controls';
      if (this.camera) this.camera.changed();
    };
    compact.addEventListener('change', apply);
    landscape.addEventListener('change', apply);
    apply();
  }

  canShare() {
    return !!navigator.share && matchMedia('(pointer: coarse)').matches;
  }

  fatal(err) {
    const reason = err.code === 'no-webgl2'
      ? 'This browser does not provide WebGL2, which ChaosVision needs to draw.'
      : err.code === 'no-float'
        ? 'This device cannot render to floating-point textures, which ChaosVision needs.'
        : `ChaosVision could not start: ${err.message}`;
    document.body.classList.add('failed');
    $('#fatal').hidden = false;
    $('#fatal p').textContent = reason;
  }

  // ------------------------------------------------------------------ systems

  loadShared(shared) {
    const def = shared.custom || findSystem(shared.id);
    if (!def) return false;
    try {
      this.load(def, { values: shared.values, axes: shared.axes });
      return true;
    } catch (_) {
      return false;
    }
  }

  /**
   * Makes `def` the active system. Throws (leaving the current system running) if the
   * equations do not parse or the GPU rejects the generated shader.
   */
  load(def, opts = {}) {
    const sys = buildSystem(def);
    const values = {};
    sys.paramNames.forEach((name, i) => {
      let v = sys.params[name].value;
      const given = Array.isArray(opts.values) ? opts.values[i] : opts.values && opts.values[name];
      if (Number.isFinite(given)) v = given;
      values[name] = v;
    });
    const arr = sys.paramNames.map(n => values[n]);
    const cdef = computeDef(def);
    const frameKey = JSON.stringify([cdef, arr]);

    // Frame the picture from the current parameters (falling back to the defaults if the orbit
    // escapes there). Seen before: use the full analysis. Otherwise take a quick look now and
    // let the worker refine it, so the switch itself costs only milliseconds.
    const known = this.frameCache.get(frameKey);
    let info = known || frameInfo(sys, arr, QUICK);
    info = { ...info, center: info.center.slice() };

    // Systems with no single attractor (a whole phase space is shown) give a fixed frame.
    if (def.frame) info = { ...info, center: def.frame.center.slice(), radius: def.frame.radius };

    // An edit must fail here, synchronously, if the GPU rejects it; a catalogue switch compiles in the background.
    const sync = !!opts.fromEdit;
    this.renderer.setSystem(sys, info, { sync });
    this.atlas.setSystem(sys, info, { sync });

    const viewChanged = !this.sys || this.sys.viewDim !== sys.viewDim || !opts.fromEdit;
    this.def = def;
    this.sys = sys;
    this.cdef = cdef;
    this.info = info;
    this.paramVersion++;
    clearTimeout(this.settleTimer);
    this.fitTarget = null;
    this.fitMoving = false;
    this.baseRadius = info.radius;
    this.values = values;
    // Maps are seen from above, tilted, so the familiar flat figure reads first and its depth second.
    const home = def.camera || (sys.kind === 'map' ? { yaw: 0.3, pitch: 1.15 } : null);
    if (viewChanged) this.camera.reset(sys.viewDim === 3, home);
    if (!opts.fromEdit) {
      this.editing = false;
      this.renderer.reseed(def.seed || 'scatter');
    }
    this.audio.setSystem(this.plainDef(), arr, info);

    this.renderIdentity();
    if (!opts.fromEdit) this.renderEquations();
    this.renderParams();
    this.setAxes(...this.chooseAxes(opts.axes || (opts.fromEdit ? this.axes : null)));
    this.pushParams();
    this.setNotice(info.escapes ? ESCAPE_NOTE : '');
    if (!known) this.refineFrame(sys, arr, frameKey);
    this.scheduleLyapunov(true);
    this.schedulePrefetch();
    this.scheduleURL();
  }

  /** Replaces the quick first look at a system with the worker's full analysis, easing to it. */
  refineFrame(sys, arr, key) {
    const version = this.paramVersion;
    this.compute.frame('load', this.cdef, arr).then((full) => {
      if (!full) return;
      remember(this.frameCache, key, full);
      if (this.sys !== sys) return;
      if (this.paramVersion === version && !this.editing) this.setNotice(full.escapes ? ESCAPE_NOTE : '');
      if (this.def.frame) {
        this.info.span = full.span;
        this.info.speed = full.speed;
        this.info.stateRadius = Math.max(this.info.stateRadius, full.stateRadius);
        this.audio.setInfo(this.info);
        return;
      }
      this.baseRadius = full.radius;
      if (this.paramVersion !== version) return; // the parameters have moved on; settle() will frame them
      this.fitTarget = { ...full, center: full.center.slice() };
      this.fitMoving = true;
    });
  }

  /**
   * After a switch has settled, work out the neighbouring systems ahead of time: their
   * shaders (when the browser compiles in the background) and, once per visit, the
   * framing and verdict of every catalogue system at its defaults.
   */
  schedulePrefetch() {
    clearTimeout(this.prefetchTimer);
    this.prefetchTimer = setTimeout(() => {
      const i = CATALOG.findIndex(d => d.id === this.def.id);
      if (i >= 0 && this.renderer.parallelCompile) {
        for (const d of [1, -1]) this.prefetchShaders(CATALOG[(i + d + CATALOG.length) % CATALOG.length]);
      }
      const order = CATALOG.map((def, k) => [def, i < 0 ? k : Math.min(Math.abs(k - i), CATALOG.length - Math.abs(k - i))])
        .sort((a, b) => a[1] - b[1]).map(([def]) => def);
      this.precompileAll(order);
      for (const def of order) {
        if (this.prefetched.has(def.id)) continue;
        this.prefetched.add(def.id);
        const sys = buildSystem(def);
        const cdef = computeDef(def), arr = sys.values();
        const key = JSON.stringify([cdef, arr]);
        if (!this.frameCache.has(key)) {
          this.compute.prefetch({ op: 'frame', def: cdef, values: arr, opts: undefined })
            .then(r => { if (r && !this.frameCache.has(key)) remember(this.frameCache, key, r); });
        }
        if (!this.lyapCache.has(key)) {
          this.compute.prefetch({ op: 'lyapunov', def: cdef, values: arr, opts: this.lyapOpts(sys) })
            .then(r => { if (r && !this.lyapCache.has(key)) remember(this.lyapCache, key, r); });
        }
      }
    }, 400);
  }

  prefetchShaders(def) {
    if (!def || !this.renderer.parallelCompile) return () => true;
    try {
      const sys = buildSystem(def);
      const a = this.renderer.prefetch(sys), b = this.atlas.prefetch(sys);
      return () => a() && b();
    } catch (_) {
      return () => true; // a bad definition simply is not prefetched
    }
  }

  /** Once per visit, compiles every catalogue system's shaders in the background, one at a time. */
  precompileAll(order) {
    if (this.precompiling || !this.renderer.parallelCompile) return;
    this.precompiling = true;
    const queue = order.slice();
    const next = () => {
      const def = queue.shift();
      if (!def) return;
      const ready = this.prefetchShaders(def);
      const wait = () => (ready() ? setTimeout(next, 30) : setTimeout(wait, 50));
      wait();
    };
    next();
  }

  /** The definition with current ranges, safe to post to the worklet or put in a URL. */
  plainDef() {
    const params = {};
    for (const n of this.sys.paramNames) {
      const m = this.sys.params[n];
      params[n] = { value: m.value, min: m.min, max: m.max };
    }
    const { id, name, kind, vars, eqs, init, view, wrap, seed, voice, dt, rate } = this.def;
    return JSON.parse(JSON.stringify({ id, name, kind, vars, eqs, init, view, wrap, seed, voice, dt, rate, params }));
  }

  chooseAxes(preferred) {
    const names = this.sys.paramNames;
    const ok = (pair) => pair && pair.length === 2 && pair[0] !== pair[1] && pair.every(n => names.includes(n));
    if (ok(preferred)) return preferred;
    if (ok(this.def.atlas)) return this.def.atlas;
    return names.length >= 2 ? [names[0], names[1]] : [names[0] || null, null];
  }

  paramArray() {
    return this.sys.paramNames.map(n => this.values[n]);
  }

  pushParams(restart = false) {
    this.paramVersion++;
    const arr = this.paramArray();
    this.renderer.setParams(arr);
    this.atlas.setParams(arr);
    this.audio.setParams(arr, restart);
  }

  /** Changes one or more parameter values and tells everything that depends on them. */
  setValues(changes) {
    let restart = false;
    for (const [name, v] of Object.entries(changes)) {
      if (this.values[name] === v) continue;
      this.values[name] = v;
      if (this.sys.initParams.has(name)) restart = true;
      const scrub = this.scrubs[name];
      if (scrub && scrub.state.value !== v) scrub.set(v);
    }
    if (restart) this.renderer.reseed(this.def.seed || 'scatter');
    this.pushParams(restart);
    this.placeCrosshair();
    this.regimeFromMap();
    this.scheduleFit();
    this.scheduleSettle();
    this.scheduleLyapunov();
    this.scheduleURL();
  }

  // ------------------------------------------------------------------ left panel

  renderIdentity() {
    const { def } = this;
    $('#system-name').textContent = def.name;
    $('#m-system-name').textContent = def.name;
    $('#system-credit').textContent = def.credit || '';
    $('#system-blurb').textContent = def.blurb ||
      (def.id === 'custom' ? 'Your own system. Any name in an equation that is not a variable becomes a parameter.' : '');
    document.title = `${def.name} · ChaosVision`;
  }

  /** Steps to the next or previous built-in system. */
  stepSystem(dir) {
    const i = CATALOG.findIndex(d => d.id === this.def.id);
    const next = i < 0 ? 0 : (i + dir + CATALOG.length) % CATALOG.length;
    this.load(CATALOG[next]);
  }

  lhs(v) {
    return this.sys.kind === 'ode' ? `d${v}/dt` : `${v}′`;
  }

  /** Shrink any equation wider than its column, so it reads whole instead of scrolling. */
  fitEquations() {
    for (const m of document.querySelectorAll('#eq-body .eq-rhs math')) {
      m.style.fontSize = '';
      const room = m.parentElement.clientWidth;
      const need = m.getBoundingClientRect().width;
      if (!room || need <= room) continue;
      const base = parseFloat(getComputedStyle(m).fontSize);
      m.style.fontSize = `${Math.max(11, Math.floor(base * room / need * 10) / 10)}px`;
    }
  }

  renderEquations() {
    const { sys, def } = this;
    const body = $('#eq-body');
    body.replaceChildren();
    $('#edit-btn').textContent = this.editing ? 'Done editing' : 'Edit the equations';
    $('#edit-btn').setAttribute('aria-pressed', this.editing);

    if (!this.editing) {
      // Typeset with MathML where the text parses as an expression; plain text otherwise.
      const shown = def.shown || def.eqs;
      const cell = (cls, src) => {
        const el = h('span', { class: cls });
        const m = this.math(src);
        if (m) el.innerHTML = m; else el.textContent = src;
        return el;
      };
      const row = (lhsHTML, rhs, cls = 'eq') => {
        const l = h('span', { class: 'eq-lhs' });
        l.innerHTML = lhsHTML;
        return h('div', { class: cls }, l, h('span', { class: 'eq-eq', text: '=' }), rhs);
      };
      sys.vars.forEach((v, i) => {
        const name = mathName(v);
        const lhs = sys.kind === 'ode'
          ? `<math><mfrac><mrow><mi>d</mi>${name}</mrow><mrow><mi>d</mi><mi>t</mi></mrow></mfrac></math>`
          : `<math>${name}${PRIME_MO}</math>`;
        body.append(row(lhs, cell('eq-rhs', shown[i])));
      });
      // Extra lines: definitions such as "Δ = θ1 − θ2" are typeset; prose stays prose.
      for (const extra of (def.shown || []).slice(sys.n)) {
        const parts = splitTopLevel(extra).map(p => p.split('='));
        const defs = parts.every(p => p.length === 2 && this.math(p[0]) && this.math(p[1]));
        const tex = (src) => toMathML(parse(this.texSource(src)));
        if (defs) {
          const note = h('div', { class: 'eq-note eq-defs' });
          parts.forEach(([l, r], k) => {
            const span = h('span');
            span.innerHTML = `<math>${tex(l)}<mo>=</mo>${tex(r)}</math>${k < parts.length - 1 ? ',' : ''}`;
            note.append(span);
          });
          body.append(note);
        } else {
          body.append(h('div', { class: 'eq-note', text: extra }));
        }
      }
      const start = h('span', { class: 'eq-rhs' });
      const init = (def.init && def.init.length === sys.n ? def.init : sys.text.init).map(s => this.math(s, true));
      if (init.every(Boolean)) start.innerHTML = `<math><mo>(</mo>${init.join('<mo>,</mo>')}<mo>)</mo></math>`;
      else start.textContent = `(${sys.text.init.join(', ')})`;
      body.append(h('div', { class: 'eq eq-meta' }, h('span', { class: 'eq-lhs', text: 'start' }), h('span', { class: 'eq-eq' }), start));
      this.fitEquations();
      return;
    }

    let timer = 0;
    const onInput = () => { clearTimeout(timer); timer = setTimeout(() => this.applyEdit(), 220); };
    this.eqInputs = sys.vars.map((v, i) => {
      const id = `eq-in-${i}`;
      const input = h('input', { id, class: 'eq-input', type: 'text', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', oninput: onInput });
      input.value = def.eqs[i];
      body.append(h('div', { class: 'eq eq-edit' }, h('label', { class: 'eq-lhs', for: id, text: this.lhs(v) }), input));
      return input;
    });
    this.initInput = h('input', { id: 'eq-in-init', class: 'eq-input', type: 'text', spellcheck: 'false', autocomplete: 'off', oninput: onInput });
    this.initInput.value = (def.init || sys.vars.map(() => '0.1')).join(', ');
    body.append(h('div', { class: 'eq eq-edit' }, h('label', { class: 'eq-lhs', for: 'eq-in-init', text: 'start' }), this.initInput));
    body.append(h('p', { class: 'eq-help', text: 'Use + − * / ^ and sin, cos, tan, exp, log, sqrt, abs, sign, mod. New names become parameters.' }));
  }

  /** MathML for an expression, or null if it does not parse. `bare` leaves out the <math> wrapper. */
  /** Prepare display text for the parser: x′ becomes a name, and a lone letter that is not a
   *  variable or parameter, written before a bracket, becomes a function: f(x), not f·x. */
  texSource(src) {
    const known = new Set([...this.sys.vars, ...this.sys.paramNames]);
    return primeNames(String(src)).replace(/(^|[^\p{L}\d_])(\p{L})\(/gu,
      (all, pre, c) => (known.has(c) || c === 'e' ? all : `${pre}${c}${FN}(`));
  }

  math(src, bare = false) {
    try {
      const ast = parse(this.texSource(src));
      // Words such as "on odd steps" parse as products of names: that is prose, not maths.
      const known = new Set([...this.sys.vars, ...this.sys.paramNames]);
      for (let id of identifiers(ast)) {
        if (id.endsWith(PRIME)) id = id.slice(0, -PRIME.length);
        if (id.endsWith(FN)) continue;
        if (id.replace(/[0-9]+$/, '').length > 1 && !known.has(id)) return null;
      }
      const m = toMathML(ast);
      return bare ? m : `<math>${m}</math>`;
    } catch (_) {
      return null;
    }
  }

  applyEdit() {
    const eqs = this.eqInputs.map(i => i.value);
    const init = splitTopLevel(this.initInput.value);
    this.eqInputs.forEach(i => i.classList.remove('bad'));
    this.initInput.classList.remove('bad');
    if (init.length !== this.sys.n) {
      this.initInput.classList.add('bad');
      this.setNotice(`Give ${this.sys.n} starting values, separated by commas.`, true);
      return;
    }
    const base = {
      ...this.def, id: 'custom',
      name: this.def.id === 'custom' ? this.def.name : `${this.def.name}, edited`,
      credit: '', blurb: '', shown: undefined, eqs, init
    };
    try {
      // First pass finds which parameters the new equations use; unused ones are dropped.
      const probe = buildSystem({ ...base, params: {} });
      const params = {};
      for (const n of probe.paramNames) {
        if (this.sys.params[n]) params[n] = { ...this.sys.params[n], value: this.values[n] };
      }
      this.load({ ...base, params }, { fromEdit: true, values: this.values });
    } catch (err) {
      const target = err.where === 'init' ? this.initInput : err.where === 'eq' ? this.eqInputs[err.index] : null;
      if (target) target.classList.add('bad');
      const what = err.code === 'shader' ? 'The graphics card rejected this expression.' : err.message;
      this.setNotice(what, true);
    }
  }

  /** Shows or clears the escape note for the current parameters, leaving any error message alone. */
  setEscapeNotice(escapes) {
    const el = $('#eq-error');
    if (this.editing || el.classList.contains('is-error')) return;
    this.setNotice(escapes ? ESCAPE_NOTE : '');
  }

  setNotice(text, isError = false) {
    const el = $('#eq-error');
    el.textContent = text;
    el.classList.toggle('is-error', isError);
  }

  renderParams() {
    const box = $('#params');
    box.replaceChildren();
    this.scrubs = {};
    for (const name of this.sys.paramNames) {
      const meta = this.sys.params[name];
      const scrub = createScrub({
        name, label: meta.label, min: meta.min, max: meta.max, value: this.values[name],
        onInput: (v) => {
          const widened = meta.min !== scrub.state.min || meta.max !== scrub.state.max;
          meta.min = scrub.state.min; meta.max = scrub.state.max;
          if (widened) this.followSliderRange(name);
          this.setValues({ [name]: v });
        }
      });
      this.scrubs[name] = scrub;
      box.append(scrub.el);
    }
    if (!this.sys.paramNames.length) box.append(h('p', { class: 'hint', text: 'This system has no parameters.' }));
  }

  // ------------------------------------------------------------------ atlas

  setAxes(x, y) {
    this.axes = [x, y];
    const has = !!(x && y);
    $('#atlas').classList.toggle('empty', !has);
    for (const [sel, current] of [[$('#axis-x'), x], [$('#axis-y'), y]]) {
      sel.replaceChildren(...this.sys.paramNames.map(n => h('option', { value: n, text: n, selected: n === current })));
      sel.disabled = this.sys.paramNames.length < 2;
    }
    for (const [name, scrub] of Object.entries(this.scrubs)) {
      scrub.setAxis(name === x ? '↔' : name === y ? '↕' : '');
    }
    this.atlas.active = has;
    if (!has) return;
    const px = this.sys.params[x], py = this.sys.params[y];
    this.defaultRange = [px.min, px.max, py.min, py.max];
    this.setRange(this.defaultRange);
  }

  /**
   * Typing a value past a slider's end widens the slider; a map axis on that parameter widens
   * with it, so the dot stays on the map and the map matches what the link reloads to. A map
   * you have zoomed keeps its view: double-click returns to the new full range.
   */
  followSliderRange(name) {
    const [x, y] = this.axes, meta = this.sys.params[name];
    const k = name === x ? 0 : name === y ? 2 : -1;
    if (k < 0 || !this.defaultRange) return;
    const zoomed = this.range.some((v, i) => v !== this.defaultRange[i]);
    const next = this.defaultRange.slice();
    next[k] = meta.min; next[k + 1] = meta.max;
    this.defaultRange = next;
    if (!zoomed) this.setRange(next);
  }

  setRange(range) {
    this.range = range;
    const [x, y] = this.axes;
    const names = this.sys.paramNames;
    this.atlas.setParams(this.paramArray());
    this.atlas.setView(names.indexOf(x), names.indexOf(y), range);
    $('#x-min').textContent = fmt(range[0], range[1] - range[0]);
    $('#x-max').textContent = fmt(range[1], range[1] - range[0]);
    $('#y-min').textContent = fmt(range[2], range[3] - range[2]);
    $('#y-max').textContent = fmt(range[3], range[3] - range[2]);
    this.placeCrosshair();
    this.scheduleURL();
  }

  placeCrosshair() {
    const cross = $('#crosshair');
    const [x, y] = this.axes;
    if (!x || !y) { cross.hidden = true; return; }
    const r = this.range;
    const u = (this.values[x] - r[0]) / (r[1] - r[0]);
    const v = (this.values[y] - r[2]) / (r[3] - r[2]);
    cross.hidden = u < 0 || u > 1 || v < 0 || v > 1;
    cross.style.left = `${u * 100}%`;
    cross.style.top = `${(1 - v) * 100}%`;
  }

  fitAtlas() {
    const view = $('#atlas-view');
    // Phones get a lighter map: the full-resolution level costs four times the one below it.
    const dpr = Math.min(window.devicePixelRatio || 1, matchMedia('(pointer: coarse)').matches ? 1.25 : 2);
    this.atlas.setResolution(view.clientWidth * dpr);
  }

  bindAtlas() {
    const view = $('#atlas-view');
    const at = (e) => {
      const r = view.getBoundingClientRect();
      return [clamp01((e.clientX - r.left) / r.width), clamp01(1 - (e.clientY - r.top) / r.height)];
    };
    const go = (e) => {
      const [u, v] = at(e);
      const r = this.range;
      this.setValues({ [this.axes[0]]: lerp(r[0], r[1], u), [this.axes[1]]: lerp(r[2], r[3], v) });
    };
    let dragging = false;
    view.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.axes[1]) return;
      view.setPointerCapture(e.pointerId);
      dragging = true;
      $('#atlas-hint').hidden = true;
      go(e);
    });
    view.addEventListener('pointermove', (e) => {
      if (dragging) go(e);
      else this.hover = at(e);
    });
    const end = () => { dragging = false; };
    view.addEventListener('pointerup', end);
    view.addEventListener('pointercancel', end);
    view.addEventListener('pointerleave', () => { this.hover = null; $('#atlas-hover').textContent = ''; });
    view.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!this.axes[1]) return;
      const [u, v] = at(e);
      const f = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0016));
      const r = this.range, d = this.defaultRange;
      const x0 = lerp(r[0], r[1], u), y0 = lerp(r[2], r[3], v);
      const next = [x0 - (x0 - r[0]) * f, x0 + (r[1] - x0) * f, y0 - (y0 - r[2]) * f, y0 + (r[3] - y0) * f];
      const sx = (next[1] - next[0]) / (d[1] - d[0]), sy = (next[3] - next[2]) / (d[3] - d[2]);
      if (sx > 3 || sy > 3 || sx < 2e-4 || sy < 2e-4) return;
      this.setRange(next);
    }, { passive: false });
    view.addEventListener('dblclick', () => { if (this.axes[1]) this.setRange(this.defaultRange); });

    // Arrow keys move the cursor when the map has focus.
    view.addEventListener('keydown', (e) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!dir || !this.axes[1]) return;
      e.preventDefault();
      const r = this.range, k = e.shiftKey ? 0.002 : 0.02;
      const [x, y] = this.axes;
      this.setValues({
        [x]: Math.max(r[0], Math.min(r[1], this.values[x] + dir[0] * k * (r[1] - r[0]))),
        [y]: Math.max(r[2], Math.min(r[3], this.values[y] + dir[1] * k * (r[3] - r[2])))
      });
    });

    $('#axis-x').addEventListener('change', (e) => {
      const x = e.target.value;
      this.setAxes(x, x === this.axes[1] ? this.axes[0] : this.axes[1]);
    });
    $('#axis-y').addEventListener('change', (e) => {
      const y = e.target.value;
      this.setAxes(y === this.axes[0] ? this.axes[1] : this.axes[0], y);
    });
  }

  /** While dragging, colour the picture from the map under the crosshair; the exact readout follows. */
  regimeFromMap() {
    const [x, y] = this.axes;
    if (!x || !y) return;
    const r = this.range;
    const u = (this.values[x] - r[0]) / (r[1] - r[0]), v = (this.values[y] - r[2]) / (r[3] - r[2]);
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    const lambda = this.atlas.lambdaAt(u, v);
    if (lambda === null) return;
    const span = (this.atlas.total - this.atlas.transient) * this.atlas.dt;
    this.regimeTarget = this.describe(lambda, span).position;
    this.audio.setMood(this.regimeTarget);
  }

  /** Turns an exponent into plain words, the technical figure, and a colour position. */
  describe(lambda, span) {
    const ode = this.sys.kind === 'ode';
    const c = classify(lambda, this.sys, span);
    const figure = isFinite(lambda)
      ? `λ₁ = ${lambda >= 0 ? '+' : '−'}${Math.abs(lambda).toFixed(3)} ${ode ? 'per unit time' : 'per step'}`
      : '';
    const say = {
      chaos: ['Chaotic', 'Never repeats. Two nearly identical starts soon end up far apart.', 'chaos'],
      order: ['Orderly', ode ? 'Settles to a single resting point.' : 'Repeats in a short cycle.', 'order'],
      // A flow with a zero exponent is on a closed loop: that is order. For a map it is the boundary.
      edge: ode ? ['Orderly', 'Repeats the same loop for ever.', 'order'] : ['On the edge', 'Almost repeats, but never exactly.', 'edge'],
      escape: ['Escapes', 'From this starting point it flies off to infinity.', 'escape']
    }[c.key];
    const position = c.key === 'edge' && ode ? -0.7 : REGIME_POSITION[c.key];
    return { word: say[0], note: say[1], regime: say[2], figure, position };
  }

  /**
   * Keeps the picture framed as parameters change: re-measures the orbit's extent a few
   * times a second while dragging, and the frame loop eases the view toward it.
   */
  /**
   * Particles remember where they were, so after a detour through other settings they can
   * be stuck on a different branch (or all at one point). Once the parameters have been
   * still for a moment, start them again exactly as on first load and re-frame from scratch,
   * so the same numbers always give the same picture.
   */
  scheduleSettle() {
    clearTimeout(this.settleTimer);
    this.settleTimer = setTimeout(() => this.settle(), 450);
  }

  settle() {
    const sys = this.sys, version = this.paramVersion;
    this.compute.analyze('settle', this.cdef, this.paramArray()).then((next) => {
      if (!next || this.sys !== sys || this.paramVersion !== version) return;
      this.setEscapeNotice(next.escaped);
      if (!next.escaped) {
        this.info.stateRadius = next.stateRadius;
        if (!this.def.frame) {
          const floor = this.baseRadius * 0.7;
          this.fitTarget = next.collapsed || next.radius < floor ? { ...next, radius: floor } : next;
          this.fitMoving = true; // ease all the way, not just to within a few per cent
        } else {
          this.info.span = next.span;
          this.info.speed = next.speed;
          this.audio.setInfo(this.info);
        }
      }
      // An orbit that has come to rest ends at the same point whatever route it took.
      if (next.escaped || !next.collapsed) this.renderer.reseed(this.def.seed || 'scatter', false);
    });
  }

  scheduleFit() {
    if (this.fitTimer || this.def.frame) return;
    this.fitTimer = setTimeout(() => {
      this.fitTimer = 0;
      const sys = this.sys;
      this.compute.analyze('fit', this.cdef, this.paramArray(), { transient: 2000, samples: 6000 }).then((next) => {
        if (!next || next.escaped || this.sys !== sys || this.def.frame) return;
        // Never zoom in past a fraction of the system's usual size: an orbit that has shrunk
        // to a point or a tight spiral should look small, not fill the screen.
        const floor = this.baseRadius * 0.7;
        this.fitTarget = next.collapsed || next.radius < floor
          ? { ...this.info, center: next.center, radius: Math.max(floor, Math.min(this.info.radius, this.baseRadius)) }
          : next;
      });
    }, 80);
  }

  easeFit(dt) {
    const target = this.fitTarget;
    if (!target) return;
    const info = this.info, k = Math.min(1, dt * 5);
    let gap = Math.abs(target.radius - info.radius) / info.radius;
    for (let i = 0; i < 3; i++) gap = Math.max(gap, Math.abs(target.center[i] - info.center[i]) / info.radius);
    if (gap < 0.03 && !this.fitMoving) { this.fitTarget = null; return; } // close enough: do not chase noise
    this.fitMoving = gap > 0.004;
    for (let i = 0; i < 3; i++) info.center[i] += (target.center[i] - info.center[i]) * k;
    info.radius += (target.radius - info.radius) * k;
    info.speed += (target.speed - info.speed) * k;
    info.stateRadius = Math.max(info.stateRadius, target.stateRadius);
    info.span = target.span;
    this.renderer.touch();
    if (!this.fitMoving) { this.fitTarget = null; this.audio.setInfo(info); }
  }

  lyapOpts(sys) {
    const k = (sys.def && sys.def.slow) || 1; // systems with a slow variable need a longer run
    return { transient: 2000 * k, steps: (sys.kind === 'ode' ? 30000 : 12000) * k };
  }

  /** The verdict comes from the worker; results are kept, so revisited settings answer at once. */
  scheduleLyapunov(now = false) {
    clearTimeout(this.lyapTimer);
    const run = () => {
      const sys = this.sys, arr = this.paramArray(), version = this.paramVersion;
      const key = JSON.stringify([this.cdef, arr]);
      const known = this.lyapCache.get(key);
      if (known) { this.showVerdict(known); return; }
      $('#verdict').classList.add('pending');
      // Nothing to show yet (the first visit): say so rather than leave an empty box.
      if (!$('#verdict-word').textContent) $('#verdict-word').textContent = 'Measuring…';
      this.compute.lyapunov('lyap', this.cdef, arr, this.lyapOpts(sys)).then((r) => {
        if (!r) return;
        remember(this.lyapCache, key, r);
        if (this.sys === sys && this.paramVersion === version) this.showVerdict(r);
      });
    };
    if (now) run(); else this.lyapTimer = setTimeout(run, 90);
  }

  showVerdict({ lambda, span }) {
    const d = this.describe(lambda, span);
    $('#verdict-word').textContent = d.word;
    $('#verdict-note').textContent = d.note;
    $('#lyap').textContent = d.figure;
    $('#verdict').dataset.regime = d.regime;
    $('#verdict').classList.remove('pending');
    this.regimeTarget = d.position;
    this.audio.setMood(d.position);
  }

  // ------------------------------------------------------------------ chrome

  buildChrome() {
    $('#system-btn').addEventListener('click', () => this.commands.open());
    $('#sys-prev').addEventListener('click', () => this.stepSystem(-1));
    $('#sys-next').addEventListener('click', () => this.stepSystem(1));
    $('#m-system').addEventListener('click', () => this.commands.open());
    $('#m-prev').addEventListener('click', () => this.stepSystem(-1));
    $('#m-next').addEventListener('click', () => this.stepSystem(1));
    $('#edit-btn').addEventListener('click', () => {
      this.editing = !this.editing;
      this.renderEquations();
      if (this.editing) this.eqInputs[0].focus();
    });
    $('#equations').addEventListener('toggle', (e) => {
      if (!e.target.open && this.editing) { this.editing = false; this.renderEquations(); }
    });
    $('#reset-params').addEventListener('click', () => {
      const defaults = {};
      const source = buildSystem(this.def);
      for (const n of this.sys.paramNames) defaults[n] = source.params[n].value;
      this.setValues(defaults);
    });

    const playback = $('#playback');
    playback.append(
      createScrub({
        name: 'speed', min: 0, max: 4, value: 1, format: (v) => `${v.toFixed(2)}×`,
        onInput: (v) => { this.speed = v; this.audio.setTransport(v, this.paused); }
      }).el,
      createScrub({
        name: 'pitch', label: 'of the sound', min: -1, max: 1, value: 0,
        format: (v) => `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(2)} oct`,
        onInput: (v) => this.audio.setPitch(v)
      }).el
    );

    $('#btn-pause').addEventListener('click', () => this.setPaused(!this.paused));
    $('#btn-orbit').addEventListener('click', () => this.setOrbit(!this.camera.orbit));
    $('#btn-view').addEventListener('click', () => this.camera.reset());

    $('#btn-sound').addEventListener('click', () => this.toggleSound());
    $('#btn-restart').addEventListener('click', () => this.renderer.reseed(this.def.seed || 'scatter'));
    $('#btn-image').addEventListener('click', () => this.saveImage());
    $('#btn-image-sheet').addEventListener('click', () => this.saveImage());
    $('#btn-link').addEventListener('click', () => this.copyLink());
    $('#btn-help').addEventListener('click', () => this.toggleHelp());
    $('#help').addEventListener('pointerdown', (e) => { if (e.target.id === 'help') this.toggleHelp(false); });
    $('#help-close').addEventListener('click', () => this.toggleHelp(false));
    $('#panel-hide').addEventListener('click', () => {
      document.body.classList.add('panel-hidden');
      $('#panel-toggle').focus();
      this.camera.changed(); // the picture re-centres in the space the panel left
    });
    $('#panel-toggle').addEventListener('click', (e) => {
      if (!document.body.classList.contains('compact')) {
        // Wide screens: this button only appears while the panel is hidden, and brings it back.
        document.body.classList.remove('panel-hidden');
        $('#panel-hide').focus();
        this.camera.changed();
        return;
      }
      const open = document.body.classList.toggle('panel-open');
      e.currentTarget.setAttribute('aria-expanded', open);
      e.currentTarget.textContent = open ? 'Close' : 'Controls';
      this.camera.changed(); // the picture moves to make room: redraw it there quickly
    });

    this.commands = new CommandPalette($('#commands'), () => this.commandItems(), (item) => {
      // Compile the highlighted system's shaders now, so choosing it is instant.
      clearTimeout(this.hoverPrefetch);
      if (item.def) this.hoverPrefetch = setTimeout(() => this.prefetchShaders(item.def), 60);
    });
  }

  /** The picker lists systems only; actions live on buttons and keys. */
  commandItems() {
    const items = CATALOG.map(def => ({
      group: def.kind === 'ode' ? 'Flows · change continuously' : 'Maps · change in steps',
      label: def.name, hint: def.why, def, current: def.id === this.def.id, run: () => this.load(def)
    }));
    // A system you wrote or edited has no catalogue row: list it first so the picker shows where you are.
    // Choosing it only closes the picker; "New flow" and "New map" still start afresh.
    if (this.def.id === 'custom') {
      items.unshift({ group: 'Yours', label: this.def.name, hint: 'your own equations', current: true, run: () => {} });
    }
    items.push(
      { group: 'Write your own', label: 'New map', hint: 'two equations, iterated', run: () => this.startCustom('map') },
      { group: 'Write your own', label: 'New flow', hint: 'three differential equations', run: () => this.startCustom('ode') }
    );
    return items;
  }

  setPaused(paused) {
    this.paused = paused;
    this.audio.setTransport(this.speed, paused);
    const b = $('#btn-pause');
    b.textContent = paused ? 'Resume' : 'Pause';
    b.setAttribute('aria-pressed', paused);
  }

  setOrbit(on) {
    this.camera.orbit = on;
    $('#btn-orbit').setAttribute('aria-pressed', on);
  }

  startCustom(kind) {
    this.load(TEMPLATES[kind]);
    $('#equations').open = true;
    this.editing = true;
    this.renderEquations();
    this.eqInputs[0].focus();
  }

  async toggleSound() {
    const btn = $('#btn-sound');
    try {
      const on = await this.audio.toggle();
      btn.setAttribute('aria-pressed', on);
      btn.textContent = on ? 'Sound on' : 'Sound off';
    } catch (err) {
      this.toast('Sound could not start in this browser.');
    }
  }

  async saveImage() {
    const blob = await this.renderer.snapshot(this.camera);
    if (!blob) { this.toast('The image could not be saved.'); return; }
    const a = h('a', { href: URL.createObjectURL(blob), download: `chaosvision-${this.def.id}.png` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  async copyLink() {
    this.writeURL();
    if (this.canShare()) {
      try {
        await navigator.share({ title: document.title, text: `${this.def.name}, drawn live in ChaosVision`, url: location.href });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return; // closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(location.href);
      this.toast('Link copied.');
    } catch (_) {
      this.toast('Copy the address from the address bar.');
    }
  }

  toggleHelp(show = $('#help').hidden) {
    if (show && $('#help').hidden) this.helpReturn = document.activeElement;
    $('#help').hidden = !show;
    if (show) $('#help-close').focus();
    else if (this.helpReturn && this.helpReturn.focus) { this.helpReturn.focus(); this.helpReturn = null; }
  }

  toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  }

  scheduleURL() {
    clearTimeout(this.urlTimer);
    this.urlTimer = setTimeout(() => this.writeURL(), 400);
  }

  writeURL() {
    if (!this.sys) return;
    const def = this.def.id === 'custom' ? { ...this.plainDef(), id: 'custom' } : this.def;
    this.lastHash = encodeState({ def, sys: this.sys, values: this.values, axes: this.axes[1] ? this.axes : null });
    history.replaceState(null, '', this.lastHash);
  }

  bindKeys() {
    window.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.commands.isOpen ? this.commands.close() : this.commands.open();
        return;
      }
      if (e.key === 'Escape') {
        if (!$('#help').hidden) this.toggleHelp(false);
        else if (document.body.classList.contains('panel-open')) $('#panel-toggle').click();
        return;
      }
      const t = e.target;
      if (e.metaKey || e.ctrlKey || e.altKey || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
      switch (e.key) {
        case '/': e.preventDefault(); this.commands.open(); break;
        case '[': this.stepSystem(-1); break;
        case ']': this.stepSystem(1); break;
        // Arrows step through systems, except where they already move something: the map or a slider.
        case 'ArrowLeft': case 'ArrowRight':
          if (t.closest && t.closest('#atlas-view, .p-track')) break;
          e.preventDefault();
          this.stepSystem(e.key === 'ArrowLeft' ? -1 : 1);
          break;
        case '?': this.toggleHelp(); break;
        case 's': case 'S': this.toggleSound(); break;
        case 'r': this.renderer.reseed(this.def.seed || 'scatter'); break;
        case 'R': this.renderer.reseed('point'); break;
        case 'v': case 'V': case 'f': case 'F': this.camera.reset(); break; // V for view; F still works
        case 'a': case 'A': case 'o': case 'O': this.setOrbit(!this.camera.orbit); break; // A for auto-rotate; O still works
        case 'h': case 'H': document.body.classList.toggle('bare'); this.renderer.reseed(this.def.seed || 'scatter'); break;
        case ' ':
          if (t.tagName !== 'BUTTON') { e.preventDefault(); this.setPaused(!this.paused); }
          break;
      }
    });
  }

  // ------------------------------------------------------------------ loop

  frame(t) {
    const dt = Math.min(0.05, Math.max(0.001, (t - this.lastTime) / 1000));
    this.lastTime = t;
    this.camera.update(dt);
    if (Math.abs(this.regimeTarget - this.regime) > 0.004) {
      this.regime += (this.regimeTarget - this.regime) * Math.min(1, dt * 7);
      this.renderer.setRegime(this.regime);
    }
    this.easeFit(dt);
    this.renderer.frame(dt, this.camera, { paused: this.paused, speed: this.speed });
    this.atlas.otherMs = this.renderer.gpuMs;
    if (this.atlas.tick(dt)) {
      const p = this.atlas.progress;
      $('#atlas').classList.toggle('has-escapes', this.atlas.escapes > 0.01);
      $('#atlas-progress').style.transform = `scaleX(${p})`;
      $('#atlas-progress').classList.toggle('done', p >= 1);
    }
    if (this.hover && this.axes[1]) {
      const lambda = this.atlas.lambdaAt(this.hover[0], this.hover[1]);
      $('#atlas-hover').textContent = lambda === null ? '' : `Under the pointer: ${this.describe(lambda, 1e9).word.toLowerCase()}`;
    }
    this.fps.frames++;
    if (t - this.fps.since > 700) {
      const fps = Math.round((this.fps.frames * 1000) / (t - this.fps.since));
      this.fps = { frames: 0, since: t };
      const n = this.renderer.particleCount;
      $('#status').textContent = `${n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1000) + 'k'} particles · ${fps} fps${this.paused ? ' · paused' : ''}`;
    }
    requestAnimationFrame((time) => this.frame(time));
  }
}

window.chaos = new App();
