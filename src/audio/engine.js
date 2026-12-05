/** Main-thread side of the audio: owns the AudioContext and talks to the worklet. */

export class AudioEngine {
  constructor(onTrace) {
    this.onTrace = onTrace;
    this.ctx = null;
    this.node = null;
    this.enabled = false;
    this.volume = 0.5;
    this.transport = { type: 'transport', speed: 1, paused: false };
    this.pitch = 1;
    this.last = null;
    this.mood = 1;
  }

  async ensure() {
    if (this.node) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(new URL('./worklet.js', import.meta.url));
    this.node = new AudioWorkletNode(this.ctx, 'orbit-voice', { numberOfInputs: 0, outputChannelCount: [2] });
    this.node.port.onmessage = (e) => { if (this.enabled) this.onTrace(e.data.trace, e.data.notes); };
    this.node.connect(this.ctx.destination);
    if (this.last) this.node.port.postMessage(this.last);
    this.node.port.postMessage({ type: 'pitch', value: this.pitch });
    this.node.port.postMessage(this.transport);
    this.node.port.postMessage({ type: 'mood', value: this.mood });
  }

  /** Must be called from a user gesture the first time. Resolves to the new on/off state. */
  async toggle() {
    if (!this.enabled) {
      await this.ensure();
      await this.ctx.resume();
      this.enabled = true;
      this.node.port.postMessage({ type: 'gain', value: this.volume });
    } else {
      this.enabled = false;
      this.node.port.postMessage({ type: 'gain', value: 0 });
      this.onTrace(null);
    }
    return this.enabled;
  }

  setSystem(def, values, info) {
    this.last = { type: 'system', def, values, info };
    if (this.node) this.node.port.postMessage(this.last);
  }

  /** The picture was re-framed: map pitch over the same extent. */
  setInfo(info) {
    const copy = JSON.parse(JSON.stringify(info));
    if (this.last) this.last.info = copy;
    if (this.node) this.node.port.postMessage({ type: 'info', info: copy });
  }

  setParams(values, restart = false) {
    if (this.last) this.last.values = values;
    if (this.node) this.node.port.postMessage({ type: 'params', values, restart });
  }

  /** Keeps the heard orbit moving at the same speed as the picture. */
  setTransport(speed, paused) {
    this.transport = { type: 'transport', speed, paused };
    if (this.node) this.node.port.postMessage(this.transport);
  }

  /** -1 orderly to +1 chaotic: picks the scale and the colour of the drone. */
  setMood(x) {
    this.mood = x;
    if (this.node) this.node.port.postMessage({ type: 'mood', value: x });
  }

  /** octaves: -2 to 2 */
  setPitch(octaves) {
    this.pitch = Math.pow(2, octaves);
    if (this.node) this.node.port.postMessage({ type: 'pitch', value: this.pitch });
  }
}
