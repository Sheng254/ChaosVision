/**
 * Built-in systems. Each one is here because it shows a different way that order
 * turns into chaos; `why` says which, in a few words, for the system picker.
 * Equations are plain expression strings (see expr.js); every
 * identifier that is not a state variable is a parameter.
 *
 * `atlas` names the two parameters mapped by default. Default parameter values are
 * the ones the published Lyapunov exponents in tests/core.test.js refer to.
 */

const TAU = 6.283185307179586;

// Double pendulum, unit lengths, first mass 1, second mass m (standard Lagrangian form).
const dpDen = '(2 + m - m*cos(2*θ1 - 2*θ2))';

export const CATALOG = [
  {
    id: 'lorenz', why: 'the first chaotic system, from a weather model', name: 'Lorenz', kind: 'ode',
    credit: 'Edward Lorenz, 1963',
    blurb: 'Three equations cut down from a model of convection. The first system shown to be deterministic yet unpredictable.',
    vars: ['x', 'y', 'z'],
    eqs: ['σ(y - x)', 'x(ρ - z) - y', 'x*y - β*z'],
    init: ['0.1', '0', '0'],
    params: {
      σ: { value: 10, min: 0, max: 30, label: 'Prandtl number' },
      ρ: { value: 28, min: 0, max: 120, label: 'Rayleigh number' },
      β: { value: 8 / 3, min: 0.1, max: 6, label: 'aspect ratio' }
    },
    atlas: ['ρ', 'σ'], dt: 0.005, rate: 1.4
  },
  {
    id: 'rossler', why: 'a simple loop that turns chaotic', name: 'Rössler', kind: 'ode',
    credit: 'Otto Rössler, 1976',
    blurb: 'A single nonlinear term is enough: a spiral that is lifted, folded and fed back into itself.',
    vars: ['x', 'y', 'z'],
    eqs: ['-y - z', 'x + a*y', 'b + z(x - c)'],
    init: ['1', '1', '0'],
    params: {
      a: { value: 0.2, min: 0.02, max: 0.55 },
      b: { value: 0.2, min: 0.02, max: 2 },
      c: { value: 5.7, min: 1, max: 30 }
    },
    atlas: ['c', 'a'], dt: 0.02, rate: 9
  },
  {
    id: 'thomas', why: 'one setting takes it from still to chaotic', name: 'Thomas', kind: 'ode',
    credit: 'René Thomas, 1999',
    blurb: 'Cyclically symmetric, with one parameter: damping. Lower it and the orbit wanders a three-dimensional lattice.',
    vars: ['x', 'y', 'z'],
    eqs: ['sin(y) - b*x', 'sin(z) - b*y', 'sin(x) - b*z'],
    init: ['x0', '1.1', '0'],
    params: {
      b: { value: 0.18, min: 0.02, max: 0.4, label: 'damping' },
      x0: { value: 0.1, min: -4, max: 4, label: 'starting x' }
    },
    atlas: ['b', 'x0'], dt: 0.05, rate: 14
  },
  {
    id: 'halvorsen', why: 'three matching arms that never repeat', name: 'Halvorsen', kind: 'ode',
    credit: 'Arne Dehli Halvorsen, in Sprott 2003',
    blurb: 'Three identical equations with the variables rotated. The attractor has three-fold symmetry about the diagonal.',
    vars: ['x', 'y', 'z'],
    eqs: ['-a*x - b*y - b*z - y^2', '-a*y - b*z - b*x - z^2', '-a*z - b*x - b*y - x^2'],
    init: ['-5', '0', '0'],
    params: {
      a: { value: 1.27, min: 0.8, max: 3 },
      b: { value: 4, min: 2, max: 6 }
    },
    atlas: ['a', 'b'], dt: 0.005, rate: 1.4
  },
  {
    id: 'duffing', why: 'a spring pushed back and forth', name: 'Duffing oscillator', kind: 'ode',
    credit: 'Georg Duffing, 1918; chaos shown by Yoshisuke Ueda, 1961',
    blurb: 'A driven, damped mass in a double-well potential. Push harder and its response stops repeating.',
    vars: ['x', 'v', 'φ'],
    eqs: ['v', '-δ*v - α*x - β*x^3 + γ*cos(φ)', 'ω'],
    init: ['0.1', '0', '0'],
    view: ['x', 'v', '1.2*sin(φ)'],
    wrap: [0, 0, TAU],
    camera: { yaw: 0.35, pitch: 1.05 },
    params: {
      γ: { value: 0.5, min: 0, max: 1, label: 'drive strength' },
      ω: { value: 1.2, min: 0.4, max: 2, label: 'drive frequency' },
      δ: { value: 0.3, min: 0.02, max: 0.6, label: 'damping' },
      α: { value: -1, min: -2, max: 1, label: 'linear stiffness' },
      β: { value: 1, min: 0.2, max: 2, label: 'cubic stiffness' }
    },
    atlas: ['γ', 'ω'], dt: 0.01, rate: 7
  },
  {
    id: 'pendulum', why: 'a pendulum hanging from a pendulum', name: 'Double pendulum', kind: 'ode',
    credit: 'Classical mechanics',
    blurb: 'A pendulum hung from a pendulum. The map shows which starting angles lead to chaos; the cloud is every place the tip of the second arm goes.',
    vars: ['θ1', 'θ2', 'ω1', 'ω2'],
    eqs: [
      'ω1',
      'ω2',
      `(-g(2 + m)sin(θ1) - m*g*sin(θ1 - 2*θ2) - 2*sin(θ1 - θ2)*m*(ω2^2 + ω1^2*cos(θ1 - θ2))) / ${dpDen}`,
      `(2*sin(θ1 - θ2)*(ω1^2*(1 + m) + g(1 + m)cos(θ1) + ω2^2*m*cos(θ1 - θ2))) / ${dpDen}`
    ],
    // Shown with the usual shorthand for the angle difference and the shared denominator.
    shown: [
      'ω1',
      'ω2',
      '(−g(2 + m)sin(θ1) − m·g·sin(θ1 − 2θ2) − 2m·sin(Δ)(ω2² + ω1²cos(Δ))) / D',
      '2sin(Δ)(ω1²(1 + m) + g(1 + m)cos(θ1) + m·ω2²cos(Δ)) / D',
      'Δ = θ1 − θ2, D = 2 + m − m·cos(2Δ)'
    ],
    init: ['A', 'B', '0', '0'],
    // The tip of the second arm, seen from the front; depth is how fast that arm is turning.
    view: ['sin(θ1) + sin(θ2)', '0.12*ω2', '-cos(θ1) - cos(θ2)'],
    camera: { yaw: 0.3, pitch: 0.12 },
    wrap: [TAU, TAU, 0, 0],
    seed: 'point',
    params: {
      A: { value: 2.0, min: -3.14159, max: 3.14159, label: 'first arm start angle' },
      B: { value: 2.5, min: -3.14159, max: 3.14159, label: 'second arm start angle' },
      g: { value: 9.81, min: 1, max: 25, label: 'gravity' },
      m: { value: 1, min: 0.1, max: 4, label: 'mass ratio' }
    },
    atlas: ['A', 'B'], dt: 0.004, rate: 2.5
  },
  {
    id: 'chen', why: 'like Lorenz, but more tangled', name: 'Chen', kind: 'ode',
    credit: 'Guanrong Chen & Tetsushi Ueta, 1999',
    blurb: 'Found while trying to make a chaotic system out of a tame one. Close kin to Lorenz, but it stretches more than twice as fast.',
    vars: ['x', 'y', 'z'],
    eqs: ['a(y - x)', '(c - a)x - x*z + c*y', 'x*y - b*z'],
    init: ['-10', '0', '37'],
    params: {
      a: { value: 35, min: 30, max: 45 },
      b: { value: 3, min: 1, max: 5 },
      c: { value: 28, min: 18, max: 30 }
    },
    atlas: ['c', 'a'], dt: 0.002, rate: 0.6
  },
  {
    id: 'chua', why: 'chaos from an electronic circuit', name: 'Chua circuit', kind: 'ode',
    credit: 'Leon Chua, 1983',
    blurb: 'Two capacitors, an inductor and one nonlinear resistor. The first circuit proved to be chaotic; its attractor is the double scroll.',
    vars: ['x', 'y', 'z'],
    eqs: ['α(y - x - (b*x + (a - b)/2*(abs(x + 1) - abs(x - 1))))', 'x - y + z', '-β*y'],
    init: ['0', '0', '0.6'],
    params: {
      α: { value: 9, min: 6, max: 11, label: 'capacitor ratio' },
      β: { value: 100 / 7, min: 10, max: 20, label: 'inductor' },
      a: { value: -8 / 7, min: -1.4, max: -1, label: 'inner slope' },
      b: { value: -5 / 7, min: -0.9, max: -0.5, label: 'outer slope' }
    },
    atlas: ['α', 'β'], dt: 0.01, rate: 6
  },
  {
    id: 'rikitake', why: 'how Earth’s magnetic field can flip', name: 'Rikitake dynamo', kind: 'ode',
    credit: 'Tsuneji Rikitake, 1958',
    blurb: 'Two coupled disc dynamos, a toy model of the Earth’s core. The current circles one way for a while, then reverses without warning.',
    vars: ['x', 'y', 'z'],
    eqs: ['-μ*x + z*y', '-μ*y + (z - a)x', '1 - x*y'],
    init: ['1', '0', '0.6'],
    params: {
      μ: { value: 2, min: 0.5, max: 4, label: 'resistance' },
      a: { value: 5, min: 0, max: 8, label: 'speed difference' }
    },
    atlas: ['μ', 'a'], dt: 0.005, rate: 3
  },
  {
    id: 'aizawa', why: 'a ball with a tube through it', name: 'Aizawa', kind: 'ode',
    credit: 'Yoji Aizawa, 1982; this form due to William Langford',
    blurb: 'Orbits wind round a sphere, then shoot up a narrow tube through its middle and start again.',
    vars: ['x', 'y', 'z'],
    eqs: ['(z - b)x - d*y', 'd*x + (z - b)y', 'c + a*z - z^3/3 - (x^2 + y^2)(1 + e*z) + f*z*x^3'],
    init: ['0.1', '0', '0'],
    params: {
      a: { value: 0.95, min: 0.5, max: 1.1 },
      b: { value: 0.7, min: 0.4, max: 1 },
      c: { value: 0.6, min: 0.3, max: 0.9 },
      d: { value: 3.5, min: 1, max: 6, label: 'spin' },
      e: { value: 0.25, min: 0, max: 0.6 },
      f: { value: 0.1, min: 0, max: 0.3 }
    },
    atlas: ['a', 'c'], dt: 0.01, rate: 3
  },
  {
    id: 'dadras', why: 'two, three or four wings from one setting', name: 'Dadras', kind: 'ode',
    credit: 'Sara Dadras & Hamid Reza Momeni, 2009',
    blurb: 'Depending on one parameter this system draws two, three or four wings.',
    vars: ['x', 'y', 'z'],
    eqs: ['y - a*x + b*y*z', 'c*y - x*z + z', 'd*x*y - e*z'],
    init: ['1.1', '2.1', '-2'],
    params: {
      a: { value: 3, min: 1, max: 5 },
      b: { value: 2.7, min: 1, max: 4 },
      c: { value: 1.7, min: 0.5, max: 5 },
      d: { value: 2, min: 1, max: 3 },
      e: { value: 9, min: 4, max: 12 }
    },
    atlas: ['c', 'e'], dt: 0.005, rate: 2
  },
  {
    id: 'jerk', why: 'the simplest chaotic system known', name: 'Sprott jerk', kind: 'ode',
    credit: 'J. C. Sprott, 1997',
    blurb: 'One equation for the third derivative with a single squared term. Nothing simpler can be chaotic, and it is so only in a sliver of its one parameter.',
    vars: ['x', 'v', 'w'],
    eqs: ['v', 'w', '-a*w + v^2 - x'],
    init: ['x0', '0', '0.5'],
    params: {
      a: { value: 2.017, min: 2.0, max: 2.09, label: 'damping' },
      x0: { value: -0.9, min: -1.2, max: 0.6, label: 'starting x' }
    },
    atlas: ['a', 'x0'], dt: 0.01, rate: 7
  },
  {
    id: 'nosehoover', why: 'chaos that loses no energy', name: 'Nosé–Hoover', kind: 'ode',
    credit: 'Shuichi Nosé & William Hoover, 1985; Sprott’s case A',
    blurb: 'An oscillator held at a fixed temperature by a thermostat. No energy drains away, so there is no attractor: where it starts decides whether it is orderly or chaotic.',
    vars: ['x', 'y', 'z'],
    eqs: ['y', '-x + y*z', 'a - y^2'],
    init: ['0', 'y0', '0'],
    seed: 'point',
    params: {
      a: { value: 1, min: 0.2, max: 2, label: 'temperature' },
      y0: { value: 5, min: 0.2, max: 6, label: 'starting speed' }
    },
    atlas: ['y0', 'a'], dt: 0.01, rate: 6
  },
  {
    id: 'henonheiles', why: 'a star moving through a galaxy', name: 'Hénon–Heiles', kind: 'ode',
    credit: 'Michel Hénon & Carl Heiles, 1964',
    blurb: 'A star moving in the plane of a galaxy. At low energy its orbit is regular; raise the energy and more and more starting points turn chaotic.',
    vars: ['x', 'y', 'u', 'v'],
    eqs: ['u', 'v', '-x - 2*x*y', '-y - x^2 + y^2'],
    init: ['0', 'y0', 'sqrt(max(0, 2*E - y0^2 + 2*y0^3/3))', '0'],
    view: ['x', 'y', 'v'],
    seed: 'point',
    params: {
      E: { value: 0.125, min: 0.02, max: 0.166, label: 'energy' },
      y0: { value: -0.1, min: -0.35, max: 0.5, label: 'starting y' }
    },
    atlas: ['E', 'y0'], dt: 0.02, rate: 8
  },
  {
    id: 'vanderpol', why: 'a steady beat, pushed off rhythm', name: 'Forced Van der Pol', kind: 'ode',
    credit: 'Balthasar van der Pol, 1927',
    blurb: 'A circuit that oscillates on its own, driven at a second rhythm. Van der Pol heard its “irregular noise” decades before chaos had a name.',
    vars: ['x', 'v', 'φ'],
    eqs: ['v', 'μ(1 - x^2)v - x + A*sin(φ)', 'ω'],
    init: ['0.1', '0', '0'],
    view: ['x', '0.15*v', '1.2*sin(φ)'],
    wrap: [0, 0, TAU],
    camera: { yaw: 0.35, pitch: 1.05 },
    params: {
      μ: { value: 3, min: 0.5, max: 10, label: 'nonlinearity' },
      A: { value: 5, min: 0, max: 8, label: 'drive strength' },
      ω: { value: 1.788, min: 0.3, max: 3, label: 'drive frequency' }
    },
    atlas: ['A', 'ω'], dt: 0.005, rate: 6
  },
  {
    id: 'hindmarsh', why: 'a nerve cell firing in bursts', name: 'Hindmarsh–Rose neuron', kind: 'ode',
    credit: 'James Hindmarsh & Malcolm Rose, 1984',
    blurb: 'A model nerve cell. Depending on the input current it rests, fires steadily, or fires in bursts whose lengths never settle.',
    vars: ['x', 'y', 'z'],
    eqs: ['y - x^3 + 3*x^2 - z + I', '1 - 5*x^2 - y', 'r(4(x + 1.6) - z)'],
    init: ['-1.6', '-10', '2'],
    view: ['x', '0.25*y', '3*(z - 3)'],
    params: {
      I: { value: 3.25, min: 1, max: 4, label: 'input current' },
      r: { value: 0.006, min: 0.001, max: 0.03, label: 'recovery speed' }
    },
    atlas: ['I', 'r'], dt: 0.02, rate: 40,
    // The recovery variable moves on a timescale of 1/r, about 170 time units: the verdict
    // settles and averages for four times the usual run, or it reads the start-up transient.
    // (The map keeps its usual run, so here it shows only rough structure.)
    slow: 4
  },

  {
    id: 'logistic', why: 'how a population becomes unpredictable', name: 'Logistic map', kind: 'map',
    credit: 'Robert May, 1976; alternating rates by Mario Markus & Benno Hess, 1989',
    blurb: 'A population held in check by its own size. The picture is the bifurcation diagram: growth rate across, population up. The bright dots mark your rate A.',
    // The picture needs every growth rate at once, so each particle carries its own:
    // `c` is a constant that sets r = 3.4 + 1.25c, and the orbit you hear starts with r = A.
    // `x` is stored centred (x - 1/2) so that it wraps cleanly; `s` flips sign each step.
    vars: ['x', 's', 'c'],
    eqs: [
      'min(4, max(0, 3.4 + 1.25*c + (1 - sign(s))/2*(B - A)))*(x + 0.5)*(0.5 - x) - 0.5',
      '-s',
      'c'
    ],
    shown: ['r·x(1 − x)', '−s', 'c', 'r = A on odd steps and B on even steps'],
    init: ['-0.2', '1', '(A - 3.4)/1.25'],
    // Across: growth rate. Up: population. Depth: the next value, so turning it shows the parabola.
    view: ['2.4*c', '0.06*(min(4, max(0, 3.4 + 1.25*c + (1 - sign(s))/2*(B - A)))*(x + 0.5)*(0.5 - x) - 0.5)', '1.5*x'],
    wrap: [1, 0, 1],
    voice: 2,
    camera: { yaw: 0, pitch: 0.06 },
    frame: { center: [0, 0, 0], radius: 1.15 },
    seed: 'scatter',
    params: {
      A: { value: 3.7, min: 2.8, max: 4, label: 'growth rate' },
      B: { value: 3.7, min: 2.8, max: 4, label: 'growth rate, even steps' }
    },
    atlas: ['A', 'B']
  },
  {
    id: 'circle', why: 'two rhythms that sync, or fail to', name: 'Circle map', kind: 'map',
    credit: 'Vladimir Arnold, 1961',
    blurb: 'A rotation nudged once per turn, shown for every natural rotation Ω at once. Thin lines are where it locks to a rhythm; above K = 1 chaos appears between them.',
    // As in the logistic map, each particle carries its own Ω = c + 1/2.
    vars: ['θ', 'c'],
    eqs: ['θ + c + 0.5 - K/(2*pi)*sin(2*pi*θ)', 'c'],
    shown: ['θ + Ω − K/(2π)·sin(2π·θ)', 'c', 'θ is an angle in turns, so it wraps round at 1'],
    init: ['0.2', 'Ω - 0.5'],
    view: ['2.4*c', '0.06*(mod(θ + c + 1 - K/(2*pi)*sin(2*pi*θ), 1) - 0.5)', '1.6*θ'],
    wrap: [1, 1],
    voice: 2,
    camera: { yaw: 0, pitch: 0.06 },
    frame: { center: [0, 0, 0], radius: 1.25 },
    seed: 'scatter',
    params: {
      Ω: { value: 0.6, min: 0, max: 1, label: 'natural rotation' },
      K: { value: 2.5, min: 0, max: 4, label: 'nudge strength' }
    },
    atlas: ['Ω', 'K']
  },
  {
    id: 'henon', why: 'stretched and folded, over and over', name: 'Hénon', kind: 'map',
    credit: 'Michel Hénon, 1976',
    blurb: 'The simplest map with a strange attractor: stretch, fold, repeat. Zoom into the curve and it is made of curves.',
    vars: ['x', 'y'],
    eqs: ['1 - a*x^2 + y', 'b*x'],
    init: ['0.1', '0.1'],
    params: {
      a: { value: 1.4, min: 0, max: 1.6 },
      b: { value: 0.3, min: -0.3, max: 0.5 }
    },
    atlas: ['a', 'b']
  },
  {
    id: 'ikeda', why: 'laser light going round a loop', name: 'Ikeda', kind: 'map',
    credit: 'Kensuke Ikeda, 1979',
    blurb: 'Light going round a ring cavity that contains a nonlinear medium. Each pass rotates the field by an amount set by its own intensity.',
    vars: ['x', 'y'],
    eqs: [
      '1 + u(x*cos(k - p/(1 + x^2 + y^2)) - y*sin(k - p/(1 + x^2 + y^2)))',
      'u(x*sin(k - p/(1 + x^2 + y^2)) + y*cos(k - p/(1 + x^2 + y^2)))'
    ],
    init: ['0.1', '0.1'],
    params: {
      u: { value: 0.9, min: 0.5, max: 0.99, label: 'mirror reflectivity' },
      p: { value: 6, min: 1, max: 12, label: 'nonlinear phase' },
      k: { value: 0.4, min: 0, max: 1, label: 'linear phase' }
    },
    atlas: ['u', 'p']
  },
  {
    id: 'standard', why: 'pockets of order inside chaos', name: 'Standard map', kind: 'map',
    credit: 'Boris Chirikov, 1969',
    blurb: 'A kicked rotor. Nothing is lost to friction, so there is no attractor: islands of regular motion sit in a growing chaotic sea.',
    vars: ['θ', 'p'],
    eqs: ['θ + p + K*sin(θ)', 'p + K*sin(θ)'],
    init: ['θ0', 'p0'],
    wrap: [TAU, TAU],
    // Angle and momentum are both periodic, so the phase space is a torus: draw it as one.
    view: ['(2 + cos(p))*cos(θ)', '(2 + cos(p))*sin(θ)', 'sin(p)'],
    camera: { yaw: 0.4, pitch: 0.75 },
    frame: { center: [0, 0, 0], radius: 3.4 },
    seed: 'scatter',
    params: {
      K: { value: 1.1, min: 0, max: 5, label: 'kick strength' },
      p0: { value: 1.5, min: -3.14159, max: 3.14159, label: 'starting momentum' },
      θ0: { value: 0.5, min: -3.14159, max: 3.14159, label: 'starting angle' }
    },
    atlas: ['K', 'p0']
  },
  {
    id: 'clifford', why: 'many shapes from four numbers', name: 'Clifford', kind: 'map',
    credit: 'Clifford Pickover, 1988',
    blurb: 'Four numbers and two lines of trigonometry. Nearly every point of the map draws a different figure.',
    vars: ['x', 'y'],
    eqs: ['sin(a*y) + c*cos(a*x)', 'sin(b*x) + d*cos(b*y)'],
    init: ['0.1', '0.1'],
    params: {
      a: { value: -1.4, min: -3, max: 3 },
      b: { value: 1.6, min: -3, max: 3 },
      c: { value: 1.0, min: -1.5, max: 1.5 },
      d: { value: 0.7, min: -1.5, max: 1.5 }
    },
    atlas: ['a', 'b']
  },
  {
    id: 'gauss', why: 'chaos that appears, then fades', name: 'Gauss map', kind: 'map',
    credit: 'After the Gaussian bell curve; also called the mouse map',
    blurb: 'Iterating a bell curve, shown for every offset β at once. Its period doublings reverse: chaos appears, then order returns.',
    // Each particle carries its own β = 2.1c.
    vars: ['x', 'c'],
    eqs: ['exp(-α*x^2) + 2.1*c', 'c'],
    shown: ['exp(−α·x²) + β', 'c'],
    init: ['0.1', 'β/2.1'],
    view: ['2.4*c', '0.06*(exp(-α*x^2) + 2.1*c)', 'x'],
    wrap: [0, 1],
    voice: 2,
    camera: { yaw: 0, pitch: 0.06 },
    frame: { center: [0, 0, 0.4], radius: 1.7 },
    seed: 'scatter',
    params: {
      α: { value: 6.2, min: 3, max: 9, label: 'narrowness' },
      β: { value: -0.5, min: -1, max: 1, label: 'offset' }
    },
    atlas: ['β', 'α']
  },
  {
    id: 'lozi', why: 'Hénon, with straight lines', name: 'Lozi', kind: 'map',
    credit: 'René Lozi, 1978',
    blurb: 'The Hénon map with its curve replaced by a corner. Simple enough that its chaos could be proved outright.',
    vars: ['x', 'y'],
    eqs: ['1 - a*abs(x) + y', 'b*x'],
    init: ['0.1', '0.1'],
    params: {
      a: { value: 1.7, min: 0, max: 1.8 },
      b: { value: 0.5, min: -0.5, max: 0.6 }
    },
    atlas: ['a', 'b']
  },
  {
    id: 'tinkerbell', why: 'a loop with a tail', name: 'Tinkerbell', kind: 'map',
    credit: 'Named for its shape; studied by Nusse & Yorke, 1994',
    blurb: 'A quadratic map of the plane whose attractor is a closed loop with a long trailing tail.',
    vars: ['x', 'y'],
    eqs: ['x^2 - y^2 + a*x + b*y', '2*x*y + c*x + d*y'],
    init: ['-0.72', '-0.64'],
    params: {
      a: { value: 0.9, min: 0, max: 1 },
      b: { value: -0.6013, min: -0.8, max: -0.3 },
      c: { value: 2, min: 1.5, max: 2.3 },
      d: { value: 0.5, min: 0.2, max: 0.7 }
    },
    atlas: ['a', 'b']
  },
  {
    id: 'dejong', why: 'fine, thread-like patterns', name: 'De Jong', kind: 'map',
    credit: 'Peter de Jong, 1987',
    blurb: 'A cousin of the Clifford map. Its figures look like folded cloth.',
    vars: ['x', 'y'],
    eqs: ['sin(a*y) - cos(b*x)', 'sin(c*x) - cos(d*y)'],
    init: ['0.1', '0.1'],
    params: {
      a: { value: 1.641, min: -3, max: 3 },
      b: { value: 1.902, min: -3, max: 3 },
      c: { value: 0.316, min: -3, max: 3 },
      d: { value: 1.525, min: -3, max: 3 }
    },
    atlas: ['a', 'b']
  },
  {
    id: 'gumowski', why: 'shapes that look alive', name: 'Gumowski–Mira', kind: 'map',
    credit: 'Igor Gumowski & Christian Mira, 1980',
    blurb: 'Devised at CERN to study particle orbits in accelerators. A small change of μ turns one creature into another.',
    vars: ['x', 'y'],
    eqs: [
      'y + a(1 - b*y^2)y + μ*x + 2(1 - μ)x^2/(1 + x^2)',
      '-x + μ*(y + a(1 - b*y^2)y + μ*x + 2(1 - μ)x^2/(1 + x^2)) + 2(1 - μ)(y + a(1 - b*y^2)y + μ*x + 2(1 - μ)x^2/(1 + x^2))^2/(1 + (y + a(1 - b*y^2)y + μ*x + 2(1 - μ)x^2/(1 + x^2))^2)'
    ],
    shown: ['y + a(1 − b·y²)y + f(x)', '−x + f(x′)', 'f(x) = μ·x + 2(1 − μ)x² / (1 + x²)'],
    init: ['0.1', '0.1'],
    params: {
      μ: { value: -0.496, min: -1, max: 1 },
      a: { value: 0.008, min: 0, max: 0.05 },
      b: { value: 0.05, min: 0, max: 0.2 }
    },
    atlas: ['μ', 'a']
  }
];


export const TEMPLATES = {
  map: {
    id: 'custom', name: 'Untitled map', kind: 'map',
    vars: ['x', 'y'],
    eqs: ['sin(a*y) + c*cos(a*x)', 'sin(b*x) + d*cos(b*y)'],
    init: ['0.1', '0.1'],
    params: { a: { value: 1.7, min: -3, max: 3 }, b: { value: 1.7, min: -3, max: 3 }, c: { value: 0.6, min: -1.5, max: 1.5 }, d: { value: 1.2, min: -1.5, max: 1.5 } }
  },
  ode: {
    id: 'custom', name: 'Untitled flow', kind: 'ode',
    vars: ['x', 'y', 'z'],
    eqs: ['a*y*z', 'x - b*y', 'c - x*y'],
    init: ['0.05', '0.05', '0.05'],
    params: { a: { value: 1, min: 0.2, max: 3 }, b: { value: 1, min: 0.2, max: 3 }, c: { value: 1, min: 0.2, max: 3 } },
    dt: 0.01, rate: 5
  }
};

export const findSystem = (id) => CATALOG.find(s => s.id === id);
