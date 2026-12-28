// ── Feature: Laser-Stil je Musikrichtung ─────────────────────────────────────
// One row of buttons at the top of the „Laser“ section: sharp narrow fans for
// Techno, wide soft waves for Pop … A click moves the sliders; the live show
// and „Show automatisch erstellen“ use the genre too. Values: src/LaserPresets.js

import { LASER_PRESETS, NOT_SAVED, presetGenre, presetSteps } from '../LaserPresets.js';
import { extras, setExtra, button, gridOf } from '../ExtrasUi.js';

export const id = 'laser-presets';

export function init(host) {
    const CFG = extras(host.CFG);
    const grid = gridOf('param-intensity');
    if (!grid) return {};

    const box = document.createElement('div');
    box.className = 'control-group span-all';
    const label = document.createElement('label');
    label.textContent = 'Laser-Stil (Musikrichtung)';
    const row = document.createElement('div');
    row.className = 'btn-row laser-presets';
    const hint = document.createElement('small');
    hint.className = 'hint';
    hint.id = 'laser-preset-hint';
    const buttons = Object.entries(LASER_PRESETS).map(([key, p]) => {
        const b = button(p.label, { cls: 'btn', title: p.hint, onClick: () => choose(key) });
        b.dataset.preset = key;
        return b;
    });
    row.append(...buttons);
    box.append(label, row, hint);
    grid.prepend(box);

    function move(steps) {
        for (const [elId, v] of steps) {
            const el = document.getElementById(elId);
            if (!el) continue;
            el.value = String(v);
            el.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }
    function show() {
        const key = LASER_PRESETS[CFG.laserPreset] ? CFG.laserPreset : 'standard';
        for (const b of buttons) { const on = b.dataset.preset === key; b.classList.toggle('btn-accent', on); b.setAttribute('aria-pressed', String(on)); }
        hint.textContent = LASER_PRESETS[key].hint;
        CFG.liveGenre = presetGenre(key);
    }
    function choose(key) {
        setExtra(CFG, 'laserPreset', key);
        move(presetSteps(key));
        const auto = document.getElementById('auto-show-genre');
        if (auto) { auto.value = presetGenre(key); auto.dispatchEvent(new Event('change')); }
        show();
    }
    show();
    if (CFG.laserPreset !== 'standard') move(presetSteps(CFG.laserPreset, NOT_SAVED));
    return {};
}
