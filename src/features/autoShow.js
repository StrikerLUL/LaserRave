// ── Feature: Show automatisch erstellen ─────────────────────────────────────
// One button in Studio → Cues writes a whole show for the loaded song:
// laser patterns and colours per song part in the style of a genre
// (Techno, House, Hardstyle, Drum & Bass, Pop or guessed from the tempo),
// strobe + blackout before every drop, and on request effect cues (pyro,
// CO₂, fireworks, LED-wall pictures) and a camera path for live and the
// video export. Style „Ruhig / Normal / Wild“. Clicking again gives another
// draft; „Rückgängig“ brings back the cues from before.
// „Ganze Playlist programmieren“ does the same for every song in the
// playlist (each song is analysed first, the shows are stored per song).
// The cues are normal cues: cue list, timeline, show file.
// Logic: src/AutoShow.js, src/ShowGenres.js, src/AutoCamera.js

import { makeAutoShow, applyAutoShow, undoAutoShow, STYLE_LABELS, GENRE_LABELS } from '../AutoShow.js';
import { extras, setExtra } from '../ExtrasUi.js';
import { putShow, extractShow, showKey } from '../ShowStore.js';

export const id = 'auto-show';

function select(doc, id, options, value, title, onChange) {
    const sel = doc.createElement('select');
    sel.id = id;
    sel.title = title;
    for (const [v, text] of Object.entries(options)) sel.append(new Option(text, v));
    sel.value = options[value] ? value : Object.keys(options)[0];
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
}

function check(doc, id, label, checked, title, onChange) {
    const row = doc.createElement('label');
    row.className = 'toggle';
    row.title = title;
    const box = doc.createElement('input');
    box.type = 'checkbox';
    box.id = id;
    box.checked = !!checked;
    box.addEventListener('change', () => onChange(box.checked));
    row.append(box, doc.createTextNode(' ' + label));
    return row;
}

export function init(host) {
    const doc = document;
    const CFG = extras(host.CFG);
    const anchorRow = doc.getElementById('btn-cue-export')?.closest('.btn-row');
    if (!anchorRow) return {};

    const box = doc.createElement('div');
    box.id = 'auto-show';
    box.className = 'auto-show';

    const style = select(doc, 'auto-show-style', STYLE_LABELS, CFG.autoShowStyle,
        'Ruhig: wenige Wechsel, kein Strobe. Wild: mehr Wechsel, Effekte und Drop-Treffer.', v => setExtra(CFG, 'autoShowStyle', v));
    const genre = select(doc, 'auto-show-genre', GENRE_LABELS, CFG.autoShowGenre,
        'Welche Muster, Farben und Effekte passen. „automatisch“ schätzt das Genre aus dem Tempo.', v => setExtra(CFG, 'autoShowGenre', v));
    const opts = doc.createElement('div');
    opts.className = 'field-row';
    opts.append(style, genre);

    const toggles = doc.createElement('div');
    toggles.className = 'toggle-list';
    toggles.append(
        check(doc, 'auto-show-effects', 'Pyro, CO₂, Feuerwerk und LED-Wand mitprogrammieren', CFG.autoShowEffects,
            'Setzt auch Effekt-Cues: Flammen und CO₂ auf die Drops, Feuerwerk beim stärksten Drop, LED-Bild pro Songteil.', v => setExtra(CFG, 'autoShowEffects', v)),
        check(doc, 'auto-show-camera', 'Kamerafahrt mit erstellen', CFG.autoShowCamera,
            'Erstellt Kamerapunkte passend zu Intro, Build-up und Drop und schaltet „Kamerafahrt abspielen“ ein (auch im Video-Export).', v => setExtra(CFG, 'autoShowCamera', v)),
    );

    const row = doc.createElement('div');
    row.className = 'btn-row';
    const make = doc.createElement('button');
    make.className = 'btn btn-accent';
    make.id = 'btn-auto-show';
    make.textContent = '✨ Show automatisch erstellen';
    make.title = 'Programmiert aus der Song-Analyse eine komplette Show für den geladenen Song.';
    const undoBtn = doc.createElement('button');
    undoBtn.className = 'btn';
    undoBtn.id = 'btn-auto-show-undo';
    undoBtn.textContent = '↶ Rückgängig';
    undoBtn.disabled = true;
    row.append(make, undoBtn);

    const allBtn = doc.createElement('button');
    allBtn.className = 'btn';
    allBtn.id = 'btn-auto-show-playlist';
    allBtn.textContent = '📋 Ganze Playlist programmieren';
    allBtn.title = 'Erstellt für jeden Song der Playlist eine eigene Show (mit den Einstellungen oben).';
    const row2 = doc.createElement('div');
    row2.className = 'btn-row';
    row2.append(allBtn);

    const status = doc.createElement('small');
    status.className = 'hint';
    status.id = 'auto-show-status';
    status.textContent = 'Song laden, Stil und Genre wählen, klicken. Nochmal klicken = anderer Entwurf.';
    box.append(opts, toggles, row, row2, status);
    anchorRow.after(box);
    const say = t => { status.textContent = t; };

    // undo + draft counter belong to one song map
    let undo = null, undoMap = null, draft = 0, draftKey = '', busy = false;

    function refreshUndo() { undoBtn.disabled = !undo || undoMap !== host.song.map(); }

    const settings = () => ({
        style: style.value,
        genre: genre.value,
        effects: !!CFG.autoShowEffects,
        cameraBounds: CFG.autoShowCamera && host.camera.bounds ? host.camera.bounds() : null,
    });

    function enableCameraPath() {
        const cb = doc.getElementById('param-campath');
        if (cb && !cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('change')); }
    }

    const ready = map => map && !map.isPlaceholder && Array.isArray(map.beats) && map.beats.length >= 2;

    /** Writes the show onto one map; for the playing song also refreshes the app. */
    function putOn(map, show, name) {
        const u = applyAutoShow(map, show, host.sanitizeCues);
        if (map === host.song.map()) {
            if (host.song.gridChanged) host.song.gridChanged();
            host.song.saveMap();
        } else if (map.cacheKey) {
            putShow(showKey(map.cacheKey), extractShow(map, name || map.fileName)).catch(() => {});
        }
        if (show.cameraPath && show.cameraPath.length) enableCameraPath();
        return u;
    }

    make.addEventListener('click', () => {
        if (busy) return;
        const map = host.song.map();
        if (!ready(map)) { say('Erst einen Song laden und die Analyse abwarten.'); return; }
        const s = settings();
        const key = [map.cacheKey || map.fileName || host.song.name(), s.style, s.genre, s.effects, !!s.cameraBounds].join('|');
        draft = key === draftKey ? draft + 1 : 0;
        draftKey = key;
        let show;
        try {
            const buffer = host.song.buffer();
            show = makeAutoShow(map, { ...s, seed: draft ? draft * 7919 + 13 : null, duration: buffer ? buffer.duration : 0 });
        } catch (e) { say('Konnte keine Show erstellen: ' + e.message); return; }
        // keep the state from before the first draft, so undo goes back to the user's own cues
        const u = putOn(map, show, host.song.name());
        if (undoMap !== map) { undo = u; undoMap = map; }
        refreshUndo();
        say(`Show erstellt (${STYLE_LABELS[s.style]}${draft ? `, Entwurf ${draft + 1}` : ''}) – ${show.summary}. Nochmal klicken = anderer Entwurf.`);
    });

    undoBtn.addEventListener('click', () => {
        const map = host.song.map();
        if (!undo || undoMap !== map) { refreshUndo(); return; }
        undoAutoShow(map, undo);
        undo = null; undoMap = null; draft = 0; draftKey = '';
        if (host.song.gridChanged) host.song.gridChanged();
        host.song.saveMap();
        refreshUndo();
        say('Zurück zu den Cues von vorher.');
    });

    allBtn.addEventListener('click', async () => {
        if (busy) return;
        const list = host.playlist.get();
        if (!list.length) { say('Die Playlist ist leer.'); return; }
        if (!host.audio.ctx()) { say('Erst einen Song abspielen, dann die Playlist programmieren.'); return; }
        if (!confirm(`Für alle ${list.length} Songs der Playlist eine Show erstellen?\nVorhandene Cues dieser Songs werden ersetzt.`)) return;
        busy = true;
        allBtn.disabled = make.disabled = true;
        const s = settings();
        let done = 0, failed = 0;
        try {
            for (let i = 0; i < list.length; i++) {
                const item = list[i];
                say(`Song ${i + 1} von ${list.length}: „${item.name}“ wird analysiert und programmiert …`);
                try {
                    if (!(await host.playlist.prepare(item)) || !ready(item.songMap)) { failed++; continue; }
                    const map = item.songMap;
                    const show = makeAutoShow(map, { ...s, duration: item.audioBuffer ? item.audioBuffer.duration : item.duration || 0 });
                    const u = putOn(map, show, item.name);
                    if (map === host.song.map() && undoMap !== map) { undo = u; undoMap = map; }
                    done++;
                } catch (e) { console.warn('[Auto-Show]', item.name, e); failed++; }
                // the show is stored: the decoded sound of songs further down the list can go
                if (host.playlist.trimMemory) host.playlist.trimMemory();
            }
        } finally {
            busy = false;
            allBtn.disabled = make.disabled = false;
            refreshUndo();
            host.playlist.refresh();
        }
        say(`Playlist programmiert: ${done} von ${list.length} Songs haben jetzt eine Show${failed ? ` (${failed} nicht geklappt)` : ''}. Rückgängig gilt für den laufenden Song.`);
    });

    return {
        songPrepared() { refreshUndo(); },
    };
}
