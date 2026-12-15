// ── Feature: Haupt-Schalter für Laser, Nebel und Leinwände ───────────────────
// Things that only had a slider get an on/off switch: „Laser an“ (hides all
// beams, keeps the settings), „Nebel an“ and „Leinwände an“ (back to the old
// slider value when switched on again).

import { extras, switchRow, gridOf, toggleList } from '../ExtrasUi.js';

export const id = 'master-switches';

export function init(host) {
    const CFG = extras(host.CFG);

    /** Switch that sets a slider to 0 and back. */
    function sliderSwitch(key, sliderId, label, title) {
        const slider = document.getElementById(sliderId);
        if (!slider) return null;
        let saved = +slider.value > 0 ? slider.value : slider.defaultValue || '50';
        const set = v => { slider.value = String(v); slider.dispatchEvent(new Event('input', { bubbles: true })); };
        const row = switchRow(CFG, {
            id: sliderId + '-on', key, label, title,
            onChange: on => {
                if (on) set(+saved > 0 ? saved : slider.defaultValue || 50);
                else { if (+slider.value > 0) saved = slider.value; set(0); }
            },
        });
        const box = row.querySelector('input');
        slider.addEventListener('input', () => {
            if (+slider.value > 0 && !box.checked) { box.checked = true; CFG[key] = true; }
        });
        if (!CFG[key]) { if (+slider.value > 0) saved = slider.value; setTimeout(() => set(0), 0); }
        return row;
    }

    const laserGrid = gridOf('param-intensity');
    if (laserGrid) {
        toggleList([switchRow(CFG, {
            id: 'param-lasers-on', key: 'lasersOn', label: 'Laser an',
            title: 'Schaltet alle Laserstrahlen aus und wieder an. Die Einstellungen bleiben.',
        })], { grid: laserGrid, prepend: true });
    }
    const hazeGrid = gridOf('param-haze');
    if (hazeGrid) {
        const rows = [
            sliderSwitch('hazeOn', 'param-haze', 'Nebel an', 'Nebel aus heißt: klare Luft, die Strahlen sieht man kaum noch.'),
            sliderSwitch('screensOn', 'param-screen-bright', 'Leinwände an', 'Schaltet die LED-Wände und Leinwände dunkel.'),
        ].filter(Boolean);
        toggleList(rows, { grid: hazeGrid, prepend: true });
    }

    return {
        frame() { host.lasers.setVisible(CFG.lasersOn !== false); },
    };
}
