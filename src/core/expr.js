/**
 * Expression language shared by every part of the app.
 *
 * One source string is parsed once into an AST, and that AST is turned into
 *   - a JavaScript closure (CPU analysis, tests, the audio worklet),
 *   - a GLSL expression (the particle simulation and the Lyapunov atlas),
 *   - readable math text (the equation display).
 * No eval / new Function is used anywhere.
 */

const FUNCS = {
  sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan],
  asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan],
  sinh: [1, Math.sinh], cosh: [1, Math.cosh], tanh: [1, Math.tanh],
  exp: [1, Math.exp], log: [1, Math.log], ln: [1, Math.log], sqrt: [1, Math.sqrt],
  abs: [1, Math.abs], sign: [1, Math.sign], floor: [1, Math.floor], ceil: [1, Math.ceil],
  min: [2, Math.min], max: [2, Math.max], pow: [2, Math.pow], atan2: [2, Math.atan2],
  mod: [2, (a, b) => a - b * Math.floor(a / b)]
};

const CONSTS = { pi: Math.PI, 'π': Math.PI, tau: 2 * Math.PI, 'τ': 2 * Math.PI };

export const FUNCTION_NAMES = Object.keys(FUNCS);

const IDENT_START = /[A-Za-z_Ͱ-Ͽ]/;
const IDENT_PART = /[A-Za-z0-9_Ͱ-Ͽ]/;

function tokenize(src) {
  const s = src.replace(/[−–]/g, '-').replace(/[·×]/g, '*').replace(/÷/g, '/');
  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(s.slice(i));
      if (!m) throw new Error(`Unexpected "." at position ${i + 1}`);
      tokens.push({ t: 'num', v: parseFloat(m[0]) });
      i += m[0].length;
      continue;
    }
    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < s.length && IDENT_PART.test(s[j])) j++;
      tokens.push({ t: 'id', v: s.slice(i, j) });
      i = j;
      continue;
    }
    if ('+-*/^(),'.includes(ch)) { tokens.push({ t: ch }); i++; continue; }
    if (ch === '²' || ch === '³') {
      tokens.push({ t: '^' }, { t: 'num', v: ch === '²' ? 2 : 3 });
      i++;
      continue;
    }
    throw new Error(`Unexpected "${ch}"`);
  }
  return tokens;
}

export function parse(src) {
  if (typeof src !== 'string' || !src.trim()) throw new Error('Empty expression');
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  function expr() {
    let a = term();
    while (peek() && (peek().t === '+' || peek().t === '-')) {
      const op = next().t;
      a = { t: 'bin', op, a, b: term() };
    }
    return a;
  }

  function term() {
    let a = unary();
    for (;;) {
      const tk = peek();
      if (!tk) break;
      if (tk.t === '*' || tk.t === '/') {
        next();
        a = { t: 'bin', op: tk.t, a, b: unary() };
      } else if (tk.t === 'num' || tk.t === 'id' || tk.t === '(') {
        a = { t: 'bin', op: '*', a, b: power() }; // implicit multiplication
      } else break;
    }
    return a;
  }

  function unary() {
    const tk = peek();
    if (tk && tk.t === '-') { next(); return { t: 'neg', a: unary() }; }
    if (tk && tk.t === '+') { next(); return unary(); }
    return power();
  }

  function power() {
    const base = primary();
    if (peek() && peek().t === '^') {
      next();
      return { t: 'bin', op: '^', a: base, b: unary() };
    }
    return base;
  }

  function primary() {
    const tk = next();
    if (!tk) throw new Error('Expression ends early');
    if (tk.t === 'num') return { t: 'num', v: tk.v };
    if (tk.t === '(') {
      const e = expr();
      if (!peek() || next().t !== ')') throw new Error('Missing ")"');
      return e;
    }
    if (tk.t === 'id') {
      if (tk.v in CONSTS) return { t: 'num', v: CONSTS[tk.v], name: tk.v };
      if (tk.v in FUNCS && peek() && peek().t === '(') {
        next();
        const args = [expr()];
        while (peek() && peek().t === ',') { next(); args.push(expr()); }
        if (!peek() || next().t !== ')') throw new Error(`Missing ")" after ${tk.v}(`);
        if (args.length !== FUNCS[tk.v][0]) {
          throw new Error(`${tk.v}() takes ${FUNCS[tk.v][0]} argument${FUNCS[tk.v][0] > 1 ? 's' : ''}`);
        }
        return { t: 'call', fn: tk.v, args };
      }
      return { t: 'var', name: tk.v };
    }
    throw new Error(`Unexpected "${tk.t}"`);
  }

  const ast = expr();
  if (pos < tokens.length) throw new Error(`Unexpected "${tokens[pos].v ?? tokens[pos].t}"`);
  return ast;
}

/** Collects every identifier used in the AST into `out` (a Set). */
export function identifiers(ast, out = new Set()) {
  switch (ast.t) {
    case 'var': out.add(ast.name); break;
    case 'neg': identifiers(ast.a, out); break;
    case 'bin': identifiers(ast.a, out); identifiers(ast.b, out); break;
    case 'call': ast.args.forEach(a => identifiers(a, out)); break;
  }
  return out;
}

/**
 * Compiles to a closure (s, p) => number.
 * resolve(name) returns { kind: 's' | 'p', i } for state variables and parameters.
 */
export function compile(ast, resolve) {
  switch (ast.t) {
    case 'num': { const v = ast.v; return () => v; }
    case 'var': {
      const r = resolve(ast.name);
      const i = r.i;
      return r.kind === 's' ? (s) => s[i] : (s, p) => p[i];
    }
    case 'neg': { const a = compile(ast.a, resolve); return (s, p) => -a(s, p); }
    case 'bin': {
      const a = compile(ast.a, resolve);
      const b = compile(ast.b, resolve);
      switch (ast.op) {
        case '+': return (s, p) => a(s, p) + b(s, p);
        case '-': return (s, p) => a(s, p) - b(s, p);
        case '*': return (s, p) => a(s, p) * b(s, p);
        case '/': return (s, p) => a(s, p) / b(s, p);
        default: {
          if (ast.b.t === 'num' && ast.b.v === 2) return (s, p) => { const v = a(s, p); return v * v; };
          if (ast.b.t === 'num' && ast.b.v === 3) return (s, p) => { const v = a(s, p); return v * v * v; };
          return (s, p) => Math.pow(a(s, p), b(s, p));
        }
      }
    }
    case 'call': {
      const fn = FUNCS[ast.fn][1];
      const args = ast.args.map(x => compile(x, resolve));
      if (args.length === 1) { const a = args[0]; return (s, p) => fn(a(s, p)); }
      const a = args[0], b = args[1];
      return (s, p) => fn(a(s, p), b(s, p));
    }
  }
  throw new Error('Bad expression');
}

function glslNumber(v) {
  if (!isFinite(v)) return '0.0';
  let s = Number.isInteger(v) && Math.abs(v) < 1e15 ? v.toFixed(1) : String(v);
  if (!/[.e]/.test(s)) s += '.0';
  return v < 0 ? `(${s})` : s;
}

const GLSL_FN = { ln: 'log', atan2: 'atan' };

/** Emits a GLSL ES 3.00 float expression. resolve(name) returns the GLSL text for an identifier. */
export function toGLSL(ast, resolve) {
  switch (ast.t) {
    case 'num': return glslNumber(ast.v);
    case 'var': return resolve(ast.name);
    case 'neg': return `(-${toGLSL(ast.a, resolve)})`;
    case 'bin': {
      const a = toGLSL(ast.a, resolve);
      if (ast.op === '^') {
        if (ast.b.t === 'num' && Number.isInteger(ast.b.v) && ast.b.v >= 0 && ast.b.v <= 6) {
          if (ast.b.v === 0) return '1.0';
          return `(${Array(ast.b.v).fill(`(${a})`).join('*')})`;
        }
        return `pow(${a}, ${toGLSL(ast.b, resolve)})`;
      }
      return `(${a} ${ast.op} ${toGLSL(ast.b, resolve)})`;
    }
    case 'call': {
      const args = ast.args.map(x => toGLSL(x, resolve)).join(', ');
      return `${GLSL_FN[ast.fn] || ast.fn}(${args})`;
    }
  }
  throw new Error('Bad expression');
}

const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, neg: 3, '^': 4 };
const SUP = { 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶' };

function fmtNum(v) {
  if (Number.isInteger(v)) return String(v);
  return String(parseFloat(v.toPrecision(6)));
}

/** Renders the AST as readable math: σ(y − x), x², implicit products. */
export function toText(ast, parentPrec = 0, right = false) {
  let s, prec;
  switch (ast.t) {
    case 'num': return ast.name || (ast.v < 0 && parentPrec > 1 ? `(${fmtNum(ast.v)})` : fmtNum(ast.v));
    case 'var': return ast.name;
    case 'call': return `${ast.fn === 'ln' ? 'ln' : ast.fn}(${ast.args.map(a => toText(a)).join(', ')})`;
    case 'neg':
      prec = PREC.neg;
      s = `−${toText(ast.a, prec)}`;
      break;
    case 'bin': {
      prec = PREC[ast.op];
      if (ast.op === '^') {
        const base = toText(ast.a, prec + 1);
        if (ast.b.t === 'num' && SUP[ast.b.v]) s = base + SUP[ast.b.v];
        else s = `${base}^${toText(ast.b, prec)}`;
      } else if (ast.op === '*' && ast.a.t === 'var' && ast.a.name.endsWith(FN)) {
        s = `${mathName(ast.a.name)}<mo>&#x2061;</mo><mrow><mo>(</mo>${toMathML(ast.b)}<mo>)</mo></mrow>`;
      } else if (ast.op === '*') {
        const a = toText(ast.a, prec);
        const b = toText(ast.b, prec, true);
        const tight = (ast.a.t === 'num' && !/^[0-9(−]/.test(b)) || (b.startsWith('(') && ast.a.t !== 'call' && ast.a.t !== 'num');
        s = tight ? a + b : `${a}·${b}`;
      } else {
        const sym = ast.op === '-' ? ' − ' : ast.op === '+' ? ' + ' : '/';
        s = toText(ast.a, prec) + sym + toText(ast.b, prec, true);
      }
      break;
    }
  }
  const needParens = prec < parentPrec || (right && prec === parentPrec && (ast.op === '-' || ast.op === '/' || parentPrec === 2 && ast.op === '/'));
  return needParens ? `(${s})` : s;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A name as MathML: trailing digits become a subscript, so θ1 reads θ₁ and x0 reads x₀. */
export function mathName(name) {
  // "x__p" stands for x′, the next value of x in a map.
  if (name.endsWith(PRIME)) return `<mrow>${mathName(name.slice(0, -PRIME.length))}${PRIME_MO}</mrow>`;
  if (name.endsWith(FN)) return `<mi>${esc(name.slice(0, -FN.length))}</mi>`;
  const m = /^(.*?[^0-9])([0-9]+)$/.exec(name);
  const mi = (s) => `<mi>${esc(s)}</mi>`;
  return m ? `<msub>${mi(m[1])}<mn>${m[2]}</mn></msub>` : mi(name);
}

/** Write x′ as a name the parser accepts; mathName turns it back. */
export const PRIME = '__p';
/** "f__fn" marks a letter used as a function, f(x), rather than f times x. */
export const FN = '__fn';
export const PRIME_MO = '<mo lspace="0" rspace="0">′</mo>';
export const primeNames = (src) => src.replace(/′/g, PRIME);

const leftmost = (ast) => (ast.t === 'bin' ? leftmost(ast.a) : ast);

/**
 * Renders the AST as MathML (presentation markup, which browsers typeset natively):
 * real fractions, superscripts, subscripted indices and implicit products.
 */
const NAMED = new Set(['sin', 'cos', 'tan', 'sinh', 'cosh', 'tanh', 'log', 'ln']);
const THIN = '<mspace width="0.17em"></mspace>';

export function toMathML(ast, parentPrec = 0, right = false) {
  let s, prec = 9;
  switch (ast.t) {
    case 'num':
      if (ast.name) return `<mi>${esc(ast.name === 'pi' ? 'π' : ast.name === 'tau' ? 'τ' : ast.name)}</mi>`;
      s = `<mn>${fmtNum(Math.abs(ast.v))}</mn>`;
      if (ast.v < 0) { s = `<mo>−</mo>${s}`; prec = PREC.neg; }
      break;
    case 'var': return mathName(ast.name);
    case 'call': {
      const args = ast.args.map(a => toMathML(a));
      if (ast.fn === 'sqrt') return `<msqrt>${args[0]}</msqrt>`;
      if (ast.fn === 'abs') return `<mrow><mo>|</mo>${args[0]}<mo>|</mo></mrow>`;
      if (ast.fn === 'exp') return `<msup><mi>e</mi><mrow>${args[0]}</mrow></msup>`;
      if (ast.fn === 'pow') return `<msup><mrow><mo>(</mo>${args[0]}<mo>)</mo></mrow><mrow>${args[1]}</mrow></msup>`;
      // sin θ₁ reads better than sin(θ₁) when the argument is a single symbol.
      const simple = ast.args.length === 1 && NAMED.has(ast.fn) && (ast.args[0].t === 'var' || ast.args[0].t === 'num' && ast.args[0].v >= 0);
      const body = simple ? args[0] : `<mrow><mo>(</mo>${args.join('<mo>,</mo>')}<mo>)</mo></mrow>`;
      return `<mrow><mi>${esc(ast.fn)}</mi><mo>&#x2061;</mo>${simple ? THIN : ''}${body}</mrow>`;
    }
    case 'neg':
      prec = PREC.neg;
      s = `<mo>−</mo>${toMathML(ast.a, prec)}`;
      break;
    case 'bin':
      if (ast.op === '/') {
        // A fraction is its own group: no brackets needed inside or around it.
        return `<mfrac><mrow>${toMathML(ast.a)}</mrow><mrow>${toMathML(ast.b)}</mrow></mfrac>`;
      }
      prec = PREC[ast.op];
      if (ast.op === '^') {
        const base = ast.a.t === 'var' || (ast.a.t === 'num' && ast.a.v >= 0) || ast.a.t === 'call' && ast.a.fn !== 'exp'
          ? toMathML(ast.a, 0) : `<mrow><mo>(</mo>${toMathML(ast.a)}<mo>)</mo></mrow>`;
        s = `<msup>${base}<mrow>${toMathML(ast.b)}</mrow></msup>`;
      } else if (ast.op === '*' && ast.a.t === 'var' && ast.a.name.endsWith(FN)) {
        s = `${mathName(ast.a.name)}<mo>&#x2061;</mo><mrow><mo>(</mo>${toMathML(ast.b)}<mo>)</mo></mrow>`;
      } else if (ast.op === '*') {
        const a = toMathML(ast.a, prec);
        const b = toMathML(ast.b, prec, true);
        // A visible dot only where juxtaposition would misread: before a number, or after a function.
        const lb = leftmost(ast.b);
        const dot = (lb.t === 'num' && !lb.name && !(ast.b.t === 'bin' && PREC[ast.b.op] < prec)) || ast.a.t === 'call';
        // A thin space sets a function name apart from what multiplies it: m sin Δ, not msinΔ.
        const fnNext = lb.t === 'call' && !['sqrt', 'abs', 'pow', 'exp'].includes(lb.fn);
        s = a + (dot ? '<mo>·</mo>' : `<mo>&#x2062;</mo>${fnNext ? THIN : ''}`) + b;
      } else {
        s = toMathML(ast.a, prec) + `<mo>${ast.op === '-' ? '−' : '+'}</mo>` + toMathML(ast.b, prec, true);
      }
      break;
  }
  const needParens = prec < parentPrec || (right && prec === parentPrec && ast.op === '-');
  return needParens ? `<mrow><mo>(</mo>${s}<mo>)</mo></mrow>` : `<mrow>${s}</mrow>`;
}
