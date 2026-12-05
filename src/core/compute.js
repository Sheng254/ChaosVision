/**
 * Main-thread client for worker.js. Each lane is one worker running one job at a
 * time. Jobs carry a key: a newer job with the same key replaces one still waiting,
 * so a fast drag never builds a queue. Background jobs (prefetching) run only when
 * nothing else is waiting.
 */

import { run } from './worker.js';

class Lane {
  constructor() {
    try {
      this.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e) => this.finish(e.data);
      this.worker.onerror = () => { this.worker = null; this.fail(); };
    } catch (_) {
      this.worker = null;
    }
    this.waiting = new Map();
    this.background = [];
    this.busy = null;
    this.nextId = 1;
  }

  request(key, msg, { background = false } = {}) {
    return new Promise((resolve) => {
      const job = { key, msg, resolve };
      if (background) this.background.push(job);
      else {
        const old = this.waiting.get(key);
        if (old) { this.waiting.delete(key); old.resolve(undefined); }
        this.waiting.set(key, job);
      }
      this.pump();
    });
  }

  pump() {
    if (this.busy) return;
    let job = null;
    if (this.waiting.size) {
      const [key, j] = this.waiting.entries().next().value;
      this.waiting.delete(key);
      job = j;
    } else if (this.background.length) {
      job = this.background.shift();
    }
    if (!job) return;
    this.busy = job;
    job.id = this.nextId++;
    if (this.worker) {
      this.worker.postMessage({ id: job.id, ...job.msg });
    } else {
      // No module workers here: run on the main thread, but after this frame.
      setTimeout(() => {
        try { this.finish({ id: job.id, result: run(job.msg) }); } catch (err) { this.finish({ id: job.id, error: err.message }); }
      }, 0);
    }
  }

  finish({ id, result, error }) {
    const job = this.busy;
    if (!job || job.id !== id) return;
    this.busy = null;
    job.resolve(error ? undefined : result);
    this.pump();
  }

  /** The worker died: finish the current job on the main thread and stop using it. */
  fail() {
    const job = this.busy;
    if (!job) return;
    try { this.finish({ id: job.id, result: run(job.msg) }); } catch (err) { this.finish({ id: job.id, error: err.message }); }
  }
}

export class Compute {
  constructor() {
    // Separate lanes, so a long exponent never delays re-framing the picture.
    this.frameLane = new Lane();
    this.lyapLane = new Lane();
    // Work done ahead of time gets its own worker and never delays the others.
    this.prefetchLane = new Lane();
  }

  prefetch(msg) {
    return this.prefetchLane.request(null, msg, { background: true });
  }

  frame(key, def, values, opts, background) {
    return this.frameLane.request(key, { op: 'frame', def, values, opts }, { background });
  }

  analyze(key, def, values, opts) {
    return this.frameLane.request(key, { op: 'analyze', def, values, opts });
  }

  lyapunov(key, def, values, opts, background) {
    return this.lyapLane.request(key, { op: 'lyapunov', def, values, opts }, { background });
  }
}
