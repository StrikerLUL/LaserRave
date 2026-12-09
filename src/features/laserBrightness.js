// ── Feature: Laser-Helligkeit ────────────────────────────────────────────────
// Sliders in the "Laser" section for the master brightness of the beams and
// their glow, plus the automatic limit for many beams. Values are kept in
// localStorage. The math is in src/LaserBrightness.js; main.js reads
// CFG.laserBrightness / laserGlow / laserAutoLimit every frame.

import { loadBrightness, saveBrightness, BRIGHTNESS_DEFAULTS } from '../LaserBrightness.js';

export const id = 'laser-brightness';

export function init(host) {
    const doc = document;
    const CFG = host.CFG;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    Object.assign(CFG, loadBrightness(store));

    const anchor = doc.getElementById('param-intensity');
    const grid = anchor && anchor.closest('.controls-grid');
    if (!grid) return {};

    // the old slider only sets the level in quiet parts; say so
    const oldLabel = anchor.closest('.control-group') && anchor.closest('.control-group').querySelector('label');
    if (oldLabel) {
        oldLabel.textContent = 'Grundpegel (ruhige Stellen)';
        oldLabel.parentElement.title = 'Wie hell die Laser in leisen Stellen mindestens sind. Die Gesamthelligkeit stellst du mit "Laser-Helligkeit" ein.';
    }

    const pct = v => `${Math.round(v * 100)}%`;
    const groups = [
      `<div class="control-group span-all" id="group-laser-brightness" title="Gesamthelligkeit aller Laserstrahlen im Bild. Weniger = Bühne, Publikum und LED-Wände bleiben sichtbar.">
        <label>Laser-Helligkeit <span class="val" id="val-laser-brightness"></span></label>
        <input type="range" id="param-laser-brightness" min="0" max="150" step="5">
      </div>`,
      `<div class="control-group" title="Wie stark die Strahlen leuchten und überstrahlen (Bloom).">
        <label>Glow <span class="val" id="val-laser-glow"></span></label>
        <input type="range" id="param-laser-glow" min="0" max="200" step="5">
      </div>`,
      `<div class="control-group" title="Bei vielen Lasern wird es automatisch etwas dunkler, damit das Bild nicht weiß wird. Gilt nur für das Bild, echte Laser (DMX) bleiben gleich.">
        <label class="toggle"><input type="checkbox" id="param-laser-autolimit"> Auto-Abdunkeln</label>
        <button type="button" class="btn" id="btn-laser-bright-reset">Standard</button>
      </div>`,
    ];
    const tmp = doc.createElement('div');
    tmp.innerHTML = groups.join('');
    const wrap = doc.createDocumentFragment();
    while (tmp.firstElementChild) wrap.appendChild(tmp.firstElementChild);
    const q = sel => wrap.querySelector(sel);
    const bSl = q('#param-laser-brightness');
    const gSl = q('#param-laser-glow');
    const auto = q('#param-laser-autolimit');
    const bVal = q('#val-laser-brightness');
    const gVal = q('#val-laser-glow');
    const reset = q('#btn-laser-bright-reset');
    grid.prepend(wrap);

    function render() {
        bSl.value = Math.round(CFG.laserBrightness * 100);
        gSl.value = Math.round(CFG.laserGlow * 100);
        auto.checked = !!CFG.laserAutoLimit;
        bVal.textContent = pct(CFG.laserBrightness);
        gVal.textContent = pct(CFG.laserGlow);
    }
    const save = () => saveBrightness(store, CFG);

    bSl.addEventListener('input', () => { CFG.laserBrightness = +bSl.value / 100; render(); save(); });
    gSl.addEventListener('input', () => { CFG.laserGlow = +gSl.value / 100; render(); save(); });
    auto.addEventListener('change', () => { CFG.laserAutoLimit = auto.checked; save(); });
    reset.addEventListener('click', () => {
        Object.assign(CFG, BRIGHTNESS_DEFAULTS); render(); save();
    });
    render();

    const set = (k) => { CFG.laserBrightness = Math.min(1.5, Math.max(0, k)); render(); save(); };
    return { setBrightness: set, get brightness() { return CFG.laserBrightness; } };
}
