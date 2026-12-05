/** Command palette: one searchable list for switching systems and running actions. */

import { h } from './dom.js';

export class CommandPalette {
  /** onActive(item) is told which item is highlighted, so its work can start before it is chosen. */
  constructor(root, getItems, onActive) {
    this.root = root;
    this.getItems = getItems;
    this.onActive = onActive;
    this.input = root.querySelector('input');
    this.list = root.querySelector('.cmd-list');
    this.index = 0;
    this.items = [];
    this.input.addEventListener('input', () => this.render());
    // Keys are read on the whole dialog, so they work even when the field isn't focused (touch screens).
    root.tabIndex = -1;
    root.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { this.move(1); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { this.move(-1); e.preventDefault(); }
      else if (e.key === 'Enter') { this.run(this.items[this.index]); e.preventDefault(); }
      else if (e.key === 'Escape') { this.close(); e.preventDefault(); }
      else if (e.key === 'Tab') { this.move(e.shiftKey ? -1 : 1); e.preventDefault(); } // keep focus inside the dialog
      else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && e.target !== this.input) this.input.focus(); // typing starts a search
      e.stopPropagation();
    });
    root.addEventListener('pointerdown', (e) => { if (e.target === root) this.close(); });
  }

  get isOpen() { return !this.root.hidden; }

  open() {
    this.returnFocus = document.activeElement;
    this.root.hidden = false;
    this.input.value = '';
    this.render();
    // Open on the system already showing, so the list says where you are.
    const current = this.items.findIndex(it => it.current);
    if (current >= 0) { this.index = current; this.paint('center'); }
    // On touch screens a focused field opens the keyboard over half the list; tap the field to search.
    if (matchMedia('(pointer: coarse)').matches) this.root.focus({ preventScroll: true });
    else this.input.focus();
  }

  close() {
    this.root.hidden = true;
    if (this.returnFocus && this.returnFocus.focus) this.returnFocus.focus();
  }

  move(d) {
    if (!this.items.length) return;
    this.index = (this.index + d + this.items.length) % this.items.length;
    this.paint();
  }

  run(item) {
    if (!item) return;
    this.close();
    item.run();
  }

  render() {
    const q = this.input.value.trim().toLowerCase();
    const all = this.getItems();
    this.items = q ? all.filter(it => (it.label + ' ' + (it.hint || '') + ' ' + it.group).toLowerCase().includes(q)) : all;
    this.index = 0;
    this.list.replaceChildren();
    let group = null;
    this.items.forEach((it, i) => {
      if (it.group !== group) {
        group = it.group;
        this.list.append(h('div', { class: 'cmd-group', text: group }));
      }
      const row = h('div', { class: `cmd-item${it.current ? ' current' : ''}`, role: 'option', id: `cmd-${i}`, 'aria-current': it.current ? 'true' : null },
        h('span', { class: 'cmd-label', text: it.label }),
        h('span', { class: 'cmd-hint', text: it.hint || '' }));
      row.addEventListener('pointermove', () => { if (this.index !== i) { this.index = i; this.paint(); } });
      row.addEventListener('click', () => this.run(it));
      it.row = row;
      this.list.append(row);
    });
    if (!this.items.length) this.list.append(h('div', { class: 'cmd-empty', text: 'Nothing matches.' }));
    this.paint();
  }

  paint(block = 'nearest') {
    this.items.forEach((it, i) => {
      it.row.classList.toggle('active', i === this.index);
      it.row.setAttribute('aria-selected', i === this.index);
    });
    const active = this.items[this.index];
    if (active) {
      active.row.scrollIntoView({ block });
      this.input.setAttribute('aria-activedescendant', active.row.id);
      if (this.onActive) this.onActive(active);
    }
  }
}
