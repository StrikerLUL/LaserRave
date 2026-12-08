// ── Feature: ILDA-Export ─────────────────────────────────────────────────────
// Records the running show for a few seconds and saves it as an .ild file
// (ILDA format 5), which laser software and many projectors play. Every beam
// becomes a point the projector scans; the Publikums-Schutz is applied, so
// blanked beams stay dark in the file too. Logic: src/Ilda.js.

import { beamsToIldaPoints, encodeIlda } from '../Ilda.js';

export const id = 'ilda-export';

export function init(host) {
    const doc = document;
    const anchor = doc.getElementById('dmx-patch-info');
    const grid = anchor ? anchor.closest('.controls-grid') : null;
    const box = doc.createElement('div');
    box.className = 'control-group';
    box.id = 'ilda-panel';
    box.innerHTML = `
      <label>🎞️ ILDA-Export (für Laser-Software und Projektoren)</label>
      <div style="display:flex; gap:6px; align-items:flex-end;">
        <label style="flex:1;">Sekunden<input type="number" id="param-ilda-seconds" min="1" max="120" value="10" style="width:100%;"></label>
        <label style="flex:1;" title="Ablenkwinkel des Projektors (voller Bereich)">Scanwinkel (°)<input type="number" id="param-ilda-scan" min="10" max="90" value="60" style="width:100%;"></label>
        <button id="btn-ilda-record" class="tl-btn" style="flex:1;">⏺ Aufnehmen</button>
      </div>
      <small id="ilda-status" style="color:#aaa; font-size:0.7rem;">Spielt die Show ab und speichert sie als .ild-Datei (30 Bilder pro Sekunde).</small>`;
    if (grid) grid.appendChild(box);
    const btn = box.querySelector('#btn-ilda-record');
    const status = box.querySelector('#ilda-status');

    let rec = null; // {until, frames, last, scanDeg}

    function start() {
        const sec = Math.max(1, Math.min(120, +box.querySelector('#param-ilda-seconds').value || 10));
        const scanDeg = Math.max(10, Math.min(90, +box.querySelector('#param-ilda-scan').value || 60));
        rec = { until: performance.now() + sec * 1000, frames: [], last: 0, scanDeg };
        btn.textContent = '⏹ Stopp';
        status.textContent = 'Nehme auf …';
    }
    function stop() {
        const r = rec; rec = null;
        btn.textContent = '⏺ Aufnehmen';
        if (!r || !r.frames.length) { status.textContent = 'Nichts aufgenommen.'; return; }
        const data = encodeIlda(r.frames, { name: 'LaserRv', company: 'LaserRv' });
        const name = (host.song && host.song.name ? host.song.name() : '') || 'show';
        const a = doc.createElement('a');
        a.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
        a.download = name.replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '_').slice(0, 60) + '.ild';
        doc.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        status.textContent = `Gespeichert: ${r.frames.length} Bilder, ${(data.length / 1024).toFixed(0)} KB.`;
    }
    btn.addEventListener('click', () => (rec ? stop() : start()));

    /** One frame of the current show as ILDA points (also used by tests). */
    function capture(scanDeg = 60) {
        const { lasers } = host.dmx.fixtures(); // includes blackout, safety and panic
        return beamsToIldaPoints(lasers, { scanDeg });
    }

    return {
        capture, start, stop,
        get recording() { return !!rec; },
        frame(now) {
            if (!rec) return;
            if (now - rec.last >= 1000 / 30) {
                rec.last = now;
                try { rec.frames.push(capture(rec.scanDeg)); } catch (e) { console.warn('[ILDA]', e); }
                status.textContent = `Nehme auf … ${rec.frames.length} Bilder`;
            }
            if (now >= rec.until || rec.frames.length >= 3600) stop();
        },
    };
}
