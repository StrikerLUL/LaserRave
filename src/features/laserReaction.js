// ── Feature: Laser & Musik ───────────────────────────────────────────────────
// Own sidebar section right after "Laser": how strongly the lasers react to
// the music. Values live in CFG (see src/LaserReaction.js) and localStorage.

import { loadReaction, saveReaction, REACTION_DEFAULTS } from '../LaserReaction.js';

export const id = 'laser-reaction';

const SLIDERS = [
    ['laserPunch', 'Reaktion auf Schläge', 'Wie stark die Laser bei Kick und Snare aufblitzen. 0 = gar nicht.'],
    ['laserSensitivity', 'Empfindlichkeit', 'Wie leicht ein Schlag erkannt wird. Höher = mehr Treffer, niedriger = nur deutliche Schläge.'],
    ['laserBeatPush', 'Schub auf dem Beat', 'Wie sehr die Bewegung auf jedem Beat anschiebt. 0 = ganz weich.'],
    ['laserVariety', 'Abwechslung', 'Wie oft ein neuer Look kommt: links alle 16 Takte, Mitte alle 8, rechts alle 4.'],
];
const TOGGLES = [
    ['laserLiveShow', 'Live-Show wie programmiert', 'Songs ohne eigene Cues bekommen dieselben Looks wie eine Show-Datei: Muster, Einzel-Laser und Farben passend zu Strophe, Build-up und Drop. Eigene Muster- oder Laser-Cues gehen vor.'],
    ['laserDrumMoves', 'Kick/Snare bewegen die Strahlen', 'Kick lässt die Strahlen kurz abtauchen, Snare schiebt sie auseinander.'],
    ['laserCalmShare', 'Ruhige Teile mit weniger Lasern', 'Im Intro und in ruhigen Stellen läuft nur jeder 2. Laser.'],
    ['laserChoreo', 'Bewegung folgt dem Song-Aufbau', 'Intro langsam und tief, Build-up steigt und wird schneller, Drop geht auf. Neue Looks gleiten ineinander, links und rechts spiegeln sich.'],
    ['laserRealistic', 'Wie echte Laser', 'Strahlen bleiben über dem Publikum (3 m), kein Zittern mit der Lautstärke – so ginge die Show auch mit echten Lasern.'],
];

export function init(host) {
    const doc = document;
    const CFG = host.CFG;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    Object.assign(CFG, loadReaction(store));

    const laserGrid = doc.getElementById('param-intensity') && doc.getElementById('param-intensity').closest('.controls-grid');
    if (!laserGrid) return {};

    const label = doc.createElement('div');
    label.className = 'controls-section-label';
    label.textContent = 'Laser & Musik';
    const grid = doc.createElement('div');
    grid.className = 'controls-grid';
    grid.id = 'laser-reaction-grid';
    grid.innerHTML = SLIDERS.map(([k, name, tip]) => `
      <div class="control-group" title="${tip}">
        <label>${name} <span class="val" id="val-${k}"></span></label>
        <input type="range" id="param-${k}" min="0" max="100" step="5">
      </div>`).join('') + TOGGLES.map(([k, name, tip]) => `
      <div class="control-group span-all" title="${tip}">
        <label class="toggle"><input type="checkbox" id="param-${k}"> ${name}</label>
      </div>`).join('') + `
      <div class="control-group span-all">
        <button type="button" class="btn" id="btn-laser-reaction-reset">Standard</button>
      </div>`;
    laserGrid.after(label, grid);

    const save = () => saveReaction(store, CFG);
    function render() {
        for (const [k] of SLIDERS) {
            grid.querySelector(`#param-${k}`).value = Math.round(CFG[k] * 100);
            grid.querySelector(`#val-${k}`).textContent = `${Math.round(CFG[k] * 100)}%`;
        }
        for (const [k] of TOGGLES) grid.querySelector(`#param-${k}`).checked = !!CFG[k];
    }
    for (const [k] of SLIDERS) {
        grid.querySelector(`#param-${k}`).addEventListener('input', e => { CFG[k] = +e.target.value / 100; render(); save(); });
    }
    for (const [k] of TOGGLES) {
        grid.querySelector(`#param-${k}`).addEventListener('change', e => { CFG[k] = e.target.checked; save(); });
    }
    grid.querySelector('#btn-laser-reaction-reset').addEventListener('click', () => { Object.assign(CFG, REACTION_DEFAULTS); render(); save(); });
    render();
    return {};
}
