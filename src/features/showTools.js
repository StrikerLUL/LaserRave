// ── Feature: show tools (setlists, timecode sync, camera path, presets) ──────
// Loaded automatically from src/features/ (see src/FeatureRegistry.js). It only
// talks to main.js through the shared `host` object and the hooks it returns.

export const id = 'show-tools';

import {
    TRANSITIONS, TRANSITION_LABELS, buildSetlist, parseSetlist, applySetlistToQueue, moveItem,
    transitionPlan, saveSetlist, loadSetlist, deleteSetlist, listSetlists, normalizeEntry,
} from '../Setlist.js';
import {
    MtcDecoder, chaseDecision, planClockPulses, planMtcQuarterFrames, songPositionPointer,
    LinkFollower, LinkClient,
} from '../Timecode.js';
import {
    makeCameraKey, sampleCameraPath, upsertCameraKey, removeCameraKey, sanitizeCameraPath, resolveCameraPath, cameraPulse,
    EASES, EASE_LABELS, formatTime,
} from '../CameraPath.js';
import {
    buildPreset, parsePreset, encodePreset, decodePreset, presetCodeFromHash, describePreset, MAX_LINK_LENGTH,
} from '../PresetShare.js';

const SYNC_KEY = 'laserrave.sync.v1';

function el(tag, props = {}, children = []) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
        if (k === 'style') e.style.cssText = v;
        else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
        else if (k in e) e[k] = v;
        else e.setAttribute(k, v);
    }
    for (const c of [].concat(children)) if (c != null) e.append(c);
    return e;
}
const sectionLabel = (text, pro = false) => el('div', { className: 'controls-section-label' + (pro ? ' pro-only' : ''), textContent: text });
const small = (text, id) => el('small', { id: id || '', textContent: text, style: 'color:#aaa; font-size:0.7rem; display:block;' });
function download(name, text, type = 'application/json') {
    const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function pickFile(accept) {
    return new Promise(resolve => {
        const inp = el('input', { type: 'file', accept, style: 'display:none' });
        inp.addEventListener('change', () => { resolve(inp.files[0] || null); inp.remove(); });
        document.body.appendChild(inp); inp.click();
    });
}

/**
 * @param {object} host see main.js (showToolsHost)
 */
export function init(host) {
    const { CFG } = host;
    const storage = typeof localStorage !== 'undefined' ? localStorage : null;
    const sync = Object.assign({ mtcIn: false, mtcOffset: 0, clockOut: false, mtcOut: false, mtcFps: 25, outId: '', link: false, linkUrl: 'ws://localhost:7475' },
        (() => { try { return JSON.parse(storage?.getItem(SYNC_KEY) || '{}'); } catch (_) { return {}; } })());
    const saveSync = () => { try { storage?.setItem(SYNC_KEY, JSON.stringify(sync)); } catch (_) {} };

    // ═════════════ Setlist ═════════════
    function currentTransition() {
        const pl = host.playlist.get();
        const it = pl[host.playlist.index()];
        return transitionPlan(it && it.transition ? it : null, CFG);
    }

    function decoratePlaylistItem(itemEl, item, idx) {
        const pl = host.playlist.get();
        if (pl.length < 2) return;
        const sel = el('select', { title: 'Übergang zum nächsten Song', style: 'font-size:0.65rem; max-width:92px; margin-left:4px;' },
            TRANSITIONS.map(tr => el('option', { value: tr, textContent: TRANSITION_LABELS[tr] })));
        sel.value = item.transition || (CFG.crossfade !== false ? 'crossfade' : 'cut');
        sel.addEventListener('click', e => e.stopPropagation());
        sel.addEventListener('change', () => { item.transition = sel.value; host.playlist.refresh(); });
        const btn = (txt, title, fn) => el('button', { textContent: txt, title, style: 'background:none; border:none; color:#aaa; cursor:pointer; font-size:0.7rem; padding:0 2px;',
            onclick: e => { e.stopPropagation(); fn(); } });
        const box = el('span', { style: 'display:flex; align-items:center; gap:2px; margin-left:auto;' }, [
            btn('↑', 'Nach oben', () => reorder(idx, idx - 1)),
            btn('↓', 'Nach unten', () => reorder(idx, idx + 1)),
            sel,
        ]);
        if (item.transition === 'crossfade' || (!item.transition && CFG.crossfade !== false)) {
            const fade = el('input', { type: 'number', min: 1, max: 32, value: item.fadeSec || CFG.crossfadeSec || 6, title: 'Crossfade-Länge (s)', style: 'width:38px; font-size:0.65rem;' });
            fade.addEventListener('click', e => e.stopPropagation());
            fade.addEventListener('change', () => { item.transition = 'crossfade'; item.fadeSec = Math.max(1, Math.min(32, +fade.value || 6)); });
            box.append(fade);
        } else if (item.transition === 'blackout') {
            const p = el('input', { type: 'number', min: 0, max: 30, value: item.pauseSec ?? 2, title: 'Blackout-Pause (s)', style: 'width:38px; font-size:0.65rem;' });
            p.addEventListener('click', e => e.stopPropagation());
            p.addEventListener('change', () => { item.pauseSec = Math.max(0, Math.min(30, +p.value || 0)); });
            box.append(p);
        }
        const last = itemEl.lastElementChild; // remove button stays rightmost
        itemEl.insertBefore(box, last);
    }

    function reorder(from, to) {
        const pl = host.playlist.get();
        if (to < 0 || to >= pl.length) return;
        const cur = pl[host.playlist.index()];
        moveItem(pl, from, to);
        host.playlist.setIndex(pl.indexOf(cur));
        host.playlist.refresh();
    }

    /** Copies setlist cues / camera path onto a freshly analysed song. */
    function applyItemExtras(item, map) {
        if (!item || !map) return;
        let changed = false;
        if (Array.isArray(item.cues) && item.cues.length && !(map.cues && map.cues.length)) { map.cues = host.sanitizeCues(item.cues); changed = true; }
        if (Array.isArray(item.cameraPath) && item.cameraPath.length && !(map.cameraPath && map.cameraPath.length)) { map.cameraPath = sanitizeCameraPath(item.cameraPath); changed = true; }
        if (changed) host.song.saveMap();
        renderCamList();
    }

    const slStatus = small('', 'setlist-status');
    const slSelect = el('select', { id: 'setlist-select', style: 'flex:1; font-size:0.72rem;', title: 'Gespeicherte Setlists (mit Audio, nur in diesem Browser)' });
    async function refreshSetlists(selected) {
        let names = [];
        try { names = await listSetlists(); } catch (_) {}
        slSelect.innerHTML = '';
        slSelect.append(el('option', { value: '', textContent: names.length ? '— Setlist wählen —' : '— keine gespeichert —' }));
        names.forEach(n => slSelect.append(el('option', { value: n, textContent: n })));
        if (selected) slSelect.value = selected;
    }
    const tbtn = (id, txt, title, fn) => el('button', { id, className: 'tl-btn', textContent: txt, title, style: 'flex:1; padding:0.35rem; font-size:0.7rem; margin:0;', onclick: fn });
    const setlistBox = el('div', { id: 'setlist-box', style: 'margin-top:0.6rem; border-top:1px solid rgba(255,255,255,0.08); padding-top:0.5rem;' }, [
        el('div', { textContent: 'Setlist (Playlist als Show)', style: 'font-size:0.75rem; color:var(--accent); font-weight:600; margin-bottom:4px;' }),
        el('div', { style: 'display:flex; gap:5px;' }, [
            tbtn('btn-setlist-save', 'Speichern', 'Speichert Reihenfolge, Übergänge, Cues und die Audiodateien in diesem Browser', async () => {
                const pl = host.playlist.get();
                if (!pl.length) { slStatus.textContent = 'Erst Songs in die Playlist laden.'; return; }
                const name = prompt('Name der Setlist:', slSelect.value || 'Mein Set');
                if (!name) return;
                try {
                    await saveSetlist(buildSetlist(name, pl, { withAudio: true }));
                    await refreshSetlists(name);
                    slStatus.textContent = `„${name}“ gespeichert (${pl.length} Songs).`;
                } catch (e) { slStatus.textContent = 'Speichern fehlgeschlagen: ' + e.message; }
            }),
            tbtn('btn-setlist-export', 'Export', 'Setlist ohne Audio als Datei (Reihenfolge, Übergänge, Cues)', () => {
                const pl = host.playlist.get();
                if (!pl.length) return;
                download('setlist.laserrave-setlist.json', JSON.stringify(buildSetlist(slSelect.value || 'Setlist', pl, { withAudio: false }), null, 2));
            }),
            tbtn('btn-setlist-import', 'Import', 'Wendet eine exportierte Setlist auf die geladenen Songs an (Zuordnung über den Dateinamen)', async () => {
                const f = await pickFile('.json');
                if (!f) return;
                try {
                    const sl = parseSetlist(await f.text());
                    const r = applySetlistToQueue(sl, host.playlist.get());
                    host.playlist.set(r.items, false);
                    slStatus.textContent = `${r.matched} Songs zugeordnet` + (r.missing ? `, ${r.missing} fehlen noch (Dateien laden, dann erneut importieren).` : '.');
                } catch (e) { slStatus.textContent = 'Import fehlgeschlagen: ' + e.message; }
            }),
        ]),
        el('div', { style: 'display:flex; gap:5px; margin-top:5px;' }, [
            slSelect,
            tbtn('btn-setlist-load', '▶ Laden', 'Lädt die Setlist und startet den ersten Song', async () => {
                const name = slSelect.value;
                if (!name) return;
                try {
                    const sl = await loadSetlist(name);
                    if (!sl) return;
                    const items = sl.items.map(e => {
                        const n = normalizeEntry(e);
                        const file = e.file instanceof Blob ? (e.file instanceof File ? e.file : new File([e.file], n.name, { type: e.file.type })) : null;
                        return { ...n, file, audioBuffer: null, songMap: null };
                    }).filter(it => it.file);
                    host.playlist.set(items, true);
                    slStatus.textContent = `„${name}“ geladen (${items.length} Songs).`;
                } catch (e) { slStatus.textContent = 'Laden fehlgeschlagen: ' + e.message; }
            }),
            tbtn('btn-setlist-delete', '✕', 'Gespeicherte Setlist löschen', async () => {
                const name = slSelect.value;
                if (!name || !confirm(`Setlist „${name}“ löschen?`)) return;
                await deleteSetlist(name).catch(() => {});
                refreshSetlists();
            }),
        ]),
        slStatus,
    ]);
    const plContainer = document.getElementById('playlist-container');
    if (plContainer) plContainer.appendChild(setlistBox);
    refreshSetlists();

    // Blackout pause between songs
    let blackoutTimer = null;
    function blackoutThenNext(pauseSec) {
        host.setBlackout(true);
        clearTimeout(blackoutTimer);
        blackoutTimer = setTimeout(async () => {
            try { await host.playlist.next(); } finally { setTimeout(() => host.setBlackout(false), 150); }
        }, Math.max(0, pauseSec) * 1000);
    }

    // ═════════════ Timecode & sync ═════════════
    const mtc = new MtcDecoder();
    host.midiManager.mtc = mtc;
    const link = new LinkFollower();
    const linkClient = new LinkClient(link);
    const clockState = {}, mtcState = {};
    let wasPlaying = false, outPort = null;
    const syncStatus = small('', 'sync-status');

    const check = (id, label, key, title, after) => {
        const inp = el('input', { type: 'checkbox', id, checked: !!sync[key], style: 'accent-color: var(--accent); cursor:pointer;' });
        inp.addEventListener('change', () => { sync[key] = inp.checked; saveSync(); after && after(); });
        return el('label', { title, style: 'cursor:pointer; display:flex; align-items:center; gap:0.4rem; font-size:0.78rem;' }, [inp, label]);
    };
    const outSel = el('select', { id: 'param-sync-out', style: 'width:100%;' });
    function fillOutputs() {
        const outs = host.midiManager.getOutputs();
        outSel.innerHTML = '';
        outSel.append(el('option', { value: '', textContent: outs.length ? '— MIDI-Ausgang wählen —' : '— kein MIDI-Ausgang gefunden —' }));
        outs.forEach(o => outSel.append(el('option', { value: o.id, textContent: o.name })));
        outSel.value = sync.outId && outs.some(o => o.id === sync.outId) ? sync.outId : '';
        outPort = host.midiManager.getOutput(outSel.value);
    }
    outSel.addEventListener('change', () => { sync.outId = outSel.value; saveSync(); outPort = host.midiManager.getOutput(sync.outId); });
    const ensureMidi = () => host.ensureMidi().then(fillOutputs).catch(() => {});
    host.midiManager.onStateChange(fillOutputs);

    const fpsSel = el('select', { id: 'param-mtc-fps', title: 'MTC-Bildrate' }, [24, 25, 30].map(f => el('option', { value: f, textContent: f + ' fps' })));
    fpsSel.value = String(sync.mtcFps);
    fpsSel.addEventListener('change', () => { sync.mtcFps = +fpsSel.value; saveSync(); });
    const offInp = el('input', { type: 'number', id: 'param-mtc-offset', step: '0.1', value: sync.mtcOffset, title: 'Versatz in Sekunden: Songposition = Timecode + Versatz', style: 'width:70px;' });
    offInp.addEventListener('change', () => { sync.mtcOffset = +offInp.value || 0; saveSync(); });
    const linkUrl = el('input', { type: 'text', id: 'param-link-url', value: sync.linkUrl, spellcheck: false, style: 'width:100%;' });
    linkUrl.addEventListener('change', () => { sync.linkUrl = linkUrl.value.trim(); saveSync(); if (sync.link) linkClient.connect(sync.linkUrl); });
    linkClient.onStatus = s => { updateSyncStatus(); };
    const applyLink = () => { if (sync.link) linkClient.connect(sync.linkUrl); else linkClient.disconnect(); };

    const syncSection = [
        sectionLabel('Timecode & Sync (DJ-Software, DAW, Lichtpult)', true),
        el('div', { className: 'controls-grid pro-only', id: 'sync-section' }, [
            el('div', { className: 'control-group' }, [
                check('param-mtc-in', 'MIDI-Timecode (MTC) folgen', 'mtcIn', 'Der Song springt, startet und stoppt mit dem eingehenden Timecode', ensureMidi),
                el('div', { style: 'display:flex; gap:6px; align-items:center; font-size:0.72rem;' }, ['Versatz (s)', offInp]),
                small('MIDI-Clock-Eingang (Tempo im Live-Eingang) ist immer aktiv.'),
            ]),
            el('div', { className: 'control-group' }, [
                check('param-clock-out', 'MIDI-Clock senden', 'clockOut', '24 Impulse pro Beat aus dem analysierten Beat-Raster, mit Start/Stop und Song-Position', ensureMidi),
                check('param-mtc-out', 'MIDI-Timecode senden', 'mtcOut', 'Songposition als MTC, z. B. für ein Lichtpult oder eine DAW', ensureMidi),
                el('div', { style: 'display:flex; gap:6px; align-items:center;' }, [outSel, fpsSel]),
            ]),
            el('div', { className: 'control-group' }, [
                check('param-link', 'Ableton Link (über die Brücke)', 'link', 'Tempo und Beat aus einer Link-Session (Ableton, Traktor, Rekordbox, Apps). Braucht: npm run bridge -- --link', applyLink),
                linkUrl,
                small('Browser können Link nicht direkt. Die Brücke übernimmt das: npm install abletonlink, dann npm run bridge -- --link.'),
                syncStatus,
            ]),
        ]),
    ];
    const dmxAnchor = document.getElementById('dmx-patch-info')?.closest('.controls-grid');
    if (dmxAnchor) dmxAnchor.after(...syncSection);
    if (sync.mtcIn || sync.clockOut || sync.mtcOut) ensureMidi();
    applyLink();

    let lastStatus = '';
    function updateSyncStatus(now = performance.now()) {
        const parts = [];
        if (sync.mtcIn) {
            const t = mtc.getTime(now);
            parts.push(t == null ? 'MTC: wartet' : `MTC ${mtc.isRunning(now) ? '▶' : '■'} ${formatTime(t)} @ ${mtc.fps} fps`);
        }
        if (sync.clockOut || sync.mtcOut) parts.push(outPort ? 'Ausgang bereit' : 'kein Ausgang');
        if (sync.link) {
            const s = linkClient.status;
            parts.push(link.isActive(now) ? `Link ${link.bpm.toFixed(1)} BPM · ${link.peers} Peers`
                : s === 'no-link' ? 'Link: Brücke ohne --link / Modul fehlt' : s === 'connected' ? 'Link: verbunden, keine Daten' : `Link: ${s === 'reconnecting' ? 'Brücke nicht erreichbar' : s}`);
        }
        const txt = parts.join(' · ');
        if (txt !== lastStatus) { syncStatus.textContent = txt; lastStatus = txt; }
    }

    let chaseBusy = false, lastChaseAt = 0, lastStatusAt = 0;
    /** Called once per frame from the render loop. */
    function update(nowMs) {
        const playing = host.song.playing();
        // MTC chase
        if (sync.mtcIn && host.song.buffer() && !chaseBusy && nowMs - lastChaseAt > 100) {
            const d = chaseDecision({
                mtcTime: mtc.getTime(nowMs), mtcRunning: mtc.isRunning(nowMs),
                songTime: host.song.time(), playing, duration: host.song.buffer().duration, offset: sync.mtcOffset,
            });
            if (d.action !== 'none') {
                chaseBusy = true; lastChaseAt = nowMs;
                const run = d.action === 'pause' ? host.song.pause()
                    : d.action === 'play' ? host.song.playAt(d.time) : host.song.seek(d.time);
                Promise.resolve(run).catch(console.warn).finally(() => { chaseBusy = false; });
            }
        }
        // Clock / MTC out
        if (outPort && (sync.clockOut || sync.mtcOut)) {
            try {
                if (playing !== wasPlaying) {
                    if (sync.clockOut) {
                        if (playing) {
                            const ph = host.song.beatPhase();
                            if (ph < 0.25) outPort.send([0xFA]);
                            else { outPort.send(songPositionPointer(ph)); outPort.send([0xFB]); }
                            clockState.next = null;
                        } else outPort.send([0xFC]);
                    }
                    mtcState.next = null;
                }
                if (playing && sync.clockOut) {
                    const bpm = host.song.bpm();
                    const ph = host.song.beatPhase();
                    clockState.jumped = false;
                    const pulses = planClockPulses(clockState, ph, bpm, nowMs, 60);
                    if (clockState.jumped && wasPlaying) outPort.send(songPositionPointer(ph));
                    for (const ts of pulses) outPort.send([0xF8], ts);
                }
                if (playing && sync.mtcOut) {
                    for (const q of planMtcQuarterFrames(mtcState, host.song.syncTime(), nowMs, sync.mtcFps, 60)) outPort.send(q.data, q.ts);
                }
            } catch (e) { console.warn('[Sync out]', e); outPort = null; }
        }
        wasPlaying = playing;
        if (nowMs - lastStatusAt > 250) { lastStatusAt = nowMs; updateSyncStatus(nowMs); }
    }

    /** External tempo source for the live beat code (MIDI clock first, then Link). */
    function externalClock(nowMs) {
        const clk = host.midiManager.clock;
        if (clk && clk.isActive(nowMs)) return clk;
        if (sync.link && link.isActive(nowMs)) return link;
        return null;
    }

    // ═════════════ Camera path ═════════════
    const camEnable = el('input', { type: 'checkbox', id: 'param-campath', style: 'accent-color: var(--accent); cursor:pointer;' });
    const camEase = el('select', { id: 'campath-ease', title: 'Übergang zum nächsten Punkt' }, EASES.map(e => el('option', { value: e, textContent: EASE_LABELS[e] })));
    const camList = el('div', { id: 'campath-list', style: 'max-height:130px; overflow-y:auto; font-size:0.72rem; margin-top:6px; display:flex; flex-direction:column; gap:3px;' });
    const camStatus = small('', 'campath-status');
    let camEnabled = false;
    camEnable.addEventListener('change', () => { camEnabled = camEnable.checked; host.onCameraPathToggle(camEnabled); renderCamList(); });
    const map = () => host.song.map();
    function camPath() { const m = map(); return (m && Array.isArray(m.cameraPath)) ? m.cameraPath : []; }
    // the path worked out for the stage that is up (views follow the stage)
    let camReady = { path: null, bounds: null, keys: [] };
    function camPathHere() {
        const path = camPath(), bounds = host.camera.bounds();
        if (camReady.path !== path || camReady.bounds !== bounds) camReady = { path, bounds, keys: resolveCameraPath(path, bounds) };
        return camReady.keys;
    }
    function setCamPath(p) { const m = map(); if (!m) return; m.cameraPath = p; camReady.path = null; host.song.saveMap(); renderCamList(); }
    function renderCamList() {
        camList.innerHTML = '';
        const p = camPath();
        if (!p.length) { camList.append(el('div', { textContent: 'Noch keine Kamerapunkte. Kamera ausrichten, Song an die Stelle spulen, „Punkt setzen“.', style: 'color:#777;' })); return; }
        p.forEach((k, i) => {
            const ease = el('select', { style: 'font-size:0.65rem;' }, EASES.map(e => el('option', { value: e, textContent: EASE_LABELS[e] })));
            ease.value = k.ease;
            ease.addEventListener('change', () => { k.ease = ease.value; setCamPath(p); });
            camList.append(el('div', { style: 'display:flex; gap:4px; align-items:center;' }, [
                el('span', { textContent: `${i + 1}. ${formatTime(k.time)} · ${k.note || `FOV ${Math.round(k.fov)}`}`, style: 'flex:1; cursor:pointer; color:#ddd;', title: 'Hinspringen und Ansicht zeigen',
                    onclick: () => { const here = resolveCameraPath([k], host.camera.bounds())[0]; host.song.seek(k.time); host.camera.apply(here.pos, here.target, k.fov); } }),
                ease,
                el('button', { className: 'tl-btn', textContent: '⟳', title: 'Mit aktueller Ansicht überschreiben', style: 'padding:0 6px;',
                    onclick: () => { const v = host.camera.get(); setCamPath(upsertCameraKey(removeCameraKey(p, k.id), makeCameraKey(k.time, v.pos, v.target, v.fov, k.ease))); } }),
                el('button', { className: 'tl-btn', textContent: '✕', style: 'padding:0 6px;', onclick: () => setCamPath(removeCameraKey(p, k.id)) }),
            ]));
        });
    }
    const camSection = [
        sectionLabel('Kamerafahrt (Live & Video-Export)', true),
        el('div', { className: 'controls-grid pro-only', id: 'campath-section' }, [
            el('div', { className: 'control-group' }, [
                el('label', { style: 'cursor:pointer; display:flex; align-items:center; gap:0.4rem;' }, [camEnable, 'Kamerafahrt abspielen (auch im 4K-Export)']),
                el('div', { style: 'display:flex; gap:5px; align-items:center; margin-top:4px;' }, [
                    el('button', { id: 'btn-campath-add', className: 'tl-btn', textContent: 'Punkt setzen', title: 'Speichert die aktuelle Kameraansicht an der Abspielposition',
                        onclick: () => {
                            if (!map()) { camStatus.textContent = 'Erst einen Song laden.'; return; }
                            const v = host.camera.get();
                            setCamPath(upsertCameraKey(camPath(), makeCameraKey(host.song.position(), v.pos, v.target, v.fov, camEase.value)));
                            camStatus.textContent = `Punkt bei ${formatTime(host.song.position())} gesetzt.`;
                        } }),
                    camEase,
                    el('button', { id: 'btn-campath-clear', className: 'tl-btn btn-danger', textContent: 'Alle löschen', onclick: () => { if (camPath().length && confirm('Alle Kamerapunkte löschen?')) setCamPath([]); } }),
                ]),
                camList,
                camStatus,
                small('Zwischen den Punkten fliegt die Kamera auf einer weichen Kurve. Die Punkte werden mit dem Song gespeichert.'),
            ]),
        ]),
    ];

    /** Camera state for this frame, or null when the path is off/empty. */
    function cameraSample(songTime) {
        if (!camEnabled) return null;
        const p = camPathHere();
        if (p.length < 1) return null;
        const s = sampleCameraPath(p, songTime, { bounds: camReady.bounds });
        s.fov -= cameraPulse(p, map().beats, songTime);
        return s;
    }

    // ═════════════ Presets ═════════════
    const prStatus = small('', 'preset-status');
    const inc = { stage: true, patterns: true, cues: true, camera: true };
    const incBox = (key, label) => {
        const c = el('input', { type: 'checkbox', checked: true, style: 'accent-color: var(--accent);' });
        c.addEventListener('change', () => { inc[key] = c.checked; });
        return el('label', { style: 'display:flex; align-items:center; gap:3px; font-size:0.72rem; cursor:pointer;' }, [c, label]);
    };
    function currentPreset() {
        const m = map();
        return buildPreset({
            name: prompt('Name des Presets:', 'Meine Szene') || 'Szene',
            cfg: CFG, stageLayout: host.stage.getLayout(), lasers: host.stage.getLaserOverrides(),
            patterns: host.stage.getPatterns(), cues: m && m.cues, cameraPath: m && m.cameraPath,
            songName: host.song.name(), include: inc,
        });
    }
    async function applyPreset(p, source) {
        if (!confirm(`Preset „${p.name}“ übernehmen?\n\nEnthält: ${describePreset(p)}` +
            ((p.cues || p.cameraPath) && p.songName ? `\nCues/Kamera gehören zu: ${p.songName}` : ''))) return;
        host.stage.applyCfg(p.cfg || {}, p.stageLayout);
        if (p.lasers) host.stage.applyLaserOverrides(p.lasers);
        if (p.patterns) host.stage.mergePatterns(p.patterns);
        const m = map();
        const notes = [];
        if ((p.cues || p.cameraPath) && m) {
            if (p.cues) m.cues = host.sanitizeCues(p.cues);
            if (p.cameraPath) m.cameraPath = sanitizeCameraPath(p.cameraPath);
            host.song.saveMap(); renderCamList();
        } else if (p.cues || p.cameraPath) notes.push('Cues/Kamera übersprungen (kein Song geladen)');
        prStatus.textContent = `Preset „${p.name}“ ${source} übernommen.` + (notes.length ? ' ' + notes.join('. ') + '.' : '');
    }
    const presetSection = [
        sectionLabel('Szene teilen (Preset als Link oder Datei)'),
        el('div', { className: 'controls-grid', id: 'preset-section' }, [
            el('div', { className: 'control-group' }, [
                el('div', { style: 'display:flex; gap:8px; flex-wrap:wrap;' }, [incBox('stage', 'Bühne & Look'), incBox('patterns', 'Eigene Muster'), incBox('cues', 'Cues'), incBox('camera', 'Kamerafahrt')]),
                el('div', { style: 'display:flex; gap:5px; margin-top:5px;' }, [
                    el('button', { id: 'btn-preset-link', className: 'tl-btn', style: 'flex:1;', textContent: 'Link kopieren', onclick: async () => {
                        const p = currentPreset();
                        const code = await encodePreset(p);
                        const url = `${location.origin}${location.pathname}#preset=${code}`;
                        if (url.length > MAX_LINK_LENGTH) prStatus.textContent = `Der Link ist ${url.length} Zeichen lang und wird von manchen Apps abgeschnitten. Besser als Datei teilen.`;
                        try { await navigator.clipboard.writeText(url); if (url.length <= MAX_LINK_LENGTH) prStatus.textContent = 'Link kopiert. Wer ihn öffnet, bekommt die Szene angeboten.'; }
                        catch (_) { prompt('Link kopieren:', url); }
                    } }),
                    el('button', { id: 'btn-preset-file', className: 'tl-btn', style: 'flex:1;', textContent: 'Datei', onclick: () => {
                        const p = currentPreset();
                        download(`${p.name.replace(/[^\w\-äöüÄÖÜß ]+/g, '_')}.laserrave-preset.json`, JSON.stringify(p, null, 2));
                    } }),
                    el('button', { id: 'btn-preset-open', className: 'tl-btn', style: 'flex:1;', textContent: 'Öffnen', onclick: async () => {
                        const f = await pickFile('.json');
                        if (!f) return;
                        try { await applyPreset(parsePreset(await f.text()), 'aus Datei'); } catch (e) { prStatus.textContent = 'Kein gültiges Preset: ' + e.message; }
                    } }),
                ]),
                prStatus,
            ]),
        ]),
    ];
    const cueAnchor = document.getElementById('cue-list')?.closest('.controls-grid');
    if (cueAnchor) cueAnchor.after(...camSection, ...presetSection);
    renderCamList();

    async function checkHashPreset() {
        const code = presetCodeFromHash(location.hash);
        if (!code) return;
        try {
            const p = await decodePreset(code);
            history.replaceState(null, '', location.pathname + location.search);
            await applyPreset(p, 'aus dem Link');
        } catch (e) { console.warn('[Preset] link', e); prStatus.textContent = 'Preset-Link ungültig: ' + e.message; }
    }
    window.addEventListener('hashchange', checkHashPreset);
    setTimeout(checkHashPreset, 800); // after the stage is built

    return {
        // hooks (see HOOKS in FeatureRegistry.js)
        frame: update,
        decoratePlaylistItem,
        songPrepared: applyItemExtras,
        transitionPlan: currentTransition,
        songEnded: () => {
            const plan = currentTransition();
            if (plan.mode === 'blackout' && plan.pauseSec > 0) { blackoutThenNext(plan.pauseSec); return true; }
            return false;
        },
        externalClock,
        cameraSample,
        /** keys of the camera flight that plays, or null (src/features/broadcast.js) */
        cameraFlight: () => (camEnabled && camPath().length ? camPath() : null),
        // for tests / debugging
        renderCamList,
        get cameraPathEnabled() { return camEnabled; },
        _test: { mtc, link, sync },
    };
}
