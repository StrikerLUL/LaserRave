// ── Feature: Geräte-Bibliothek ───────────────────────────────────────────────
// The built-in profiles (src/ArtNet.js) cover the usual DMX modes of lasers,
// moving heads, pars and strobes. Here you add your own device: name + the
// channels in the order of its manual. Saved in the browser, exportable as
// JSON to share or keep.

import { FIXTURE_PROFILES, CHANNEL_TYPES, validateProfile, registerCustomProfiles } from '../ArtNet.js';

export const id = 'fixture-library';
export const FIXTURES_KEY = 'laserrave.fixtures.v1';

export function loadCustomProfiles(storage) {
    try { const l = JSON.parse((storage && storage.getItem(FIXTURES_KEY)) || '[]'); return Array.isArray(l) ? l : []; } catch (_) { return []; }
}

export function init(host) {
    const doc = document;
    const store = typeof localStorage !== 'undefined' ? localStorage : null;
    let custom = registerCustomProfiles(loadCustomProfiles(store));
    const persist = () => { try { store && store.setItem(FIXTURES_KEY, JSON.stringify(custom)); } catch (_) {} };
    const refresh = () => { if (host.dmx && host.dmx.refreshProfiles) host.dmx.refreshProfiles(); };
    if (custom.length) refresh();

    const anchor = doc.getElementById('dmx-patch-info');
    const grid = anchor ? anchor.closest('.controls-grid') : null;
    const box = doc.createElement('div');
    box.className = 'control-group';
    box.id = 'fixture-library-panel';
    box.innerHTML = `
      <label>📚 Geräte-Bibliothek</label>
      <small style="color:#aaa; font-size:0.7rem;">Eingebaute Profile stehen in den Listen oben. Eigenes Gerät: Kanäle in der Reihenfolge aus der Anleitung eintragen.</small>
      <div style="display:flex; gap:6px;">
        <input type="text" id="fx-name" placeholder="Name, z. B. Mein Laser" style="flex:2;">
        <select id="fx-kind" style="flex:1;"><option value="laser">Laser</option><option value="head">Moving Head</option><option value="any">Beides</option></select>
      </div>
      <input type="text" id="fx-channels" placeholder="const:255, dimmer, red, green, blue, pan, tilt, strobe" spellcheck="false" style="font-family:monospace; font-size:0.75rem;">
      <small style="color:#888; font-size:0.65rem;">Kanäle: ${CHANNEL_TYPES.join(', ')}, const:0–255 (fester Wert)</small>
      <div style="display:flex; gap:6px; flex-wrap:wrap;">
        <button id="fx-add" class="tl-btn">➕ Speichern</button>
        <button id="fx-export" class="tl-btn">⬇️ Exportieren</button>
        <button id="fx-import" class="tl-btn">⬆️ Importieren</button>
        <input type="file" id="fx-file" accept=".json,application/json" style="display:none;">
      </div>
      <div id="fx-list" style="display:flex; flex-direction:column; gap:3px; font-size:0.75rem;"></div>
      <small id="fx-msg" style="font-size:0.7rem; color:#aaa;"></small>`;
    if (grid) grid.appendChild(box);
    const $ = id => box.querySelector('#' + id);
    const msg = (t, bad) => { $('fx-msg').textContent = t; $('fx-msg').style.color = bad ? '#ff6b6b' : '#aaa'; };

    function renderList() {
        const list = $('fx-list');
        list.innerHTML = '';
        for (const p of custom) {
            const row = doc.createElement('div');
            row.style.cssText = 'display:flex; gap:6px; align-items:center;';
            const t = doc.createElement('span');
            t.style.flex = '1';
            t.textContent = `★ ${p.label} (${p.channels.length} Kanäle)`;
            const del = doc.createElement('button');
            del.className = 'tl-btn'; del.textContent = '🗑'; del.title = 'Profil löschen';
            del.addEventListener('click', () => { set(custom.filter(c => c.id !== p.id)); msg(`„${p.label}“ gelöscht.`); });
            row.append(t, del);
            list.appendChild(row);
        }
    }
    function set(list) { custom = registerCustomProfiles(list); persist(); renderList(); refresh(); }

    function add(p) {
        const v = validateProfile(p);
        set([...custom.filter(c => c.id !== v.id), v]);
        return v;
    }

    if (grid) {
        $('fx-add').addEventListener('click', () => {
            const name = $('fx-name').value.trim();
            try {
                const v = add({ id: 'my-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label: name, kind: $('fx-kind').value, channels: $('fx-channels').value });
                msg(`„${v.label}“ gespeichert. Jetzt oben als Profil auswählbar.`);
            } catch (e) { msg(e.message, true); }
        });
        $('fx-export').addEventListener('click', () => {
            const a = doc.createElement('a');
            a.href = URL.createObjectURL(new Blob([JSON.stringify({ type: 'laserrave-fixtures', version: 1, profiles: custom }, null, 2)], { type: 'application/json' }));
            a.download = 'laserrave-geraete.json';
            doc.body.appendChild(a); a.click(); a.remove();
        });
        $('fx-import').addEventListener('click', () => $('fx-file').click());
        $('fx-file').addEventListener('change', async e => {
            const f = e.target.files && e.target.files[0];
            e.target.value = '';
            if (!f) return;
            try {
                const data = JSON.parse(await f.text());
                const list = Array.isArray(data) ? data : (data.profiles || []);
                let n = 0, bad = 0;
                const merged = [...custom];
                for (const p of list) {
                    try { const v = validateProfile(p); const i = merged.findIndex(c => c.id === v.id); if (i >= 0) merged[i] = v; else merged.push(v); n++; } catch (_) { bad++; }
                }
                set(merged);
                msg(`${n} Profile importiert${bad ? `, ${bad} fehlerhaft übersprungen` : ''}.`, !n);
            } catch (_) { msg('Datei ist kein gültiges JSON.', true); }
        });
        renderList();
    }

    return { add, get profiles() { return custom; }, all: () => FIXTURE_PROFILES };
}
