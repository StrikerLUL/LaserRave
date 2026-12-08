// ── Feature: Publikums-Schutzzonen ───────────────────────────────────────────
// Settings in the DMX section: safe height over the audience, how far the
// audience reaches, the steepest allowed downward angle and free no-go zones.
// Unsafe beams are blanked in the DMX output (dmxFixtures hook). Optionally a
// red plane shows the safe height in the 3D view. Logic: src/LaserSafety.js.

import * as THREE from 'three';
import { loadSafety, saveSafety, normalizeSafety, applySafety } from '../LaserSafety.js';

export const id = 'laser-safety';

export function init(host) {
    const doc = document;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    let cfg = loadSafety(store);
    let blanked = 0, total = 0;

    // ── UI ──
    const anchor = doc.getElementById('dmx-patch-info');
    const grid = anchor ? anchor.closest('.controls-grid') : null;
    const box = doc.createElement('div');
    box.className = 'control-group';
    box.id = 'safety-panel';
    box.innerHTML = `
      <label style="cursor:pointer; display:flex; align-items:center; gap:0.4rem;">
        <input type="checkbox" id="param-safety-enabled" style="accent-color: var(--accent);"> 🛡️ Publikums-Schutz an
        <span id="safety-status" style="margin-left:auto; font-size:0.7rem; color:#888;"></span>
      </label>
      <small style="color:#aaa; font-size:0.7rem;">Echte Laser dürfen nie ins Publikum strahlen. Strahlen, die unter die sichere Höhe kommen, werden für DMX dunkel geschaltet.</small>
      <div style="display:flex; gap:6px;">
        <label style="flex:1;" title="So hoch müssen Strahlen über dem Publikum mindestens bleiben (Boden = 0 m)">Sichere Höhe (m)<input type="number" id="param-safety-height" min="0" max="20" step="0.1" style="width:100%;"></label>
        <label style="flex:1;" title="Ab dieser Entfernung vor dem Laser steht Publikum">Publikum ab (m)<input type="number" id="param-safety-near" min="0" max="200" step="0.5" style="width:100%;"></label>
        <label style="flex:1;" title="Bis zu dieser Entfernung steht Publikum">bis (m)<input type="number" id="param-safety-far" min="0" max="500" step="1" style="width:100%;"></label>
      </div>
      <label title="Steilster erlaubter Winkel nach unten (90 = keine Grenze)">Höchstens nach unten (°)<input type="number" id="param-safety-maxdown" min="-90" max="90" step="1" style="width:100%;"></label>
      <label title="Eine Zone pro Zeile: Pan von, Pan bis, Neigung von, Neigung bis (Grad; Neigung positiv = nach unten). Beispiel: -30, 30, 5, 90">Sperrzonen (Pan von, bis, Neigung von, bis)</label>
      <textarea id="param-safety-zones" rows="2" spellcheck="false" style="width:100%; font-family:monospace; font-size:0.75rem;" placeholder="-30, 30, 5, 90"></textarea>
      <label style="cursor:pointer; display:flex; align-items:center; gap:0.4rem;"><input type="checkbox" id="param-safety-show"> Sichere Höhe in der 3D-Ansicht zeigen</label>`;
    if (grid) grid.appendChild(box);
    const $ = id => box.querySelector('#' + id);

    function zonesToText(z) { return z.map(q => [q.panMin, q.panMax, q.tiltMin, q.tiltMax].join(', ')).join('\n'); }
    function textToZones(t) {
        return t.split('\n').map(l => l.split(/[,;\s]+/).filter(Boolean).map(Number)).filter(a => a.length === 4 && a.every(Number.isFinite))
            .map(([panMin, panMax, tiltMin, tiltMax]) => ({ panMin, panMax, tiltMin, tiltMax }));
    }
    function fill() {
        $('param-safety-enabled').checked = cfg.enabled;
        $('param-safety-height').value = cfg.safeHeight;
        $('param-safety-near').value = cfg.audienceNear;
        $('param-safety-far').value = cfg.audienceFar;
        $('param-safety-maxdown').value = cfg.maxDownDeg;
        $('param-safety-zones').value = zonesToText(cfg.zones);
        $('param-safety-show').checked = cfg.showInSim;
    }
    function read() {
        cfg = normalizeSafety({
            enabled: $('param-safety-enabled').checked,
            safeHeight: $('param-safety-height').value,
            audienceNear: $('param-safety-near').value,
            audienceFar: $('param-safety-far').value,
            maxDownDeg: $('param-safety-maxdown').value,
            zones: textToZones($('param-safety-zones').value),
            showInSim: $('param-safety-show').checked,
        });
        saveSafety(store, cfg);
        updatePlane();
    }
    if (grid) {
        fill();
        box.querySelectorAll('input, textarea').forEach(el => el.addEventListener('change', read));
    }

    // ── Red plane at the safe height over the audience ──
    let plane = null;
    function updatePlane() {
        if (!host.scene) return;
        const want = cfg.enabled && cfg.showInSim && host.CFG.dmx && host.CFG.dmx.enabled;
        if (!want) { if (plane) plane.visible = false; return; }
        if (!plane) {
            plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
                color: 0xff2040, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false,
            }));
            plane.rotation.x = -Math.PI / 2;
            plane.name = 'safety-plane';
            plane.renderOrder = 5;
            host.scene.add(plane);
        }
        // audience area: in front of the stage (z > 0), as wide as the venue
        const depth = Math.max(1, cfg.audienceFar - cfg.audienceNear);
        plane.scale.set(100, depth, 1);
        plane.position.set(0, cfg.safeHeight, cfg.audienceNear + depth / 2);
        plane.visible = true;
    }
    updatePlane();

    let lastUi = 0;
    return {
        get config() { return cfg; },
        setConfig(c) { cfg = normalizeSafety(c); saveSafety(store, cfg); if (grid) fill(); updatePlane(); },
        get blanked() { return blanked; },
        dmxFixtures: ({ lasers }) => {
            total = lasers.length;
            blanked = applySafety(lasers, cfg);
        },
        frame(now) {
            if (now - lastUi < 500) return;
            lastUi = now;
            updatePlane();
            const st = box.querySelector('#safety-status');
            if (!st) return;
            if (!cfg.enabled) { st.textContent = 'AUS'; st.style.color = '#ff6b6b'; }
            else if (!(host.CFG.dmx && host.CFG.dmx.enabled)) { st.textContent = 'aktiv'; st.style.color = '#888'; }
            else { st.textContent = blanked ? `${blanked}/${total} Strahlen gesperrt` : 'alle Strahlen sicher'; st.style.color = blanked ? '#ffaa00' : 'var(--accent)'; }
        },
    };
}
