/**
 * The sound of the orbit.
 *
 * This processor follows one trajectory of the same equations as the picture, at
 * the same speed. The picture lights that trajectory up as a comet, so what you hear
 * is what you see moving.
 *
 *   maps   one iteration per beat; the orbit's position picks the pitch
 *   flows  a note each time the orbit turns around (a local maximum or minimum of the
 *          first drawn coordinate); how far it swung picks the pitch
 *
 * Notes land on a gentle eighth-note grid, and a leap bigger than a few steps is
 * folded into the nearer octave, so phrases flow. The pitch class still comes from
 * the orbit, so the science is untouched:
 *
 *   order  -> the orbit repeats, so the phrase repeats (major pentatonic)
 *   chaos  -> the orbit never repeats, so neither does the melody (minor pentatonic)
 *
 * Under it a singing bowl rings every two bars: warm and slow-beating for order,
 * darker and more restless for chaos.
 */

import { buildSystem } from '../core/system.js';

const SCALES = { order: [0, 2, 4, 7, 9], chaos: [0, 3, 5, 7, 10] };
const DEGREES = 13;            // two and a half octaves
const LEAP = 4;                // widest step between neighbouring notes, in scale degrees
const BASE = 196.0;            // G3: keeps every note out of the muddy low range
const BOWL = 98.0;             // G2
const CONTROL = 64;            // samples between simulation steps (flows)
const BPM = 90;
const BEAT = 60 / BPM / 2;     // seconds per eighth note, at speed 1
const BOWL_EVERY = 16;         // eighth notes between bowl strikes (two bars)
const TAU = 2 * Math.PI;

/** A singing bowl's partials are not harmonics; each is two slightly detuned tones, so it shimmers. */
const BOWL_PARTIALS = [[1, 1], [2.71, 0.45], [5.15, 0.2], [8.5, 0.08]];

class OrbitVoice extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sys = null;
    this.gain = 0;
    this.targetGain = 0;
    this.transpose = 1;
    this.speed = 1;
    this.paused = false;
    this.view = [0, 0, 0];
    this.tick = 0;
    this.clock = 0;

    this.plucks = Array.from({ length: 10 }, () => ({ f: 0, phase: 0, amp: 0, bright: 0, attack: 0, pan: 0 }));
    this.nextPluck = 0;
    this.slope = 0;        // direction of travel along the first drawn coordinate
    this.sinceNote = 0;
    this.pending = null;   // the latest turn-around, waiting for the next beat
    this.beatClock = 0;
    this.beatIndex = 0;
    this.notes = 0;        // notes played so far: the picture flares the comet when this changes
    this.lastDeg = null;
    this.mood = 1;
    this.bowl = { amp: 0, attack: 0, phases: new Float64Array(BOWL_PARTIALS.length * 2) };

    // A short damped echo gives the dry sine tones some air.
    const n = Math.ceil(sampleRate * 0.5);
    this.echo = [new Float32Array(n), new Float32Array(n)];
    this.echoLen = [Math.round(sampleRate * 0.29), Math.round(sampleRate * 0.41)];
    this.echoPos = 0;
    this.damp = [0, 0];

    this.trace = new Float32Array(256 * 3);
    this.traceLen = 256;
    this.traceHead = 0;
    this.sincePost = 0;
    this.port.onmessage = (e) => this.onMessage(e.data);
  }

  onMessage(m) {
    if (m.type === 'system') {
      try { this.sys = buildSystem(m.def); } catch (_) { this.sys = null; return; }
      this.info = m.info;
      this.cur = Float64Array.from(m.values);
      this.target = Float64Array.from(m.values);
      this.restart();
      this.traceLen = this.sys.kind === 'map' ? 16 : 256;
      this.traceHead = 0;
      for (let i = 0; i < this.traceLen; i++) this.pushTrace();
    } else if (m.type === 'params' && this.sys) {
      this.target = Float64Array.from(m.values);
      if (m.restart) { this.cur.set(this.target); this.restart(); }
    } else if (m.type === 'info' && this.sys) {
      this.info = m.info;
    } else if (m.type === 'gain') {
      this.targetGain = m.value;
    } else if (m.type === 'pitch') {
      this.transpose = m.value;
    } else if (m.type === 'mood') {
      this.mood = m.value;
    } else if (m.type === 'transport') {
      this.speed = m.speed;
      this.paused = m.paused;
    }
  }

  restart() {
    this.s = this.sys.init(this.cur);
    this.sys.view(this.s, this.cur, this.view);
  }

  pushTrace() {
    const i = this.traceHead * 3;
    this.trace[i] = this.view[0]; this.trace[i + 1] = this.view[1]; this.trace[i + 2] = this.view[2];
    this.traceHead = (this.traceHead + 1) % this.traceLen;
  }

  /** Where `value` sits within the orbit's usual extent along drawn coordinate k, 0 to 1. */
  unit(k, value = this.view[k]) {
    const [lo, hi] = this.info.span[k];
    return hi - lo > 1e-9 ? Math.max(0, Math.min(1, (value - lo) / (hi - lo))) : 0.5;
  }

  /** Advances the orbit by `dt` of simulation time (flows) or one iteration (maps). */
  advance(dt) {
    const sys = this.sys, p = this.cur;
    for (let k = 0; k < p.length; k++) p[k] += (this.target[k] - p[k]) * 0.5;
    const before0 = this.view[0], before1 = this.view[1], before2 = this.view[2];
    if (sys.kind === 'map') sys.step(this.s, p);
    else {
      const n = Math.max(1, Math.ceil(dt / sys.dt));
      for (let k = 0; k < n; k++) sys.step(this.s, p, dt / n);
    }
    const limit = Math.max(1e3, this.info.stateRadius * 1e3);
    for (let k = 0; k < this.s.length; k++) {
      if (!(Math.abs(this.s[k]) < limit)) { this.restart(); break; }
    }
    sys.view(this.s, p, this.view);
    this.pushTrace();
    return Math.hypot(this.view[0] - before0, this.view[1] - before1, this.view[2] - before2);
  }

  /** Flows: advance a little and sound a note whenever the orbit turns around. */
  controlFlow() {
    if (this.paused || this.speed <= 0) return;
    const dt = this.sys.rate * this.speed * CONTROL / sampleRate;
    const before = this.view[0], pan = this.unit(1);
    const moved = this.advance(dt);
    const d = this.view[0] - before;
    this.sinceNote += CONTROL / sampleRate;
    // Ignore motion too small to be a real swing (an orbit at rest should fall silent).
    if (Math.abs(d) < 1e-5 * this.info.radius) return;
    const slope = d > 0 ? 1 : -1;
    if (this.slope !== 0 && slope !== this.slope && this.sinceNote > 0.07) {
      const pace = moved / (this.info.speed * dt + 1e-12);
      this.pending = [this.unit(0, before), pan, 0.35 + 0.3 * Math.min(1, pace)];
      this.sinceNote = 0;
    }
    this.slope = slope;
  }

  /** Maps: one iteration, one note. */
  iterate() {
    this.advance(1);
    const k = this.sys.def.voice || 0;
    this.pending = [this.unit(k), this.unit(k === 1 ? 0 : 1), 0.5];
  }

  /** Every eighth note: play what the orbit did since the last one, and ring the bowl on the bar. */
  onBeat() {
    if (this.beatIndex % BOWL_EVERY === 0) { this.bowl.amp = 1; this.bowl.attack = 0; }
    this.beatIndex++;
    if (this.sys.kind === 'map') this.iterate();
    if (this.pending) { this.strike(...this.pending); this.pending = null; }
  }

  /** unit in [0, 1] -> a frequency on the scale of the current mood, close to the last note. */
  pitch(unit) {
    let d = Math.round(unit * (DEGREES - 1));
    if (this.lastDeg !== null) {
      while (d - this.lastDeg > LEAP && d - 5 >= 0) d -= 5;
      while (this.lastDeg - d > LEAP && d + 5 < DEGREES) d += 5;
    }
    this.lastDeg = d;
    const scale = this.mood > 0.3 ? SCALES.chaos : SCALES.order;
    const semis = 12 * Math.floor(d / 5) + scale[d % 5];
    return BASE * Math.pow(2, semis / 12);
  }

  strike(unit, pan, amp) {
    const v = this.plucks[this.nextPluck];
    this.nextPluck = (this.nextPluck + 1) % this.plucks.length;
    this.notes++;
    v.f = this.pitch(unit) * this.transpose;
    v.phase = 0;
    v.amp = amp;
    v.bright = 1;
    v.attack = 0;
    v.pan = (pan - 0.5) * 1.4;
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const L = out[0], R = out[1] || out[0];
    if (!this.sys || (this.targetGain === 0 && this.gain < 1e-4)) { this.gain = 0; return true; }
    const isMap = this.sys.kind === 'map';
    const decay = Math.exp(-1 / (0.7 * sampleRate));
    const dull = Math.exp(-1 / (0.09 * sampleRate));
    const moving = !this.paused && this.speed > 0;
    const [eL, eR] = this.echo;
    const size = eL.length;

    const bowl = this.bowl, dark = Math.max(0, Math.min(1, (this.mood + 1) / 2));
    const bowlDecay = Math.exp(-1 / (7 * sampleRate));
    const beatHz = 0.5 + 1.6 * dark;   // how fast the bowl's paired tones beat against each other

    for (let i = 0; i < L.length; i++) {
      if (moving) {
        this.beatClock += this.speed / (BEAT * sampleRate);
        if (this.beatClock >= 1) { this.beatClock -= 1; this.onBeat(); }
      }
      if (!isMap && ++this.tick >= CONTROL) {
        this.tick = 0;
        this.controlFlow();
      }

      // One instrument for everything: a sine with overtones that fade first, like a struck bar.
      let l = 0, r = 0;
      for (const v of this.plucks) {
        if (v.amp < 1e-4) continue;
        v.phase += TAU * v.f / sampleRate;
        if (v.phase > TAU) v.phase -= TAU;
        v.attack += (1 - v.attack) * 0.012;
        const x = (Math.sin(v.phase) + v.bright * (0.3 * Math.sin(2 * v.phase) + 0.12 * Math.sin(3 * v.phase))) * v.amp * v.attack;
        v.amp *= decay;
        v.bright *= dull;
        l += x * (0.5 - 0.5 * v.pan);
        r += x * (0.5 + 0.5 * v.pan);
      }

      // The bowl: a soft swell, then a long ring. Chaos dims its upper partials and quickens its beating.
      if (bowl.amp > 1e-4) {
        bowl.attack += (1 - bowl.attack) * 0.0004;
        let x = 0;
        for (let k = 0; k < BOWL_PARTIALS.length; k++) {
          const [ratio, a] = BOWL_PARTIALS[k];
          const f = BOWL * ratio * this.transpose;
          const w = a * (k === 0 ? 1 : 1 - 0.55 * dark);
          for (let j = 0; j < 2; j++) {
            const idx = k * 2 + j;
            bowl.phases[idx] += TAU * (f + (j ? beatHz : -beatHz) * 0.5 * ratio) / sampleRate;
            if (bowl.phases[idx] > TAU) bowl.phases[idx] -= TAU;
            x += Math.sin(bowl.phases[idx]) * w * 0.5;
          }
        }
        x *= bowl.amp * bowl.attack * 0.16;
        bowl.amp *= bowlDecay;
        l += x; r += x;
      }

      // Cross-fed, low-passed echo.
      const pL = (this.echoPos - this.echoLen[0] + size) % size;
      const pR = (this.echoPos - this.echoLen[1] + size) % size;
      this.damp[0] += (eL[pL] - this.damp[0]) * 0.25;
      this.damp[1] += (eR[pR] - this.damp[1]) * 0.25;
      eL[this.echoPos] = l + this.damp[1] * 0.34;
      eR[this.echoPos] = r + this.damp[0] * 0.34;
      this.echoPos = (this.echoPos + 1) % size;

      this.gain += (this.targetGain - this.gain) * 0.0015;
      L[i] = Math.tanh(l + this.damp[0] * 0.3) * this.gain;
      if (R !== L) R[i] = Math.tanh(r + this.damp[1] * 0.3) * this.gain;
    }

    this.sincePost += L.length;
    if (this.sincePost >= 768) {
      this.sincePost = 0;
      const n = this.traceLen * 3;
      const ordered = new Float32Array(n);
      const head = this.traceHead * 3;
      ordered.set(this.trace.subarray(head, n));
      ordered.set(this.trace.subarray(0, head), n - head);
      this.port.postMessage({ trace: ordered, notes: this.notes }, [ordered.buffer]);
    }
    return true;
  }
}

registerProcessor('orbit-voice', OrbitVoice);
