// ── Feature: Show-Dateien (Song + Show laden / speichern) ────────────────────
// A show file (src/ShowFile.js) is one programmed show for one song, e.g.
// written by scripts/song-to-show.mjs. „Song + Show laden“ takes the audio
// file and the show file in one go: the song goes into the playlist and the
// show is put on it as soon as it is analysed, before playback starts.
// A show file alone goes onto the song that is loaded, if the length fits.

import { parseShowFile, buildShowFile, gridFromSongMap, songMatches, SHOW_FILE_SUFFIX, fmtTime } from '../ShowFile.js';
import { applyShow, extractShow, putShow, showKey } from '../ShowStore.js';
import { ALL_PATTERN_NAMES } from '../LaserPatterns.js';
import { shotStarts } from '../CameraPath.js';
import { setCameraPathPlaying, watchCameraPathSwitch } from '../CameraPathSwitch.js';

export const id = 'show-file';

const isShowName = n => /\.json$/i.test(n);
const mapDuration = (map, buffer) => (buffer && buffer.duration) || (map && map.N && map.hopSec ? map.N * map.hopSec : 0);

export function init(host) {
    const doc = document;
    const anchorRow = doc.getElementById('btn-cue-export')?.closest('.btn-row');
    if (!anchorRow) return {};

    const row = doc.createElement('div');
    row.className = 'btn-row';
    row.title = 'Show-Datei = programmierte Lasershow für genau einen Song (z. B. von Claude erstellt)';
    const loadLbl = doc.createElement('label');
    loadLbl.className = 'btn btn-accent';
    loadLbl.textContent = 'Song + Show laden';
    const input = doc.createElement('input');
    input.type = 'file';
    input.id = 'btn-show-file-load';
    input.multiple = true;
    input.accept = 'audio/*,.json,application/json';
    input.style.display = 'none';
    loadLbl.appendChild(input);
    const saveBtn = doc.createElement('button');
    saveBtn.className = 'btn';
    saveBtn.id = 'btn-show-file-save';
    saveBtn.textContent = 'Show-Datei speichern';
    row.append(loadLbl, saveBtn);
    const status = doc.createElement('small');
    status.className = 'hint';
    status.id = 'show-file-status';
    status.textContent = 'Audiodatei und .laserrave-show.json zusammen auswählen.';
    // the show's camera flight (same switch as in „Kamerafahrt“, visible in the simple view too)
    const camLbl = doc.createElement('label');
    camLbl.className = 'toggle';
    camLbl.title = 'Schnitte und Fahrten passend zu Intro, Build-up und Drop. Aus = Kamera selbst bewegen.';
    const camBox = doc.createElement('input');
    camBox.type = 'checkbox';
    camBox.id = 'show-file-camera';
    const camText = doc.createElement('span');
    camText.textContent = 'Kamerafahrt der Show abspielen';
    camLbl.append(camBox, camText);
    camBox.addEventListener('change', () => setCameraPathPlaying(doc, camBox.checked));
    watchCameraPathSwitch(doc, on => { camBox.checked = on; });
    anchorRow.after(row, camLbl, status);
    const say = t => { status.textContent = t; };

    const pending = new Map(); // song name → { parsed, keepOwn }: shows waiting for the analysis of their song

    function persist(map) {
        if (!map || !map.cacheKey) return;
        putShow(showKey(map.cacheKey), extractShow(map, map.fileName)).catch(() => {});
    }

    function put(map, parsed, buffer) {
        applyShow(map, parsed.show);
        if (host.song.map() === map) {
            if (parsed.show.grid && host.song.gridChanged) host.song.gridChanged();
            host.song.saveMap();
        } else persist(map);
        const n = parsed.show.cues.length;
        const shots = shotStarts(parsed.show.cameraPath).length;
        if (shots) setCameraPathPlaying(doc, true);
        const extra = parsed.warnings.length ? ` Hinweis: ${parsed.warnings[0]}` : '';
        say(`Show geladen: ${n} Cues${parsed.show.grid ? ' + Beat-Raster' : ''}${shots ? ` + Kamerafahrt (${shots} Einstellungen)` : ''} auf „${parsed.song.name || map.fileName}“ (${fmtTime(mapDuration(map, buffer))}).${extra}`);
    }

    async function onFiles(files) {
        const shows = files.filter(f => isShowName(f.name));
        const audio = files.filter(f => !isShowName(f.name));
        if (!shows.length) { say('Keine Show-Datei (.json) dabei.'); return; }
        if (shows.length > 1 || audio.length > 1) { say('Bitte genau einen Song und eine Show-Datei auswählen.'); return; }
        let parsed;
        try {
            parsed = parseShowFile(await shows[0].text(), {
                patternNames: ALL_PATTERN_NAMES,
                ...(audio.length ? { name: audio[0].name } : { duration: mapDuration(host.song.map(), host.song.buffer()), name: host.song.name() }),
            });
        } catch (e) { say(`Show-Datei nicht ladbar: ${e.message}`); return; }

        if (audio.length) {
            const f = audio[0];
            const pl = host.playlist.get();
            let idx = pl.findIndex(it => it.name === f.name);
            if (idx < 0) { pl.push({ file: f, name: f.name, audioBuffer: null, songMap: null }); idx = pl.length - 1; host.playlist.refresh(); }
            const item = pl[idx];
            if (item.songMap && !item.songMap.isPlaceholder && (item.audioBuffer || item.duration)) {
                // already analysed: put the show on right away
                const m = songMatches(parsed.song, { name: f.name, duration: item.audioBuffer ? item.audioBuffer.duration : item.duration });
                if (!m.ok) { say(m.reason); return; }
                put(item.songMap, parsed, item.audioBuffer);
            } else {
                pending.set(f.name, { parsed });
                say(`„${f.name}“ wird analysiert, dann kommt die Show drauf …`);
            }
            await host.playlist.play(idx);
            return;
        }
        const map = host.song.map();
        if (!map || map.isPlaceholder) { say('Erst den Song laden, oder Song und Show-Datei zusammen auswählen.'); return; }
        const m = songMatches(parsed.song, { name: host.song.name(), duration: mapDuration(map, host.song.buffer()) });
        if (!m.ok) { say(m.reason); return; }
        put(map, parsed, host.song.buffer());
    }

    input.addEventListener('change', e => {
        const files = Array.from(e.target.files || []);
        e.target.value = '';
        if (files.length) onFiles(files).catch(err => say('Fehler: ' + err.message));
    });

    saveBtn.addEventListener('click', () => {
        const map = host.song.map();
        if (!map || map.isPlaceholder) { say('Kein Song geladen.'); return; }
        const name = host.song.name() || map.fileName || 'song';
        const file = buildShowFile({
            song: { name, duration: mapDuration(map, host.song.buffer()), bpm: map.bpm },
            cues: map.cues || [],
            grid: gridFromSongMap(map),
            cameraPath: map.cameraPath,
            sections: map.showParts || null,
            generator: { tool: 'LaserRave', createdAt: new Date().toISOString() },
        });
        const a = doc.createElement('a');
        a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
        a.download = name.replace(/\.[^.]+$/, '').replace(/[^\w\-äöüÄÖÜß ]+/g, '_') + SHOW_FILE_SUFFIX;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        say(`Gespeichert: ${file.cues.length} Cues.`);
    });

    /**
     * Puts a show file on a song as soon as that song is analysed (used by
     * „Musik finden“). A show the user already has on the song stays.
     */
    async function queue(songName, file) {
        pending.set(songName, { parsed: parseShowFile(await file.text(), { patternNames: ALL_PATTERN_NAMES, name: songName }), keepOwn: true });
    }

    return {
        queue,
        songPrepared(item, map) {
            const wait = item && pending.get(item.name);
            if (!wait || !map || map.isPlaceholder) return;
            pending.delete(item.name);
            const { parsed, keepOwn } = wait;
            if (keepOwn && map.cues && map.cues.length) return;
            const buffer = item.audioBuffer || (host.song.map() === map ? host.song.buffer() : null);
            const m = songMatches(parsed.song, { name: item.name, duration: mapDuration(map, buffer) });
            if (!m.ok) { say(m.reason); return; }
            put(map, parsed, buffer);
        },
    };
}
