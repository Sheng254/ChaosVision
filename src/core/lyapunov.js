/**
 * Largest Lyapunov exponent by the two-trajectory method of Benettin et al.:
 * follow a reference orbit and a neighbour a distance d0 away, and after every
 * step record the log of the stretch and pull the neighbour back to d0.
 *
 * Units: per unit time for flows, per iteration for maps (natural log).
 * Returns NaN when the orbit escapes to infinity.
 */
export function largestLyapunov(sys, p, { transient = 2000, steps = 20000, d0 = 1e-8 } = {}) {
  const n = sys.n;
  const a = sys.init(p);
  const b = new Float64Array(n);
  const LIMIT = 1e7;

  for (let i = 0; i < transient; i++) {
    sys.step(a, p);
    for (let k = 0; k < n; k++) if (!(Math.abs(a[k]) < LIMIT)) return NaN;
  }

  b.set(a);
  b[0] += d0;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    // Step both without wrapping so the separation is measured in the unwrapped space.
    sys.step(a, p, sys.dt, false);
    sys.step(b, p, sys.dt, false);
    let q = 0;
    for (let k = 0; k < n; k++) { const d = b[k] - a[k]; q += d * d; }
    const dist = Math.sqrt(q);
    if (!isFinite(dist)) return NaN;
    if (dist === 0) {
      sum += Math.log(1e-16);
      b.set(a); b[0] += d0;
    } else {
      sum += Math.log(dist / d0);
      const r = d0 / dist;
      for (let k = 0; k < n; k++) b[k] = a[k] + (b[k] - a[k]) * r;
    }
    // Wrap the reference and carry the neighbour with it.
    for (let k = 0; k < n; k++) {
      const w = sys.wrap[k];
      if (w) { const shift = w * Math.floor(a[k] / w + 0.5); a[k] -= shift; b[k] -= shift; }
    }
    for (let k = 0; k < n; k++) if (!(Math.abs(a[k]) < LIMIT)) return NaN;
  }
  return sum / (steps * sys.dt);
}

/** Names the regime an exponent implies. `span` is the averaging time, used as the noise floor. */
export function classify(lambda, sys, span) {
  if (!isFinite(lambda)) return { key: 'escape', label: 'escapes to infinity' };
  const eps = Math.max(0.004, 2.5 / span);
  if (lambda > eps) return { key: 'chaos', label: 'chaotic' };
  if (lambda < -eps) return { key: 'order', label: sys.kind === 'ode' ? 'settles to a point' : 'periodic' };
  return { key: 'edge', label: sys.kind === 'ode' ? 'periodic orbit' : 'quasi-periodic' };
}
