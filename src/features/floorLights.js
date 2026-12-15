// ── Feature: Bodenlichter ────────────────────────────────────────────────────
// Adds the "Bodenlicht-Modus" select next to the brightness slider and keeps
// both settings across reloads. The lights themselves: src/FloorLightRig.js,
// their behaviour: src/FloorLightShow.js.

import { loadFloorSettings, saveFloorSettings } from '../FloorLightShow.js';

export const id = 'floor-lights';

const MODES = [
    ['auto', 'Automatisch (folgt dem Song)'],
    ['chase', 'Lauflicht im Takt'],
    ['fan', 'Fächer mit Welle'],
    ['pulse', 'Puls auf Kick und Snare'],
    ['calm', 'Ruhig (nur atmen)'],
];

export function init(host) {
    const doc = document;
    const CFG = host.CFG;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    Object.assign(CFG, loadFloorSettings(store));
    const save = () => saveFloorSettings(store, CFG);

    const slider = doc.getElementById('param-ul-intensity');
    if (slider) {
        slider.value = String(CFG.ulIntensity);
        slider.addEventListener('input', save);
    }
    const group = slider && slider.closest('.control-group');
    if (!group) return {};

    const box = doc.createElement('div');
    box.className = 'control-group';
    box.title = 'Was die Lichter am Boden machen. Automatisch: ruhig im Intro, Lauflicht in der Strophe, schneller im Build-up, Fächer mit Welle im Drop.';
    box.innerHTML = `<label>Bodenlicht-Modus</label><select id="param-floor-mode">${
        MODES.map(([v, name]) => `<option value="${v}">${name}</option>`).join('')}</select>`;
    group.after(box);
    const sel = box.querySelector('select');
    sel.value = CFG.floorMode;
    sel.addEventListener('change', () => { CFG.floorMode = sel.value; save(); });
    return {};
}
