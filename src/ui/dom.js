/** Tiny DOM helpers and the scrubbable parameter row. */

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return el;
}

/** Formats a value with a precision suited to the size of its range. */
export function fmt(v, span = 1) {
  if (!isFinite(v)) return '—';
  const a = Math.abs(span);
  const digits = a < 0.5 ? 4 : a < 5 ? 3 : a < 50 ? 2 : 1;
  return v.toFixed(digits).replace('-', '−');
}

/**
 * A labelled slider: drag or click the track, arrow keys when focused, and click the
 * number to type an exact value (which may lie outside the track's range).
 */
export function createScrub({ name, label = '', min, max, value, onInput, format }) {
  const state = { min, max, value };
  const show = format || ((v) => fmt(v, state.max - state.min));
  const valEl = h('span', { class: 'p-val', tabindex: '0', role: 'button', title: 'Type a value', 'aria-label': `${name} value, press Enter to type` });
  const fill = h('i', { class: 'p-fill' });
  const knob = h('i', { class: 'p-knob' });
  const tag = h('span', { class: 'p-axis' });
  const track = h('div', { class: 'p-track', tabindex: '0', role: 'slider', 'aria-label': label ? `${name}, ${label}` : name }, fill, knob);
  const el = h('div', { class: 'param' },
    h('div', { class: 'p-head' },
      h('span', { class: 'p-name', text: name }), h('span', { class: 'p-label', text: label }), tag, valEl),
    track);

  function paint() {
    if (!valEl.querySelector('input')) valEl.textContent = show(state.value);
    const t = Math.max(0, Math.min(1, (state.value - state.min) / (state.max - state.min || 1)));
    fill.style.transform = `scaleX(${t})`;
    knob.style.left = `${t * 100}%`;
    track.setAttribute('aria-valuemin', state.min);
    track.setAttribute('aria-valuemax', state.max);
    track.setAttribute('aria-valuenow', state.value);
    track.setAttribute('aria-valuetext', show(state.value));
  }

  function commit(v, clamp = true) {
    if (!isFinite(v)) return;
    if (clamp) v = Math.max(state.min, Math.min(state.max, v));
    else { state.min = Math.min(state.min, v); state.max = Math.max(state.max, v); }
    state.value = v;
    paint();
    onInput(v);
  }

  let dragging = false;
  const fromPointer = (e) => {
    const r = track.getBoundingClientRect();
    commit(state.min + ((e.clientX - r.left) / r.width) * (state.max - state.min));
  };
  track.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    track.setPointerCapture(e.pointerId);
    dragging = true;
    el.classList.add('dragging');
    fromPointer(e);
  });
  track.addEventListener('pointermove', (e) => { if (dragging) fromPointer(e); });
  const end = () => { dragging = false; el.classList.remove('dragging'); };
  track.addEventListener('pointerup', end);
  track.addEventListener('pointercancel', end);

  track.addEventListener('keydown', (e) => {
    const step = (state.max - state.min) * (e.shiftKey ? 0.001 : 0.01);
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { commit(state.value + step); e.preventDefault(); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { commit(state.value - step); e.preventDefault(); }
  });

  valEl.addEventListener('keydown', (e) => {
    if (e.target === valEl && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); valEl.click(); }
  });
  valEl.addEventListener('click', () => {
    if (valEl.querySelector('input')) return;
    const input = h('input', { class: 'p-input', type: 'text', inputmode: 'decimal', 'aria-label': `${name} value` });
    input.value = String(parseFloat(state.value.toPrecision(8)));
    valEl.replaceChildren(input);
    input.focus();
    input.select();
    let finished = false;
    const done = (apply) => {
      if (finished) return;
      finished = true;
      const v = parseFloat(input.value.replace('−', '-'));
      input.remove();
      if (apply && isFinite(v)) commit(v, false); else paint();
    };
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { done(true); valEl.focus(); }
      if (e.key === 'Escape') { done(false); valEl.focus(); }
    });
    input.addEventListener('blur', () => done(true));
  });

  paint();
  return {
    el, state,
    set(v) { state.value = v; paint(); },
    setAxis(text) { tag.textContent = text || ''; el.classList.toggle('on-axis', !!text); }
  };
}

/** Splits "a, atan2(b, c), d" at top-level commas. */
export function splitTopLevel(text) {
  const out = [];
  let depth = 0, start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  out.push(text.slice(start).trim());
  return out;
}
