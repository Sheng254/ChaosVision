/** Runs the CPU maths (framing analysis, Lyapunov exponents) off the main thread. */

import { buildSystem, analyze, frameInfo } from './system.js';
import { largestLyapunov } from './lyapunov.js';

const systems = new Map();

function system(def) {
  const key = JSON.stringify(def);
  let sys = systems.get(key);
  if (!sys) {
    sys = buildSystem(def);
    systems.set(key, sys);
    if (systems.size > 48) systems.delete(systems.keys().next().value);
  }
  return sys;
}

export function run({ op, def, values, opts }) {
  const sys = system(def);
  if (op === 'frame') return frameInfo(sys, values, opts);
  if (op === 'analyze') return analyze(sys, values, opts);
  if (op === 'lyapunov') {
    const lambda = largestLyapunov(sys, values, opts);
    return { lambda, span: (opts.steps || 20000) * sys.dt };
  }
  throw new Error(`Unknown operation ${op}`);
}

if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = (e) => {
    const { id } = e.data;
    try {
      self.postMessage({ id, result: run(e.data) });
    } catch (err) {
      self.postMessage({ id, error: err.message });
    }
  };
}
