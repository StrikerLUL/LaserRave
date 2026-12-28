// ── Feature: Show-Vorlagen ───────────────────────────────────────────────────
// Saves the look of a finished show per song part (intro, drop, refrain …) and
// writes it onto any other song, on that song's own parts and beats. Templates
// stay in the browser and can be saved as a file to pass on.
// Logic: src/ShowTemplates.js

import { applyTemplate, loadTemplates, makeTemplate, parseTemplate, removeTemplate, saveTemplate, TEMPLATE_SUFFIX } from '../ShowTemplates.js';
import { setCameraPathPlaying } from '../CameraPathSwitch.js';
import { button } from '../ExtrasUi.js';

export const id = 'show-templates';

export function init(host) {
    const anchor = document.getElementById('auto-show') || document.getElementById('btn-cue-export')?.closest('.btn-row');
    if (!anchor) return {};
    const store = localStorage;
    let list = loadTemplates(store), undo = null;

    const box = document.createElement('details');
    box.className = 'more';
    box.id = 'show-templates';
    const sum = document.createElement('summary');
    sum.textContent = 'Show-Vorlagen';
    const sel = document.createElement('select');
    sel.id = 'show-template';
    sel.setAttribute('aria-label', 'Vorlage');
    const name = Object.assign(document.createElement('input'), { type: 'text', id: 'show-template-name', placeholder: 'Name der neuen Vorlage', maxLength: 80 });
    name.setAttribute('aria-label', 'Name der neuen Vorlage');
    const status = document.createElement('div');
    status.className = 'hint';
    status.id = 'show-template-status';
    status.setAttribute('aria-live', 'polite');
    const say = t => { status.textContent = t; };
    const attempt = fn => () => { try { fn(); } catch (e) { say(e.message); } };
    const current = () => list.find(t => t.name === sel.value);

    const apply = button('Auf diesen Song anwenden', { id: 'btn-template-apply', cls: 'btn btn-accent', title: 'Ersetzt die Cues dieses Songs durch die Vorlage, passend zu seinen Songteilen und seinem Takt.', onClick: attempt(() => {
        const map = host.song.map(), tpl = current();
        if (!tpl) throw new Error('Noch keine Vorlage da.');
        if (!map || map.isPlaceholder) throw new Error('Erst einen Song laden und analysieren lassen.');
        const buf = host.song.buffer();
        const r = applyTemplate(buf ? { ...map, duration: buf.duration } : map, tpl);
        undo = { map, cues: map.cues, cameraPath: map.cameraPath };
        map.cues = host.sanitizeCues(r.cues);
        if (r.cameraPath) { map.cameraPath = r.cameraPath; setCameraPathPlaying(document, true); }
        host.song.saveMap();
        say(`„${tpl.name}“ angewendet: ${map.cues.length} Cues auf ${r.used} Songteile${r.cameraPath ? ', mit Kamerafahrt' : ''}.`);
        sync();
    }) });
    const back = button('Rückgängig', { id: 'btn-template-undo', onClick: () => {
        const map = host.song.map();
        if (!undo || undo.map !== map) return;
        map.cues = undo.cues || [];
        if (undo.cameraPath) map.cameraPath = undo.cameraPath; else delete map.cameraPath;
        undo = null;
        host.song.saveMap();
        say('Die Show von vorher ist wieder da.');
        sync();
    } });
    const save = button('Als Vorlage speichern', { id: 'btn-template-save', title: 'Speichert die Show dieses Songs als Vorlage. Ein vorhandener Name wird ersetzt.', onClick: attempt(() => {
        const map = host.song.map(), buf = host.song.buffer();
        const n = name.value.trim() || (host.song.name() || 'Vorlage').replace(/\.[^.]+$/, '');
        const tpl = makeTemplate(map && buf ? { ...map, duration: buf.duration } : map, n);
        list = saveTemplate(store, list, tpl);
        name.value = '';
        sync(tpl.name);
        say(`Vorlage „${tpl.name}“ gespeichert (${tpl.parts.length} Songteile).`);
    }) });
    const del = button('Löschen', { id: 'btn-template-delete', onClick: () => { const t = current(); if (!t) return; list = removeTemplate(store, list, t.name); sync(); say(`„${t.name}“ gelöscht.`); } });
    const out = button('Als Datei', { id: 'btn-template-export', title: 'Vorlage als Datei speichern und weitergeben', onClick: () => {
        const t = current();
        if (!t) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(t, null, 1)], { type: 'application/json' }));
        a.download = t.name.replace(/[^\w\-äöüÄÖÜß ]+/g, '_') + TEMPLATE_SUFFIX;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } });
    const inLabel = document.createElement('label');
    inLabel.className = 'btn';
    inLabel.textContent = 'Datei laden';
    const file = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json', id: 'btn-template-import' });
    file.style.display = 'none';
    file.addEventListener('change', async () => {
        const f = file.files[0];
        file.value = '';
        if (!f) return;
        try { const t = parseTemplate(await f.text()); list = saveTemplate(store, list, t); sync(t.name); say(`Vorlage „${t.name}“ geladen.`); } catch (e) { say(e.message); }
    });
    inLabel.append(file);

    const rowOf = (...els) => { const d = document.createElement('div'); d.className = 'btn-row'; d.append(...els); return d; };
    box.append(sum, sel, rowOf(apply, back), rowOf(del, out, inLabel), name, rowOf(save), status);
    anchor.after(box);

    function sync(pick = sel.value) {
        sel.replaceChildren(...(list.length ? list.map(t => new Option(t.name, t.name)) : [new Option('Noch keine Vorlage gespeichert', '')]));
        if (list.some(t => t.name === pick)) sel.value = pick;
        sel.disabled = apply.disabled = del.disabled = out.disabled = !list.length;
        back.disabled = !undo;
    }
    sync();
    return {};
}
