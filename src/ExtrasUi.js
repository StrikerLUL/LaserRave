// ── Small DOM helpers for the extra switches (src/features/*) ────────────────
// All extra switches share one settings object (CFG keys from EXTRAS_DEFAULTS
// in src/ShowExtras.js), saved together in localStorage.

import { loadExtras, saveExtras } from './ShowExtras.js';

const store = () => (typeof localStorage !== 'undefined' ? localStorage : null);

/** Loads the extra settings into CFG once; returns CFG. */
export function extras(CFG) {
    if (!CFG._extrasLoaded) {
        Object.assign(CFG, loadExtras(store()));
        CFG._extrasLoaded = true;
    }
    return CFG;
}

export function setExtra(CFG, key, value) {
    extras(CFG)[key] = value;
    saveExtras(store(), CFG);
}

/** A switch row: <label class="toggle"><input type=checkbox> text</label>, bound to CFG[key]. */
export function switchRow(CFG, { id, key, label, title = '', onChange = null }) {
    const row = document.createElement('label');
    row.className = 'toggle';
    if (title) row.title = title;
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.checked = !!extras(CFG)[key];
    row.append(box, document.createTextNode(' ' + label));
    box.addEventListener('change', () => {
        setExtra(CFG, key, box.checked);
        if (onChange) onChange(box.checked);
    });
    return row;
}

/** A select group bound to CFG[key] (value stored as string). */
export function selectRow(CFG, { id: elId, key, label, options, title = '', onChange = null }) {
    const group = document.createElement('div');
    group.className = 'control-group';
    if (title) group.title = title;
    const lab = document.createElement('label');
    lab.htmlFor = elId;
    lab.textContent = label;
    const sel = document.createElement('select');
    sel.id = elId;
    for (const [v, text] of Object.entries(options)) sel.append(new Option(text, v));
    sel.value = String(extras(CFG)[key]);
    sel.addEventListener('change', () => {
        setExtra(CFG, key, sel.value);
        if (onChange) onChange(sel.value);
    });
    group.append(lab, sel);
    return group;
}

/** A slider group bound to CFG[key] (value stored as number). */
export function sliderRow(CFG, { id, key, label, min, max, step, title = '', format = v => v }) {
    const group = document.createElement('div');
    group.className = 'control-group';
    if (title) group.title = title;
    const lab = document.createElement('label');
    const val = document.createElement('span');
    val.className = 'val';
    lab.append(document.createTextNode(label + ' '), val);
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', id, min, max, step });
    input.value = String(extras(CFG)[key]);
    val.textContent = format(+input.value);
    input.addEventListener('input', () => {
        setExtra(CFG, key, +input.value);
        val.textContent = format(+input.value);
    });
    group.append(lab, input);
    return group;
}

export function button(text, { id = '', cls = 'btn', title = '', onClick } = {}) {
    const b = document.createElement('button');
    b.className = cls;
    if (id) b.id = id;
    if (title) b.title = title;
    b.textContent = text;
    if (onClick) b.addEventListener('click', onClick);
    return b;
}

/** The .controls-grid of the section that holds element `id`. */
export function gridOf(id) {
    const el = document.getElementById(id);
    return el ? el.closest('.controls-grid') : null;
}

/** A group of switches (.toggle-list) appended to a grid (or after `after`). */
export function toggleList(rows, { grid = null, after = null, prepend = false } = {}) {
    const box = document.createElement('div');
    box.className = 'toggle-list';
    box.append(...rows);
    if (after) after.after(box);
    else if (grid && prepend) grid.prepend(box);
    else if (grid) grid.append(box);
    return box;
}
