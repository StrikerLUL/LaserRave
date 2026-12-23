// ── Feature: Pyro-Regler ─────────────────────────────────────────────────────
// The Pyrotechnik section: "Zünden" button (the key P does the same), strength,
// wind, flames / sparks / confetti switches and the volume of the flames. All
// of it is saved with the extra settings, so it is still set after a reload.

import { extras, setExtra, sliderRow } from '../ExtrasUi.js';

export const id = 'pyroControls';

export function init(host) {
    const CFG = extras(host.CFG);
    if (!host.pyro || typeof document === 'undefined') return;
    const doc = document;
    const toggle = doc.getElementById('param-pyro');
    const grid = toggle && toggle.closest('.controls-grid');
    if (!grid || doc.getElementById('btn-pyro-fire')) return;

    const btn = doc.createElement('button');
    btn.id = 'btn-pyro-fire';
    btn.className = 'btn';
    btn.type = 'button';
    btn.textContent = 'Zünden';
    btn.title = 'Alle Flammen und Funken einmal zünden (Taste P), auch ohne Musik';
    const label = toggle.closest('label');
    if (label && label.nextSibling) grid.insertBefore(btn, label.nextSibling);
    else grid.appendChild(btn);
    // The key P goes through the shortcut table (Shortcuts.js, 'pyro') to handleRemoteCommand('pyro').
    btn.addEventListener('click', () => host.effects.fire({ pyro: 1.5 }));

    const slider = (inputId, valId, key, toCfg, toInput, text) => {
        const el = doc.getElementById(inputId), val = doc.getElementById(valId);
        if (!el) return;
        const show = () => { if (val) val.textContent = text(CFG[key]); };
        el.value = String(toInput(CFG[key]));
        show();
        el.addEventListener('input', () => { setExtra(CFG, key, toCfg(+el.value)); show(); });
    };
    slider('param-pyro-intensity', 'val-pyro-intensity', 'pyroIntensity', v => v / 100, v => Math.round(v * 100), v => (v > 0 ? Math.round(v * 100) + '%' : 'aus'));
    slider('param-wind-x', 'val-wind-x', 'windX', v => v, v => v, String);
    slider('param-wind-y', 'val-wind-y', 'windY', v => v, v => v, String);
    for (const [boxId, key] of [['param-pyro-flame', 'pyroFlames'], ['param-pyro-spark', 'pyroSparks'], ['param-confetti', 'confettiDrop']]) {
        const box = doc.getElementById(boxId);
        if (!box) continue;
        box.checked = !!CFG[key];
        box.addEventListener('change', () => setExtra(CFG, key, box.checked));
    }

    const intensity = doc.getElementById('param-pyro-intensity')?.closest('.control-group');
    const volume = sliderRow(CFG, {
        id: 'param-pyro-volume', key: 'pyroVolume', label: 'Lautstärke der Flammen', min: 0, max: 1.5, step: 0.05,
        title: 'Wie laut die Flammen fauchen, auch im exportierten Video', format: v => (v > 0 ? Math.round(v * 100) + '%' : 'stumm'),
    });
    if (intensity) intensity.after(volume); else grid.append(volume);
}
