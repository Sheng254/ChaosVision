/** Shareable state in the URL hash: system, parameter values, map axes, and custom equations. */

const b64 = {
  encode(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    bytes.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },
  decode(s) {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  }
};

const CUSTOM_KEYS = ['name', 'kind', 'vars', 'eqs', 'init', 'view', 'wrap', 'seed', 'dt', 'rate'];

export function encodeState({ def, sys, values, axes }) {
  const q = new URLSearchParams();
  q.set('s', def.id);
  q.set('p', sys.paramNames.map(n => parseFloat(values[n].toPrecision(7))).join(','));
  if (axes) q.set('ax', axes.join(','));
  if (def.id === 'custom') {
    const slim = {};
    for (const k of CUSTOM_KEYS) if (def[k] !== undefined) slim[k] = def[k];
    slim.params = {};
    for (const n of sys.paramNames) {
      const m = sys.params[n];
      slim.params[n] = { value: m.value, min: m.min, max: m.max };
    }
    q.set('c', b64.encode(JSON.stringify(slim)));
  }
  return '#' + q.toString();
}

export function decodeState(hash) {
  if (!hash || hash.length < 2) return null;
  try {
    const q = new URLSearchParams(hash.slice(1));
    const out = { id: q.get('s') };
    if (!out.id) return null;
    if (q.get('p')) out.values = q.get('p').split(',').map(Number);
    if (q.get('ax')) out.axes = q.get('ax').split(',');
    if (q.get('c')) {
      const def = JSON.parse(b64.decode(q.get('c')));
      if (!def || !Array.isArray(def.vars) || !Array.isArray(def.eqs)) return null;
      out.custom = { ...def, id: 'custom' };
    }
    return out;
  } catch (_) {
    return null;
  }
}
