// ── Feature: Show automatisch erstellen ─────────────────────────────────────
// One button in Studio → Cues writes a whole laser show for the loaded song:
// patterns and colours per song part, changes on phrase boundaries, strobe +
// blackout before every drop. Style „Ruhig / Normal / Wild“. Clicking again
// gives another draft; „Rückgängig“ brings back the cues from before.
// The cues are normal cues: they show in the cue list and the timeline and
// can be moved, deleted or saved as a show file.
// Logic: src/AutoShow.js (generator: src/ShowGenerator.js)

import { makeAutoShow, applyAutoShow, undoAutoShow, STYLES, STYLE_LABELS } from '../AutoShow.js';

export const id = 'auto-show';

export function init(host) {
    const doc = document;
    const anchorRow = doc.getElementById('btn-cue-export')?.closest('.btn-row');
    if (!anchorRow) return {};

    const box = doc.createElement('div');
    box.id = 'auto-show';
    box.className = 'auto-show';
    const row = doc.createElement('div');
    row.className = 'btn-row';
    const style = doc.createElement('select');
    style.id = 'auto-show-style';
    style.title = 'Ruhig: wenige Wechsel, kein Strobe. Wild: mehr Wechsel und Drop-Treffer.';
    for (const s of STYLES) style.append(new Option(STYLE_LABELS[s], s));
    style.value = 'normal';
    style.style.flex = '0 0 88px';
    const make = doc.createElement('button');
    make.className = 'btn btn-accent';
    make.id = 'btn-auto-show';
    make.textContent = '✨ Show automatisch erstellen';
    make.title = 'Programmiert aus der Song-Analyse eine komplette Lasershow (Muster, Farben, Strobe vor den Drops).';
    const undoBtn = doc.createElement('button');
    undoBtn.className = 'btn';
    undoBtn.id = 'btn-auto-show-undo';
    undoBtn.textContent = '↶ Rückgängig';
    undoBtn.disabled = true;
    row.append(style, make, undoBtn);
    const status = doc.createElement('small');
    status.className = 'hint';
    status.id = 'auto-show-status';
    status.textContent = 'Song laden, Stil wählen, klicken. Nochmal klicken = anderer Entwurf.';
    box.append(row, status);
    anchorRow.after(box);
    const say = t => { status.textContent = t; };

    // undo + draft counter belong to one song map
    let undo = null, undoMap = null, draft = 0, draftKey = '';

    function refreshUndo() { undoBtn.disabled = !undo || undoMap !== host.song.map(); }

    make.addEventListener('click', () => {
        const map = host.song.map();
        if (!map || map.isPlaceholder || !Array.isArray(map.beats) || map.beats.length < 2) {
            say('Erst einen Song laden und die Analyse abwarten.');
            return;
        }
        const key = (map.cacheKey || map.fileName || host.song.name()) + '|' + style.value;
        draft = key === draftKey ? draft + 1 : 0;
        draftKey = key;
        let show;
        try {
            const buffer = host.song.buffer();
            show = makeAutoShow(map, { style: style.value, seed: draft ? draft * 7919 + 13 : null, duration: buffer ? buffer.duration : 0 });
        } catch (e) { say('Konnte keine Show erstellen: ' + e.message); return; }
        // keep the state from before the first draft, so undo goes back to the user's own cues
        const u = applyAutoShow(map, show, host.sanitizeCues);
        if (undoMap !== map) { undo = u; undoMap = map; }
        if (host.song.gridChanged) host.song.gridChanged();
        host.song.saveMap();
        refreshUndo();
        say(`Show erstellt (${STYLE_LABELS[style.value]}${draft ? `, Entwurf ${draft + 1}` : ''}): ${show.summary}. Nochmal klicken = anderer Entwurf.`);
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

    return {
        songPrepared() { refreshUndo(); },
    };
}
