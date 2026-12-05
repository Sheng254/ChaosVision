import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, compile, toGLSL, toText } from '../src/core/expr.js';
import { buildSystem, analyze } from '../src/core/system.js';
import { largestLyapunov } from '../src/core/lyapunov.js';
import { CATALOG, TEMPLATES, findSystem } from '../src/core/catalog.js';

const evalExpr = (src, scope = {}) => {
  const names = Object.keys(scope);
  const fn = compile(parse(src), (n) => {
    if (!names.includes(n)) throw new Error(`unknown ${n}`);
    return { kind: 'p', i: names.indexOf(n) };
  });
  return fn([], names.map(n => scope[n]));
};

test('parser: precedence, implicit products, functions', () => {
  assert.equal(evalExpr('1 + 2*3'), 7);
  assert.equal(evalExpr('-2^2'), -4);
  assert.equal(evalExpr('2^-1'), 0.5);
  assert.equal(evalExpr('2x', { x: 4 }), 8);
  assert.equal(evalExpr('a(b - 1)', { a: 3, b: 5 }), 12);
  assert.equal(evalExpr('(a + 1)(a - 1)', { a: 3 }), 8);
  assert.equal(evalExpr('x² − 1', { x: 3 }), 8);
  assert.equal(evalExpr('mod(-1, 3)'), 2);
  assert.ok(Math.abs(evalExpr('sin(pi/2) + cos(0)') - 2) < 1e-12);
  assert.throws(() => parse('2 +'));
  assert.throws(() => parse('sin(1, 2)'));
  assert.throws(() => parse('(1'));
});

test('GLSL and text output', () => {
  const r = (n) => n;
  assert.equal(toGLSL(parse('2x^2'), r), '(2.0 * ((x)*(x)))');
  assert.equal(toGLSL(parse('atan2(y, x)'), r), 'atan(y, x)');
  assert.equal(toText(parse('σ*(y - x)')), 'σ(y − x)');
  assert.equal(toText(parse('x*y - β*z')), 'x·y − β·z');
  assert.equal(toText(parse('a - (b - c)')), 'a − (b − c)');
});

test('every catalog system builds and stays bounded at its defaults', () => {
  for (const def of [...CATALOG, TEMPLATES.map, TEMPLATES.ode]) {
    const sys = buildSystem(def);
    const info = analyze(sys, sys.values());
    assert.equal(info.escaped, false, `${def.id} escapes`);
    assert.ok(info.radius > 0 && isFinite(info.radius), `${def.id} radius`);
    for (const axis of def.atlas || []) assert.ok(sys.paramNames.includes(axis), `${def.id} atlas axis ${axis}`);
  }
});

// Published largest Lyapunov exponents (natural log; per unit time for flows, per iteration for maps).
const PUBLISHED = [
  ['lorenz', 0.9056, 0.03, 'Sprott 2003'],
  ['rossler', 0.0714, 0.008, 'Sprott 2003'],
  ['halvorsen', 0.7899, 0.03, 'Sprott 2003'],
  ['thomas', 0.0349, 0.006, 'Sprott 2003'],
  ['henon', 0.4192, 0.01, 'Sprott 2003'],
  ['ikeda', 0.507, 0.02, 'Sprott 2003'],
  ['chen', 2.0272, 0.06, 'Sprott 2003'],
  ['chua', 0.3271, 0.02, 'Sprott 2003'],
  ['jerk', 0.0551, 0.006, 'Sprott 1997'],
  ['lozi', 0.4702, 0.01, 'Sprott 2003']
];

for (const [id, expected, tol, source] of PUBLISHED) {
  test(`${id}: largest Lyapunov exponent matches ${source}`, () => {
    const sys = buildSystem(findSystem(id));
    const steps = sys.kind === 'map' ? 400000 : Math.min(1.5e6, Math.round((id === 'thomas' ? 60000 : 6000) / sys.dt));
    const lambda = largestLyapunov(sys, sys.values(), { transient: 5000, steps });
    assert.ok(Math.abs(lambda - expected) < tol, `${id}: got ${lambda.toFixed(4)}, expected ${expected}`);
  });
}

test('regimes: known ordered and chaotic settings are told apart', () => {
  const lorenz = buildSystem(findSystem('lorenz'));
  assert.ok(largestLyapunov(lorenz, lorenz.values({ ρ: 10 }), { steps: 40000 }) < -0.05, 'Lorenz ρ=10 settles');
  const henon = buildSystem(findSystem('henon'));
  assert.ok(largestLyapunov(henon, henon.values({ a: 0.5 })) < -0.05, 'Hénon a=0.5 is periodic');
  assert.ok(Number.isNaN(largestLyapunov(henon, henon.values({ a: 2.5 }))), 'Hénon a=2.5 escapes');
  for (const id of ['duffing', 'pendulum', 'clifford', 'logistic', 'circle', 'rikitake', 'aizawa', 'dadras', 'henonheiles', 'vanderpol', 'gauss', 'tinkerbell', 'dejong', 'gumowski']) {
    const sys = buildSystem(findSystem(id));
    const lambda = largestLyapunov(sys, sys.values(), { steps: 60000 });
    assert.ok(lambda > 0.01, `${id} should be chaotic at defaults, got ${lambda}`);
  }
});

test('logistic map: exact values', () => {
  const sys = buildSystem(findSystem('logistic'));
  // With A = B = 4 this is the fully chaotic logistic map, whose exponent is exactly ln 2.
  const chaotic = largestLyapunov(sys, sys.values({ A: 4, B: 4 }), { steps: 200000 });
  assert.ok(Math.abs(chaotic - Math.LN2) < 0.005, `got ${chaotic}`);
  // A = B = 3.2 is the period-2 window.
  assert.ok(largestLyapunov(sys, sys.values({ A: 3.2, B: 3.2 })) < -0.5);
  // The alternating case that gives the Markus–Lyapunov picture its structure still resolves.
  assert.ok(isFinite(largestLyapunov(sys, sys.values({ A: 2.9, B: 3.9 }))));
});

test('circle map: mode-locked below K = 1, chaotic above', () => {
  const sys = buildSystem(findSystem('circle'));
  assert.ok(largestLyapunov(sys, sys.values({ Ω: 0.5, K: 0.9 })) < -0.1);
  assert.ok(largestLyapunov(sys, sys.values({ Ω: 0.6, K: 2.5 })) > 0.1);
});

test('worker maths: frame, analyze and exponent match the direct calls', async () => {
  const { run } = await import('../src/core/worker.js');
  const { computeDef, frameInfo } = await import('../src/core/system.js');
  const def = findSystem('lorenz');
  const sys = buildSystem(def);
  const cdef = computeDef(def);
  const p = sys.values();
  const viaWorker = run({ op: 'frame', def: cdef, values: p });
  const direct = frameInfo(buildSystem(def), p);
  assert.deepEqual(viaWorker.center, direct.center);
  assert.equal(viaWorker.escapes, false);
  const ly = run({ op: 'lyapunov', def: cdef, values: p, opts: { transient: 1000, steps: 20000 } });
  assert.ok(Math.abs(ly.lambda - 0.906) < 0.1, `λ = ${ly.lambda}`);
  assert.equal(ly.span, 20000 * sys.dt);
});

test('analyze: a time limit cuts sampling short but still frames the orbit', () => {
  const sys = buildSystem(findSystem('pendulum'));
  const t = performance.now();
  const quick = analyze(sys, sys.values(), { transient: 300, samples: 200000, ms: 5 });
  assert.ok(performance.now() - t < 200);
  assert.ok(quick.radius > 0 && !quick.escaped);
});

test('frameInfo: an escaping start is framed from the defaults and flagged', async () => {
  const { frameInfo } = await import('../src/core/system.js');
  const sys = buildSystem(findSystem('henon'));
  const info = frameInfo(sys, [3, 0.3]);
  assert.equal(info.escapes, true);
  assert.equal(info.escaped, false);
});

test('toMathML: fractions, subscripts, function spacing, primes and named functions', async () => {
  const { toMathML, primeNames } = await import('../src/core/expr.js');
  const m = (s) => toMathML(parse(primeNames(s)));
  assert.match(m('a/b'), /<mfrac>/);
  assert.match(m('θ1'), /<msub><mi>θ<\/mi><mn>1<\/mn><\/msub>/);
  assert.match(m('m*sin(x)'), /<mspace[^>]*><\/mspace><mrow><mi>sin<\/mi>/);
  assert.match(m('x′'), /<mi>x<\/mi><mo[^>]*>′<\/mo>/);
  assert.match(m('f__fn(x)'), /<mi>f<\/mi><mo>&#x2061;<\/mo><mrow><mo>\(<\/mo>/);
  // Every catalogue equation typesets without throwing.
  for (const def of CATALOG) for (const e of def.eqs) assert.ok(toMathML(parse(e)).length > 0);
});
